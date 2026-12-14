// The daily email: what goes in one person's digest and how it reads (the
// subject, a plain-text and an HTML version). Pure and unit-tested; the
// account's data is gathered in lib/digest-data.ts, sent emails are saved by
// lib/notifications-store.ts and /api/cron/digest sends them (lib/email.ts).
import { PLATFORMS, attentionKind, type AttentionDraft } from "@/lib/content";
import { SOURCE_LABELS, anomalyPill, anomalyWhen, shortDate, type Anomaly, type AnomalySeverity } from "@/lib/anomalies";
import { atLeast, canSeeClient, parseMemberRole, type Role } from "@/lib/roles";
import { planAttentionKind, type Decision } from "@/lib/campaign-plan-review";
import type { PlanStatus } from "@/lib/campaign-plans";
import type { DueReminder } from "@/lib/campaign-plan-launch";
import { addDays } from "@/lib/dates";

// When the email goes out (vercel.json runs /api/cron/digest then): 12:00 UTC
// is 7am in New York in winter and 8am in summer, after the 10:00 Google Ads sync.
export const DIGEST_HOUR_UTC = 12;
// An alert an email listed in the last 30 days isn't new again.
export const DIGEST_MEMORY_DAYS = 30;
// Sent-email rows are kept 90 days.
export const DIGEST_RETENTION_DAYS = 90;
// Each list shows up to 5 items, then "and N more".
export const DIGEST_LIST_MAX = 5;
// Alert keys remembered per email at most (the table's limit).
export const DIGEST_MAX_REPORTED = 1000;

// Who gets an email: the account's owner or a team member who joined, with
// what they may do and see (as getAppUser gives the app).
export type DigestRecipient = {
  userId: string;
  email: string;
  role: Role;
  // The client slugs they see; null = all.
  clients: string[] | null;
  canApprove: boolean;
};

export type DigestClient = { id: string; slug: string; name: string };

// One client's alerts as the Anomalies tab shows them; null when its checks
// didn't run today (out of time, or they failed).
export type ClientFindings = { client: DigestClient; anomalies: Anomaly[] | null };

// A campaign plan sent to a client (any client of the account), for what the
// client answered: its sender hears about it.
export type DigestPlan = {
  id: string;
  clientId: string;
  title: string;
  status: PlanStatus;
  decision: Decision | null;
  decidedVersion: number | null;
  decidedBy: string | null;
  decidedAt: string | null;
  sentById: string;
  // Comment threads the client wrote last.
  newComments: number;
};

// A launch reminder of an approved or live plan (any client of the account)
// due by the email's day, up to a week late, that nobody ticked.
export type DigestReminder = DueReminder & { planId: string; clientId: string; plan: string };

// The parts of the day's emails read apart from each client's checks: the
// drafts waiting on someone, the plans sent to clients, the launch reminders
// and what the emails of the last 30 days listed (without it, new alerts and
// client approvals can't be told from ones already listed). One that can't be
// read is left out of that day's emails, which say so, instead of stopping
// them.
export type DigestPart = "drafts" | "plans" | "reminders" | "history";
export const DIGEST_PARTS: readonly DigestPart[] = ["drafts", "plans", "reminders", "history"];

// What one person's email leaves out because a part couldn't be read.
export type LeftOut = "drafts" | "plans" | "reminders" | "alerts" | "approvals";

export type DigestInput = {
  recipient: DigestRecipient;
  // The account's clients, in the order the email lists them.
  findings: ClientFindings[];
  // The account's drafts that wait on someone (any client).
  drafts: AttentionDraft[];
  // The account's plans sent to clients.
  plans?: DigestPlan[];
  // The account's launch reminders due.
  reminders?: DigestReminder[];
  // The alerts (alertKey) of the emails this person got in the last 30 days.
  reported: ReadonlySet<string>;
  // The day the email is for (YYYY-MM-DD): a client's approval older than the
  // emails' memory isn't news any more.
  today?: string;
  // The parts that couldn't be read today.
  missing?: readonly DigestPart[];
};

export type ClientDigest = {
  client: DigestClient;
  waiting: AttentionDraft[];
  changes: AttentionDraft[];
  ready: AttentionDraft[];
  // The person's plans the client sent back or left comments on (every day
  // until they're dealt with), and those the client approved (once).
  planChanges: DigestPlan[];
  planComments: DigestPlan[];
  planApproved: DigestPlan[];
  // Launch reminders due (analysts and admins), every day until ticked or a
  // week late.
  reminders: DigestReminder[];
  // Connection problems (admins and the owner), every day until fixed.
  fixes: Anomaly[];
  // Alerts no earlier email listed.
  newAlerts: Anomaly[];
  // Alerts an earlier email listed that are still open.
  openAlerts: number;
};

export type DigestCounts = {
  waiting: number;
  changes: number;
  ready: number;
  // Plans; comments count each thread waiting for the team.
  planChanges: number;
  planComments: number;
  planApproved: number;
  reminders: number;
  // A Google login several clients use counts once.
  fixes: number;
  newAlerts: number;
  openAlerts: number;
};

export type Digest = {
  email: string;
  // The clients with something new or to do, in the account's order.
  clients: ClientDigest[];
  counts: DigestCounts;
  // Clients this person sees whose alerts couldn't be checked today.
  unchecked: DigestClient[];
  // What the email leaves out today that this person would hear about.
  leftOut: LeftOut[];
  // Every open alert the email covers (new or not), to remember.
  reported: string[];
  // Only days with something new or to do send an email.
  worthSending: boolean;
};

// A team member who joined, as the email needs them.
export type TeamRow = {
  ownerId: string;
  userId: string;
  email: string | null;
  role: string;
  clients: string[] | null;
  canApproveContent: boolean;
};

// Who in an account gets an email, with what the app lets them do and see
// (getAppUser): the owner, unless they joined another account's team (the app
// then shows them that account), and each member who joined, except those
// limited to no clients.
export function accountRecipients(ownerId: string, ownerEmail: string | null, team: TeamRow[], onATeam: ReadonlySet<string>): DigestRecipient[] {
  const out: DigestRecipient[] = [];
  if (ownerEmail && !onATeam.has(ownerId)) out.push({ userId: ownerId, email: ownerEmail, role: "owner", clients: null, canApprove: true });
  for (const m of team) {
    const role = parseMemberRole(m.role);
    if (m.ownerId !== ownerId || m.userId === ownerId || !role || !m.email) continue;
    if (m.clients && !m.clients.length) continue;
    out.push({ userId: m.userId, email: m.email, role, clients: m.clients, canApprove: role === "admin" || m.canApproveContent });
  }
  return out;
}

// The unsubscribe token in each email's links (a uuid).
export function isUnsubscribeToken(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

// The page an email's Unsubscribe link opens (it asks before turning the email
// off), and the address mail apps' own unsubscribe button posts to (RFC 8058).
export function unsubscribeLinks(base: string, token: string): { page: string; oneClick: string } {
  const t = encodeURIComponent(token);
  return { page: `${base}/unsubscribe?t=${t}`, oneClick: `${base}/api/notifications/unsubscribe?t=${t}` };
}

// What an email remembers an alert by: the client and the alert's id, which
// stays the same while the problem lasts.
export function alertKey(slug: string, id: string): string {
  return `${slug}|${id}`;
}

// What an email remembers a client's approval by: the plan and the version.
export function planApprovalKey(slug: string, planId: string, version: number): string {
  return alertKey(slug, `plan:${planId}:approved:v${version}`);
}

// One expired Google login is one thing to fix, whichever clients use it.
function fixKey(slug: string, a: Anomaly): string {
  return a.kind === "connection_login" ? a.id : alertKey(slug, a.id);
}

export function buildDigest(input: DigestInput): Digest {
  const { recipient: r, findings, drafts, reported } = input;
  const rights = { userId: r.userId, canEdit: atLeast(r.role, "analyst"), canApprove: r.canApprove };
  const isAdmin = atLeast(r.role, "admin");
  // Analysts and admins send plans; each hears about their own. The launch
  // reminders go to each of them who sees the client.
  const plans = rights.canEdit ? (input.plans ?? []).filter((p) => p.sentById === r.userId) : [];
  const reminders = rights.canEdit ? (input.reminders ?? []) : [];
  const approvalsSince = input.today ? addDays(input.today, -DIGEST_MEMORY_DAYS) : "";
  const missing = new Set(input.missing ?? []);
  // Without the earlier emails, new alerts and approvals wait for tomorrow's
  // rather than maybe repeating one already listed.
  const noHistory = missing.has("history");
  const clients: ClientDigest[] = [];
  const unchecked: DigestClient[] = [];
  const keys: string[] = [];
  const fixKeys = new Set<string>();
  const counts: DigestCounts = {
    waiting: 0,
    changes: 0,
    ready: 0,
    planChanges: 0,
    planComments: 0,
    planApproved: 0,
    reminders: 0,
    fixes: 0,
    newAlerts: 0,
    openAlerts: 0,
  };

  for (const f of findings) {
    if (!canSeeClient(r.clients, f.client.slug)) continue;
    const c: ClientDigest = {
      client: f.client,
      waiting: [],
      changes: [],
      ready: [],
      planChanges: [],
      planComments: [],
      planApproved: [],
      reminders: reminders.filter((m) => m.clientId === f.client.id),
      fixes: [],
      newAlerts: [],
      openAlerts: 0,
    };
    for (const d of drafts) {
      if (d.clientId !== f.client.id) continue;
      const kind = attentionKind(d, rights);
      if (kind) c[kind].push(d);
    }
    for (const p of plans) {
      if (p.clientId !== f.client.id) continue;
      const kind = planAttentionKind(p);
      if (kind === "changes") c.planChanges.push(p);
      if (kind === "approved" && !noHistory && p.decidedVersion !== null && (p.decidedAt ?? "").slice(0, 10) >= approvalsSince) {
        const key = planApprovalKey(f.client.slug, p.id, p.decidedVersion);
        keys.push(key);
        if (!reported.has(key)) c.planApproved.push(p);
      }
      if (p.newComments > 0) c.planComments.push(p);
    }
    if (f.anomalies === null) unchecked.push(f.client);
    for (const a of f.anomalies ?? []) {
      if (a.status !== "active") continue;
      if (a.source === "connection") {
        if (!isAdmin) continue;
        c.fixes.push(a);
        fixKeys.add(fixKey(f.client.slug, a));
        continue;
      }
      if (a.acknowledgedAt || noHistory) continue;
      const key = alertKey(f.client.slug, a.id);
      keys.push(key);
      if (reported.has(key)) c.openAlerts += 1;
      else c.newAlerts.push(a);
    }
    counts.waiting += c.waiting.length;
    counts.changes += c.changes.length;
    counts.ready += c.ready.length;
    counts.planChanges += c.planChanges.length;
    counts.planComments += c.planComments.reduce((n, p) => n + p.newComments, 0);
    counts.planApproved += c.planApproved.length;
    counts.reminders += c.reminders.length;
    counts.newAlerts += c.newAlerts.length;
    counts.openAlerts += c.openAlerts;
    const plansNews = c.planChanges.length + c.planComments.length + c.planApproved.length + c.reminders.length;
    if (c.waiting.length || c.changes.length || c.ready.length || plansNews || c.fixes.length || c.newAlerts.length) clients.push(c);
  }
  counts.fixes = fixKeys.size;

  const leftOut: LeftOut[] = [];
  if (missing.has("drafts") && (rights.canEdit || rights.canApprove)) leftOut.push("drafts");
  if (missing.has("plans") && rights.canEdit) leftOut.push("plans");
  if (missing.has("reminders") && rights.canEdit) leftOut.push("reminders");
  if (noHistory) leftOut.push("alerts");
  if (noHistory && rights.canEdit && !missing.has("plans")) leftOut.push("approvals");

  return {
    email: r.email,
    clients,
    counts,
    unchecked,
    leftOut,
    reported: keys.slice(0, DIGEST_MAX_REPORTED),
    worthSending: clients.length > 0,
  };
}

// ---------- The daily run ----------

// How far the runs got with an account (notification_runs): the last day all
// its people's emails were dealt with, and when each client's checks last
// finished in time (client id to an ISO time).
export type AccountRun = { reachedOn: string | null; checked: Readonly<Record<string, string>> };

// A share of the checks' time is never under this, so an account with one
// client still gets it checked.
export const MIN_CHECK_MS = 8_000;

// The accounts a run takes, in order: those whose emails today aren't all
// dealt with yet, the one that waited longest first (never reached, then
// the earliest day reached, then the account with the client whose checks
// waited longest).
export function runOrder<A extends { ownerId: string; clients: { id: string }[] }>(
  accounts: readonly A[],
  runs: ReadonlyMap<string, AccountRun>,
  today: string
): A[] {
  const key = (a: A) => {
    const run = runs.get(a.ownerId);
    // "" sorts before any day or time: never reached, never checked.
    const oldestCheck = a.clients.reduce((min, c) => {
      const t = run?.checked[c.id] ?? "";
      return t < min ? t : min;
    }, "\uffff");
    return { reached: run?.reachedOn ?? "", oldestCheck };
  };
  return accounts
    .filter((a) => runs.get(a.ownerId)?.reachedOn !== today)
    .map((a) => ({ a, k: key(a) }))
    .sort((x, y) => x.k.reached.localeCompare(y.k.reached) || x.k.oldestCheck.localeCompare(y.k.oldestCheck) || x.a.ownerId.localeCompare(y.a.ownerId))
    .map((x) => x.a);
}

// The time an account's checks get: its share of what's left by its number
// of clients, out of the clients of the accounts still to go (its own
// included), never under MIN_CHECK_MS nor over what's left.
export function checkBudget(leftMs: number, clients: number, clientsToGo: number): number {
  if (leftMs <= 0 || clients <= 0) return 0;
  const share = (leftMs * clients) / Math.max(clients, clientsToGo);
  return Math.round(Math.min(leftMs, Math.max(MIN_CHECK_MS, share)));
}

// The order an account's clients are checked in: never checked first (in the
// account's order), then the one checked longest ago. Indexes into `ids`.
export function checkOrder(ids: readonly string[], checked: Readonly<Record<string, string>>): number[] {
  return ids.map((id, i) => ({ i, t: checked[id] ?? "" })).sort((a, b) => a.t.localeCompare(b.t) || a.i - b.i).map((x) => x.i);
}

// The run's record of when each client's checks finished, after this run:
// `done` checked at `at`, the rest as before, clients no longer in the
// account dropped.
export function mergeChecked(before: Readonly<Record<string, string>>, clientIds: readonly string[], done: readonly string[], at: string): Record<string, string> {
  const out: Record<string, string> = {};
  const now = new Set(done);
  for (const id of clientIds) {
    const t = now.has(id) ? at : before[id];
    if (t) out[id] = t;
  }
  return out;
}

// ---------- Wording ----------

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n.toLocaleString("en-US")} ${many}`;
}

// "a", "a and b", "a, b and c"
function joinParts(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

// The headline: "2 drafts need your approval and 3 new alerts". Drafts that
// need the person in different ways add up to "3 drafts need you".
export function digestSummary(digest: Digest): string {
  const c = digest.counts;
  const drafts = c.waiting + c.changes + c.ready;
  const kinds = [c.waiting, c.changes, c.ready].filter((n) => n > 0).length;
  const parts = [
    kinds > 1
      ? plural(drafts, "draft needs you", "drafts need you")
      : c.waiting
        ? plural(c.waiting, "draft needs your approval", "drafts need your approval")
        : c.changes
          ? plural(c.changes, "draft sent back to you", "drafts sent back to you")
          : c.ready
            ? plural(c.ready, "draft ready to post", "drafts ready to post")
            : "",
    c.reminders ? plural(c.reminders, "launch reminder due", "launch reminders due") : "",
    plansSummary(c),
    c.fixes ? plural(c.fixes, "connection to fix", "connections to fix") : "",
    c.newAlerts ? plural(c.newAlerts, "new alert", "new alerts") : "",
  ].filter(Boolean);
  return parts.length ? joinParts(parts) : "Nothing needs you today";
}

// "2 plans sent back by the client", or "4 client answers on your plans" when
// they need the person in different ways.
function plansSummary(c: DigestCounts): string {
  const kinds = [c.planChanges, c.planApproved, c.planComments].filter((n) => n > 0).length;
  if (kinds > 1) return plural(c.planChanges + c.planApproved + c.planComments, "client answer on your plans", "client answers on your plans");
  if (c.planChanges) return plural(c.planChanges, "plan sent back by the client", "plans sent back by the client");
  if (c.planApproved) return plural(c.planApproved, "plan approved by the client", "plans approved by the client");
  if (c.planComments) return plural(c.planComments, "client comment to answer", "client comments to answer");
  return "";
}

// The subject: the headline, after the client's name when only one has news.
export function digestSubject(digest: Digest): string {
  const summary = digestSummary(digest);
  return digest.clients.length === 1 ? `${digest.clients[0].client.name}: ${summary}` : summary;
}

// "Sunday, December 13"
export function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t;
}

const who = (person: string | null, you: string) => (person === null ? "someone" : person.toLowerCase() === you.toLowerCase() ? "you" : person);
const day = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? shortDate(iso.slice(0, 10)) : null);

// An address, a link or a domain ("acme.com", also with a full-width dot):
// mail apps turn these into links.
const LINK_LIKE = /@|:\/\/|[\p{L}\p{N}][.。．｡]\p{L}{2,}/u;

// The name the client typed on the review page, as the email shows it: in
// quotes and marked as the client's, so it never reads as the team's own
// words, or "the client" when it reads like a link or an address (the email
// comes from the team's own address, and anyone with the link can type it).
export function clientNameText(name: string | null): string {
  const n = clip(name ?? "", 60);
  return !n || LINK_LIKE.test(n) ? "the client" : `"${n}" (client)`;
}

// An alert's line has its severity (the colored edge) and pill; alerts all
// open the Anomalies tab, so the plain text gives that link once instead.
type Line = { title: string; meta: string | null; note: string | null; href: string; severity?: AnomalySeverity; pill?: string; sharedLink?: boolean };
type Block = { heading: string; lines: Line[]; more: number; moreHref: string; moreLabel: string };

export type DigestLinks = {
  // The app's address without a trailing slash ("https://app.example.com").
  base: string;
  // This person's one-click unsubscribe page, when they have one.
  unsubscribe: string | null;
  // The day the email is for (YYYY-MM-DD, UTC).
  today: string;
};

function clientUrl(links: DigestLinks, slug: string, path: string): string {
  return `${links.base}/c/${encodeURIComponent(slug)}${path}`;
}

function draftLines(drafts: AttentionDraft[], kind: "waiting" | "changes" | "ready", you: string, links: DigestLinks, slug: string): Line[] {
  return drafts.slice(0, DIGEST_LIST_MAX).map((d) => {
    const title = `${PLATFORMS[d.platform]?.name ?? "Post"}: ${clip(d.topic || "(no topic)", 120)}`;
    const sent = day(d.submittedAt);
    const meta =
      kind === "waiting"
        ? `Sent by ${who(d.submittedBy, you)}${sent ? ` on ${sent}` : ""}`
        : kind === "changes"
          ? `Changes requested by ${who(d.reviewedBy, you)}`
          : `Approved by ${who(d.approvedBy, you)}`;
    const note = kind === "changes" && d.reviewNote ? `"${clip(d.reviewNote, 300)}"` : null;
    return { title, meta, note, href: clientUrl(links, slug, `/content?draft=${encodeURIComponent(d.id)}`) };
  });
}

// The facts under an alert's title: "Google Ads · Acme · Brand search · Since Dec 8".
function alertMeta(a: Anomaly): string {
  return [SOURCE_LABELS[a.source], a.account, a.subject, anomalyWhen(a)].filter(Boolean).join(" · ");
}

function blocksFor(c: ClientDigest, you: string, links: DigestLinks): Block[] {
  const slug = c.client.slug;
  const content = clientUrl(links, slug, "/content");
  const feed = clientUrl(links, slug, "/measurement/signals?view=anomalies");
  const out: Block[] = [];
  const drafts = (list: AttentionDraft[], kind: "waiting" | "changes" | "ready", heading: string) => {
    if (!list.length) return;
    out.push({ heading: `${heading} (${list.length})`, lines: draftLines(list, kind, you, links, slug), more: list.length - DIGEST_LIST_MAX, moreHref: content, moreLabel: "Open Content" });
  };
  drafts(c.waiting, "waiting", "Waiting for your approval");
  drafts(c.changes, "changes", "Sent back to you");
  drafts(c.ready, "ready", "Ready to post");
  const plansPage = clientUrl(links, slug, "/campaign-plans");
  const plan = (list: DigestPlan[], heading: string, meta: (p: DigestPlan) => string) => {
    if (!list.length) return;
    out.push({
      heading,
      lines: list.slice(0, DIGEST_LIST_MAX).map((p) => ({
        title: clip(p.title || "Untitled plan", 120),
        meta: meta(p),
        note: null,
        href: clientUrl(links, slug, `/campaign-plans/${encodeURIComponent(p.id)}?tab=review`),
      })),
      more: list.length - DIGEST_LIST_MAX,
      moreHref: plansPage,
      moreLabel: "Open Campaign Plans",
    });
  };
  if (c.reminders.length) {
    out.push({
      heading: `Launch reminders (${c.reminders.length})`,
      lines: c.reminders.slice(0, DIGEST_LIST_MAX).map((m) => ({
        title: clip(m.text, 160),
        meta: [clip(m.plan || "Untitled plan", 80), dueText(m)].join(" · "),
        note: null,
        href: clientUrl(links, slug, `/campaign-plans/${encodeURIComponent(m.planId)}?tab=launch`),
      })),
      more: c.reminders.length - DIGEST_LIST_MAX,
      moreHref: plansPage,
      moreLabel: "Open Campaign Plans",
    });
  }
  const decided = (p: DigestPlan, what: string) => {
    const on = day(p.decidedAt);
    return `${what} by ${clientNameText(p.decidedBy)}${on ? ` on ${on}` : ""}`;
  };
  plan(c.planChanges, `Plans sent back by the client (${c.planChanges.length})`, (p) =>
    p.decision === "changes_requested" ? decided(p, `Changes asked for on version ${p.decidedVersion}`) : "Moved to Changes requested"
  );
  plan(c.planComments, `Client comments to answer (${c.planComments.reduce((n, p) => n + p.newComments, 0)})`, (p) =>
    plural(p.newComments, "comment waits for you", "comments wait for you")
  );
  plan(c.planApproved, `Approved by the client (${c.planApproved.length})`, (p) => `${decided(p, `Version ${p.decidedVersion} approved`)}. Set it up, then mark it Live.`);
  if (c.fixes.length) {
    out.push({
      heading: `To fix (${c.fixes.length})`,
      lines: c.fixes.slice(0, DIGEST_LIST_MAX).map((a) => ({
        title: a.subject ? `${a.title}: ${a.subject}` : a.title,
        meta: null,
        note: a.detail,
        href: a.link.kind === "path" ? clientUrl(links, slug, a.link.path) : clientUrl(links, slug, "/integrations"),
        severity: a.severity,
      })),
      more: c.fixes.length - DIGEST_LIST_MAX,
      moreHref: clientUrl(links, slug, "/integrations"),
      moreLabel: "Open Integrations",
    });
  }
  if (c.newAlerts.length) {
    out.push({
      heading: `New alerts (${c.newAlerts.length})`,
      lines: c.newAlerts.slice(0, DIGEST_LIST_MAX).map((a) => ({
        title: a.title,
        meta: alertMeta(a),
        note: [a.figure && `${a.figure}${a.figureNote ? ` ${a.figureNote}` : ""}.`, a.detail].filter(Boolean).join(" "),
        href: feed,
        severity: a.severity,
        pill: anomalyPill(a),
        sharedLink: true,
      })),
      more: c.newAlerts.length - DIGEST_LIST_MAX,
      moreHref: feed,
      moreLabel: "Open the Anomalies tab",
    });
  }
  return out;
}

// "Due today", "Due Dec 12, 2 days late"
function dueText(m: DueReminder): string {
  return m.late <= 0 ? "Due today" : `Due ${shortDate(m.date)}, ${m.late === 1 ? "1 day late" : `${m.late} days late`}`;
}

function openLine(n: number): string {
  return n === 1 ? "1 alert from an earlier email is still open." : `${n.toLocaleString("en-US")} alerts from earlier emails are still open.`;
}

function uncheckedLine(list: DigestClient[]): string {
  const names = list.map((c) => c.name);
  const named = names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : joinParts(names);
  return `Alerts couldn't be checked today for ${named}. The Anomalies tab checks them when it opens.`;
}

const LEFT_OUT: Record<LeftOut, string> = {
  drafts: "Content drafts",
  plans: "campaign plans sent to clients",
  reminders: "launch reminders",
  alerts: "new alerts",
  approvals: "client approvals",
};

function leftOutLine(list: readonly LeftOut[]): string {
  return `This email leaves out ${joinParts(list.map((k) => LEFT_OUT[k]))}: they couldn't be loaded today. The app shows them.`;
}

// The notes after the clients: what couldn't be checked or loaded today.
function notes(digest: Digest): string[] {
  return [digest.unchecked.length ? uncheckedLine(digest.unchecked) : "", digest.leftOut.length ? leftOutLine(digest.leftOut) : ""].filter(Boolean);
}

const FOOTER = "You get this email because the daily email is on for you in UTMBuilder. It only comes on days something needs you.";

export function digestText(digest: Digest, links: DigestLinks): string {
  const out: string[] = [`UTMBuilder daily email for ${longDate(links.today)}`, "", `${digestSummary(digest)}.`];
  for (const c of digest.clients) {
    const name = clip(c.client.name, 80);
    out.push("", "", name, "=".repeat(Math.min(name.length, 60)));
    for (const b of blocksFor(c, digest.email, links)) {
      out.push("", b.heading);
      for (const l of b.lines) {
        out.push(`- ${l.title}`);
        if (l.meta) out.push(`  ${l.meta}`);
        if (l.note) out.push(`  ${l.note}`);
        if (!l.sharedLink) out.push(`  ${l.href}`);
      }
      if (b.more > 0) out.push(`  and ${b.more} more: ${b.moreHref}`);
    }
    if (c.openAlerts) out.push("", openLine(c.openAlerts));
    if (c.newAlerts.length || c.openAlerts) out.push(`See the alerts: ${clientUrl(links, c.client.slug, "/measurement/signals?view=anomalies")}`);
  }
  for (const n of notes(digest)) out.push("", n);
  out.push("", "", "--", FOOTER, `Turn it off or preview it on your Account page: ${links.base}/account`);
  if (links.unsubscribe) out.push(`Unsubscribe: ${links.unsubscribe}`);
  return `${out.join("\n")}\n`;
}

// ---------- HTML ----------

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
// The app's brand mint (globals.css green-600 / 700 / 800): the logo block as in the sidebar, then a deeper
// shade for buttons and links so their text stays readable.
const BRAND = "#12b795";
const BUTTON = "#0f9a7f";
const LINK = "#0c7a65";
const INK = "#18181b";
const MUTED = "#71717a";
const BODY = "#52525b";
const LINE = "#e4e4e7";
const EDGE: Record<AnomalySeverity, string> = { critical: "#e11d48", warning: "#d97706", info: "#0284c7" };

function a(href: string, label: string, style: string): string {
  return `<a href="${escapeHtml(href)}" target="_blank" style="${style}">${escapeHtml(label)}</a>`;
}

function lineHtml(l: Line): string {
  const border = `border:1px solid ${LINE};${l.severity ? `border-left:4px solid ${EDGE[l.severity]};` : ""}`;
  const tag = l.pill
    ? ` <span style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:999px;background:#f4f4f5;color:${BODY};font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;vertical-align:middle;">${escapeHtml(l.pill)}</span>`
    : "";
  return [
    `<div style="margin:0 0 8px;padding:10px 12px;${border}border-radius:8px;">`,
    `<div style="font-size:14px;line-height:20px;font-weight:600;">${a(l.href, l.title, `color:${INK};text-decoration:none;`)}${tag}</div>`,
    l.meta ? `<div style="margin-top:2px;font-size:12px;line-height:18px;color:${MUTED};">${escapeHtml(l.meta)}</div>` : "",
    l.note ? `<div style="margin-top:4px;font-size:13px;line-height:19px;color:${BODY};">${escapeHtml(l.note)}</div>` : "",
    "</div>",
  ].join("");
}

function button(href: string, label: string): string {
  return a(href, label, `display:inline-block;margin:2px 8px 0 0;padding:7px 12px;border-radius:8px;background:${BUTTON};color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;`);
}

export function digestHtml(digest: Digest, links: DigestLinks, subject = digestSubject(digest)): string {
  const sections = digest.clients.map((c) => {
    const parts: string[] = [`<h2 style="margin:0 0 4px;font-size:17px;line-height:24px;color:${INK};">${escapeHtml(c.client.name)}</h2>`];
    for (const b of blocksFor(c, digest.email, links)) {
      parts.push(`<p style="margin:16px 0 6px;font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:${BODY};">${escapeHtml(b.heading)}</p>`);
      for (const l of b.lines) parts.push(lineHtml(l));
      if (b.more > 0) parts.push(`<div style="margin:0 0 8px;font-size:13px;color:${BODY};">And ${b.more} more: ${a(b.moreHref, b.moreLabel, `color:${LINK};`)}</div>`);
    }
    if (c.openAlerts) parts.push(`<p style="margin:8px 0 0;font-size:13px;color:${BODY};">${escapeHtml(openLine(c.openAlerts))}</p>`);
    const actions: string[] = [];
    if (c.waiting.length || c.changes.length || c.ready.length) actions.push(button(clientUrl(links, c.client.slug, "/content"), "Open Content"));
    if (c.planChanges.length || c.planComments.length || c.planApproved.length || c.reminders.length) {
      actions.push(button(clientUrl(links, c.client.slug, "/campaign-plans"), "Open Campaign Plans"));
    }
    if (c.newAlerts.length || c.openAlerts) actions.push(button(clientUrl(links, c.client.slug, "/measurement/signals?view=anomalies"), "See the alerts"));
    if (actions.length) parts.push(`<div style="margin-top:12px;">${actions.join("")}</div>`);
    return `<tr><td style="padding:20px 24px;border-top:1px solid ${LINE};">${parts.join("")}</td></tr>`;
  });

  const noteRows = notes(digest).map(
    (n) => `<tr><td style="padding:14px 24px;border-top:1px solid ${LINE};font-size:13px;line-height:19px;color:${BODY};">${escapeHtml(n)}</td></tr>`
  );
  const footerLinks = [a(`${links.base}/account`, "Email settings", `color:${MUTED};`), links.unsubscribe ? a(links.unsubscribe, "Unsubscribe", `color:${MUTED};`) : ""]
    .filter(Boolean)
    .join(" &middot; ");

  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only">',
    `<title>${escapeHtml(subject)}</title></head>`,
    `<body style="margin:0;padding:0;background:#f4f4f5;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f4f5;"><tr><td align="center" style="padding:24px 12px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;font-family:${FONT};color:${INK};">`,
    `<tr><td style="padding:20px 24px;">`,
    `<span style="display:inline-block;padding:5px 10px;border-radius:8px;background:${BRAND};color:#ffffff;font-size:14px;font-weight:700;">UTMBuilder</span>`,
    `<div style="margin-top:14px;font-size:13px;line-height:18px;color:${MUTED};">Daily email for ${escapeHtml(longDate(links.today))}</div>`,
    `<div style="margin-top:4px;font-size:19px;line-height:26px;font-weight:600;color:${INK};">${escapeHtml(digestSummary(digest))}</div>`,
    `</td></tr>`,
    ...sections,
    ...noteRows,
    `<tr><td style="padding:16px 24px;border-top:1px solid ${LINE};font-size:12px;line-height:18px;color:${MUTED};">${escapeHtml(FOOTER)}<br>${footerLinks}</td></tr>`,
    "</table></td></tr></table></body></html>",
  ].join("\n");
}
