// What the daily email reads: each account with clients and who in it gets an
// email, each client's alerts (lib/anomaly-checks.ts, the Anomalies tab's own
// checks), the drafts waiting on someone, the campaign plans sent to clients
// and the approved and live plans' launch reminders, and one person's digest
// as of now (the Account page's preview and test email). Server-only.
import { createAdminClient } from "@/lib/supabase/admin";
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
  accountRecipients,
  buildDigest,
  digestHtml,
  digestSubject,
  digestText,
  unsubscribeLinks,
  type ClientFindings,
  type Digest,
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
// of each.
export async function digestAccounts(): Promise<DigestAccount[]> {
  const admin = createAdminClient();
  const { data: clientRows, error } = await admin.from("clients").select("*").order("created_at", { ascending: true }).limit(10000);
  if (error) throw error;
  const byOwner = new Map<string, ClientRecord[]>();
  for (const c of (clientRows ?? []) as (ClientRecord & { user_id: string })[]) byOwner.set(c.user_id, [...(byOwner.get(c.user_id) ?? []), c]);
  if (!byOwner.size) return [];

  // "*": can_approve_content arrives with a later migration.
  const { data: memberRows, error: teamError } = await admin.from("team_members").select("*").not("member_user_id", "is", null);
  if (teamError && !missingTable(teamError.code)) throw teamError;
  const members = (memberRows ?? []) as Record<string, unknown>[];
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
// read once. A client whose checks haven't finished by `deadline` (a
// Date.now() time) stays unchecked (null).
export async function clientFindings(ownerId: string, clients: ClientRecord[], deadline: number): Promise<ClientFindings[]> {
  const logins = listGoogleAccounts(ownerId);
  logins.catch(() => {}); // each check handles a failed read itself
  const out: ClientFindings[] = clients.map((c) => ({ client: { id: c.id, slug: c.slug, name: c.name }, anomalies: null }));
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < clients.length; i = next++) {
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

// The signed-in person's digest as of now: the alerts of the clients they see
// (checked until `deadline`), the drafts and plans waiting on them and what
// their emails of the last 30 days listed.
export async function personalDigest(me: AppUser, deadline: number): Promise<Digest> {
  const clients = await listClients(me.id);
  const today = todayUtc();
  const [findings, drafts, plans, reminders, history] = await Promise.all([
    clientFindings(me.id, clients, deadline),
    accountDrafts(me.id, clients),
    accountPlans(me.id, clients),
    accountReminders(me.id, clients, today),
    digestHistory([me.sessionUserId], addDays(todayUtc(), -DIGEST_MEMORY_DAYS)).catch((e: unknown) => {
      if (e instanceof NotificationsSetupError) return new Map<string, Set<string>>();
      throw e;
    }),
  ]);
  return buildDigest({
    recipient: { userId: me.sessionUserId, email: me.email, role: me.role, clients: me.clients, canApprove: me.canApproveContent },
    findings,
    drafts,
    plans,
    reminders,
    reported: history.get(me.sessionUserId) ?? new Set(),
    today,
  });
}
