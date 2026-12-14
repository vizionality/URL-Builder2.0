// What the daily email reads: each account with clients and who in it gets an
// email, each client's alerts (lib/anomaly-checks.ts, the Anomalies tab's own
// checks), the drafts waiting on someone, the campaign plans sent to clients
// and the approved and live plans' launch reminders, and one person's digest
// as of now (the Account page's preview and test email). Server-only.
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows, paged } from "@/lib/db-paging";
import { listClients, type ClientRecord } from "@/lib/clients";
import { runAnomalyChecks } from "@/lib/anomaly-checks";
import { listGoogleAccounts } from "@/lib/google-accounts";
import { ContentSetupError, attentionDrafts } from "@/lib/content-store";
import { CampaignPlansSetupError, sentPlans } from "@/lib/campaign-plan-store";
import { openCommentCounts } from "@/lib/campaign-plan-review-store";
import { dueByPlan } from "@/lib/campaign-plan-launch-store";
import type { AttentionDraft } from "@/lib/content";
import { addDays, todayUtc } from "@/lib/dates";
import { SITE_URL } from "@/lib/site";
import type { AppUser } from "@/lib/team";
import {
  DIGEST_MEMORY_DAYS,
  DIGEST_PARTS,
  accountRecipients,
  buildDigest,
  checkOrder,
  digestHtml,
  digestSubject,
  digestText,
  unsubscribeLinks,
  type ClientFindings,
  type Digest,
  type DigestPart,
  type DigestPlan,
  type DigestRecipient,
  type DigestReminder,
  type TeamRow,
} from "@/lib/notifications";
import { NotificationsSetupError, digestHistory } from "@/lib/notifications-store";

export type DigestAccount = { ownerId: string; clients: ClientRecord[]; recipients: DigestRecipient[] };

const missingTable = (code: string | undefined) => code === "42P01" || code === "PGRST205";

async function inBatches<T>(items: T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(run));
}

// Every account with clients (oldest client first) and who in it gets an
// email: the owner and the team members who joined, with the sign-in email
// of each. Every client and member, a page at a time.
export async function digestAccounts(): Promise<DigestAccount[]> {
  const admin = createAdminClient();
  type ClientRow = ClientRecord & { user_id: string; created_at: string };
  const clientRows = await allRows<ClientRow>(
    (after) => paged(admin.from("clients").select("*"), after),
    (e) => {
      if (e) throw e;
    }
  );
  clientRows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const byOwner = new Map<string, ClientRecord[]>();
  for (const c of clientRows) byOwner.set(c.user_id, [...(byOwner.get(c.user_id) ?? []), c]);
  if (!byOwner.size) return [];

  // "*": can_approve_content arrives with a later migration. None before the
  // team migration.
  const members = await allRows<Record<string, unknown> & { id: string }>(
    (after) => paged(admin.from("team_members").select("*").not("member_user_id", "is", null), after),
    (e) => {
      if (e && !missingTable(e.code)) throw e;
    }
  );
  const onATeam = new Set(members.map((m) => String(m.member_user_id)));

  const emails = new Map<string, string>();
  await inBatches([...new Set([...byOwner.keys(), ...onATeam])], 10, async (id) => {
    const { data } = await admin.auth.admin.getUserById(id);
    if (data?.user?.email) emails.set(id, data.user.email);
  });
  const team: TeamRow[] = members.map((m) => ({
    ownerId: String(m.owner_id),
    userId: String(m.member_user_id),
    email: emails.get(String(m.member_user_id)) ?? (typeof m.email === "string" ? m.email : null),
    role: String(m.role),
    clients: Array.isArray(m.client_slugs) ? (m.client_slugs as string[]) : null,
    canApproveContent: m.can_approve_content === true,
  }));

  const out: DigestAccount[] = [];
  for (const [ownerId, clients] of byOwner) {
    const recipients = accountRecipients(ownerId, emails.get(ownerId) ?? null, team, onATeam);
    if (recipients.length) out.push({ ownerId, clients, recipients });
  }
  return out;
}

// Each client's alerts, 3 clients at a time, with the account's Google logins
// read once: those never checked first, then the one checked longest ago
// (`checked`: when each client's checks last finished, from the daily run),
// listed in the account's order. A client whose checks haven't finished by
// `deadline` (a Date.now() time) stays unchecked (null).
export async function clientFindings(
  ownerId: string,
  clients: ClientRecord[],
  deadline: number,
  checked: Readonly<Record<string, string>> = {}
): Promise<ClientFindings[]> {
  const logins = listGoogleAccounts(ownerId);
  logins.catch(() => {}); // each check handles a failed read itself
  const out: ClientFindings[] = clients.map((c) => ({ client: { id: c.id, slug: c.slug, name: c.name }, anomalies: null }));
  const order = checkOrder(
    clients.map((c) => c.id),
    checked
  );
  let next = 0;
  const worker = async () => {
    for (let n = next++; n < order.length; n = next++) {
      const i = order[n];
      const left = deadline - Date.now();
      if (left <= 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), left);
      });
      try {
        out[i].anomalies = await Promise.race([runAnomalyChecks(ownerId, clients[i], logins).then((r) => r.anomalies), late]);
      } catch (e) {
        console.error("digest: a client's checks failed:", e instanceof Error ? e.message : e);
      } finally {
        clearTimeout(timer);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}

// The account's drafts that wait on someone; none before Content is set up.
export async function accountDrafts(ownerId: string, clients: ClientRecord[]): Promise<AttentionDraft[]> {
  try {
    return await attentionDrafts(
      ownerId,
      clients.map((c) => c.id)
    );
  } catch (e) {
    if (e instanceof ContentSetupError) return [];
    throw e;
  }
}

// The account's plans sent to these clients, with the comment threads the
// client wrote last; none before Campaign Plans' client review is set up.
export async function accountPlans(ownerId: string, clients: ClientRecord[]): Promise<DigestPlan[]> {
  try {
    const ids = new Set(clients.map((c) => c.id));
    const sent = (await sentPlans(ownerId)).filter((p) => ids.has(p.clientId));
    const comments = await openCommentCounts(
      ownerId,
      sent.map((p) => p.id)
    );
    return sent.map((p) => ({ ...p, newComments: comments.get(p.id)?.needsTeam ?? 0 }));
  } catch (e) {
    if (e instanceof CampaignPlansSetupError) return [];
    throw e;
  }
}

// The launch reminders of these clients' approved and live plans due by
// `today` (up to a week late) that nobody ticked; none before the launch steps
// are set up.
export async function accountReminders(ownerId: string, clients: ClientRecord[], today: string): Promise<DigestReminder[]> {
  const plans = await dueByPlan(
    ownerId,
    clients.map((c) => c.id),
    today
  );
  return plans.flatMap(({ plan, due }) => due.map((d) => ({ ...d, planId: plan.id, clientId: plan.clientId, plan: plan.title })));
}

export type DigestEmail = { subject: string; html: string; text: string; headers: Record<string, string> };

// The email itself, with the person's unsubscribe link and the headers that
// give mail apps a one-click unsubscribe button.
export function digestEmail(digest: Digest, unsubscribeToken: string | null, today: string): DigestEmail {
  const base = SITE_URL.replace(/\/+$/, "");
  const unsubscribe = unsubscribeToken ? unsubscribeLinks(base, unsubscribeToken) : null;
  const links = { base, unsubscribe: unsubscribe?.page ?? null, today };
  const subject = digestSubject(digest);
  return {
    subject,
    html: digestHtml(digest, links, subject),
    text: digestText(digest, links),
    headers: unsubscribe ? { "List-Unsubscribe": `<${unsubscribe.oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {},
  };
}

export type DigestParts = {
  findings: ClientFindings[];
  drafts: AttentionDraft[];
  plans: DigestPlan[];
  reminders: DigestReminder[];
  // What each person's emails of the last 30 days listed.
  history: Map<string, Set<string>>;
  // The parts that couldn't be read (each logged).
  missing: DigestPart[];
};

// Everything an account's emails for `today` are made of, read at once: the
// clients' alerts (checked until `deadline`, longest waiting first), the
// drafts, the plans sent to clients, the launch reminders and what the emails
// of these people listed. A part that fails is left out instead of failing
// every email in the account; a part whose feature isn't set up is empty.
export async function digestParts(
  ownerId: string,
  clients: ClientRecord[],
  userIds: string[],
  today: string,
  deadline: number,
  checked: Readonly<Record<string, string>> = {}
): Promise<DigestParts> {
  const missing = new Set<DigestPart>();
  const part = <T>(name: DigestPart, read: Promise<T>, empty: T): Promise<T> =>
    read.catch((e: unknown) => {
      console.error(`digest: the ${name} couldn't be read:`, e instanceof Error ? e.message : e);
      missing.add(name);
      return empty;
    });
  const history = digestHistory(userIds, addDays(today, -DIGEST_MEMORY_DAYS)).catch((e: unknown) => {
    if (e instanceof NotificationsSetupError) return new Map<string, Set<string>>();
    throw e;
  });
  const [findings, drafts, plans, reminders, reported] = await Promise.all([
    clientFindings(ownerId, clients, deadline, checked),
    part("drafts", accountDrafts(ownerId, clients), []),
    part("plans", accountPlans(ownerId, clients), []),
    part("reminders", accountReminders(ownerId, clients, today), []),
    part("history", history, new Map<string, Set<string>>()),
  ]);
  return { findings, drafts, plans, reminders, history: reported, missing: DIGEST_PARTS.filter((p) => missing.has(p)) };
}

// The signed-in person's digest as of now: the alerts of the clients they see
// (checked until `deadline`), the drafts and plans waiting on them and what
// their emails of the last 30 days listed.
export async function personalDigest(me: AppUser, deadline: number): Promise<Digest> {
  const clients = await listClients(me.id);
  const today = todayUtc();
  const parts = await digestParts(me.id, clients, [me.sessionUserId], today, deadline);
  return buildDigest({
    recipient: { userId: me.sessionUserId, email: me.email, role: me.role, clients: me.clients, canApprove: me.canApproveContent },
    findings: parts.findings,
    drafts: parts.drafts,
    plans: parts.plans,
    reminders: parts.reminders,
    reported: parts.history.get(me.sessionUserId) ?? new Set(),
    today,
    missing: parts.missing,
  });
}
