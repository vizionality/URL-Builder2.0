// The activity log (migration 20261017_activity_log.sql): what each kind of
// change records and how it reads on the Activity page. Pure and unit-tested;
// lib/activity-store.ts writes and reads the rows, and the routes that change
// data record an entry once the change went through.
import { MEMBER_ROLES, type MemberRole } from "@/lib/roles";
import { BOT_DIMENSION_LABEL, type BotDimension } from "@/lib/bot-signals";
import { CHANNEL_LABEL, STATUS_LABEL, type UploadChannel, type UploadStatus } from "@/lib/media-library";
import { GOAL_INFO, GOAL_METRICS, monthLabel, type GoalValues } from "@/lib/goals";
import { formatMoney } from "@/lib/google-ads-report";
import { formatCustomerId } from "@/lib/google-ads-core";
import { isSlug } from "@/lib/client-slug";
import { STATUS_LABELS as PLAN_STATUS_LABELS, capChars, isPlanStatus, type PlanStatus } from "@/lib/campaign-plans";

// ---------- What gets recorded ----------

export const ACTIVITY_GROUPS = [
  { id: "team", label: "Team and access" },
  { id: "sources", label: "Google and data sources" },
  { id: "ads", label: "Google Ads pauses" },
  { id: "clients", label: "Clients and dashboards" },
  { id: "sharing", label: "Portal and sharing" },
  { id: "bots", label: "Bot filter" },
  { id: "reports", label: "Goals and reports" },
  { id: "content", label: "Content and images" },
  { id: "plans", label: "Campaign plans" },
] as const;
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number]["id"];

type Change<T> = { from: T; to: T };
export type GoogleAccess = "analytics" | "search_console" | "ads";
export type RefWithName = { id: string; name: string | null };
export type MatchType = "exact" | "phrase";
export type ImageChanges = {
  name?: Change<string>;
  channel?: Change<UploadChannel>;
  status?: Change<UploadStatus>;
  campaign?: Change<string | null>;
  utmContent?: Change<string>;
};
type Nothing = Record<string, never>;

// The details each action records: names and values, never tokens or passwords.
export type ActivityDetails = {
  "team.invited": { member: string; role: MemberRole; clients: string[] | null; canApprove: boolean };
  "team.changed": { member: string; role?: Change<MemberRole>; clients?: Change<string[] | null>; canApprove?: Change<boolean> };
  "team.removed": { member: string; role: MemberRole; clients: string[] | null };
  "team.joined": { role: MemberRole };
  "sources.google_connected": { login: string | null; again: boolean; access: GoogleAccess[] };
  "sources.google_disconnected": { login: string | null };
  // The login allowed the app to mark key events (analytics.edit), asked for
  // the first time someone marked one.
  "sources.key_events_allowed": { login: string | null };
  "sources.ga4_property": { from: RefWithName | null; to: RefWithName };
  "sources.gsc_site": { from: string | null; to: string | null };
  // No longer recorded (the BigQuery link test was removed); kept so older entries still read.
  "sources.bigquery_link": { property: string };
  "sources.ads_accounts": { login: string; added: RefWithName[]; removed: RefWithName[] };
  // An admin marked a linked Google Ads account as a Google Ad Grants account, or unmarked it.
  "sources.ad_grants": { account: RefWithName; on: boolean };
  // Meta: the account's Meta login (used read-only) and each client's ad accounts.
  "sources.meta_connected": { login: string | null; again: boolean };
  "sources.meta_disconnected": { login: string | null };
  "sources.meta_accounts": { added: RefWithName[]; removed: RefWithName[] };
  // Donations: a platform connected or disconnected, a CSV imported or removed.
  "sources.donations_connected": { platform: string; again: boolean; viaLink?: boolean };
  // A key request link made or cancelled (the client pastes their key there).
  "sources.donations_key_link": { platform: string; action: "created" | "cancelled" };
  "sources.donations_disconnected": { platform: string };
  "sources.donations_imported": { file: string | null; rows: number };
  "sources.donations_import_removed": Nothing;
  // Older form submissions imported from an Engaging Networks export file.
  "sources.forms_imported": { file: string | null; rows: number };
  // The tracking template the Campaign Audit expects (null: the app's default).
  "sources.audit_template": { from: string | null; to: string | null };
  "sources.key_event": { event: string };
  "sources.tracking_key": { replaced: boolean };
  "sources.conversion_events": { from: string[]; to: string[] };
  "ads.paused": { source: "term" | "pattern"; keyword: string; match: MatchType; account: RefWithName; campaigns: string[] };
  "ads.undone": { undone: { keyword: string; match: MatchType; campaign: string }[] };
  // A hand-checked Google Ad Grants rule ticked on Ad Grants Health.
  "ads.grants_checked": { account: RefWithName; rule: string };
  // Fix on the Campaign Audit: one setting changed on these campaigns.
  "ads.audit_fixed": { account: RefWithName; setting: string; to: string; campaigns: string[] };
  "clients.created": Nothing;
  // Competitor Ads: a competitor followed for the client, or no longer.
  "clients.competitor_added": { name: string };
  "clients.competitor_removed": { name: string };
  // Competitor Ads' weekly watch turned on or off for the client.
  "clients.competitor_watch_on": Nothing;
  "clients.competitor_watch_off": Nothing;
  "clients.locked": Nothing;
  "clients.unlocked": Nothing;
  // An admin let Claude see the client's Google Ads images when it picks
  // images for campaign plans, or stopped it.
  "clients.ads_images_on": Nothing;
  "clients.ads_images_off": Nothing;
  // The organization's type and sector, from the Onboarding page.
  "clients.profile": { types: string[]; sector: string | null };
  "sharing.portal_link_created": { protected: boolean };
  "sharing.portal_link_revoked": { createdAt: string | null };
  "sharing.report_shown": { month: string };
  "sharing.report_hidden": { month: string };
  "sharing.project_shared": { project: string; links: number };
  "bots.rules_added": { count: number; rules: { dimension: BotDimension; value: string }[] };
  "bots.rule_removed": { dimension: BotDimension; value: string };
  "bots.filter_on": Nothing;
  "bots.filter_off": Nothing;
  "reports.goals_saved": { month: string; goals: GoalValues; currency: string | null; donationsCurrency?: string | null };
  "reports.summary_written": { month: string };
  "reports.summary_edited": { month: string; first: boolean };
  "reports.summary_removed": { month: string };
  "content.voice_saved": Nothing;
  "content.facts_saved": Nothing;
  "content.images_uploaded": { count: number; names: string[]; channel: UploadChannel };
  "content.image_edited": { name: string; changes: ImageChanges };
  "content.images_deleted": { count: number; names: string[] };
  // source: drafted by Claude from a brief (in the format of `example`), or
  // imported from a document (`file`, when one was chosen) with Claude.
  "plans.created": {
    title: string;
    copiedFrom: string | null;
    datesMoved: boolean;
    source?: "claude" | "import";
    example?: string | null;
    file?: string | null;
  };
  "plans.status": { title: string; from: PlanStatus; to: PlanStatus };
  "plans.deleted": { title: string; status: PlanStatus };
  // A version sent to the client: for review, or the final one.
  "plans.sent": { title: string; version: number; final: boolean };
  // The client's answer on the review page, under the name they typed (the
  // entry's "who").
  "plans.client_decision": { title: string; version: number; decision: "approved" | "changes_requested"; name: string };
  "plans.review_link": { title: string; change: "created" | "new" | "password_set" | "password_removed" | "revoked" };
  // A comment the team deleted from the plan's review (both sides): who wrote
  // it, whether it was a reply, and how many replies went with it.
  "plans.comment_deleted": { title: string; author: string; by: "client" | "team"; reply: boolean; replies: number };
  // A step on the plan's Launch tab: ticked or unticked, its note changed, or
  // one of the team's own added, changed or removed.
  "plans.launch_step": { title: string; step: string; change: "done" | "undone" | "note" | "added" | "edited" | "removed" };
  // Create in Google Ads on the Launch tab: these campaigns made, paused, in
  // this account; or one forgotten (deleted in Google Ads), so it can be made again.
  "plans.ads_created": { title: string; account: RefWithName; campaigns: string[] };
  "plans.ads_forgotten": { title: string; campaign: string };
  "plans.ads_turned_on": { title: string; account: RefWithName; campaigns: string[] };
  "plans.ads_paused": { title: string; account: RefWithName; campaigns: string[] };
};
export type ActivityAction = keyof ActivityDetails;

export function groupOf(action: string): ActivityGroup | null {
  const id = action.split(".")[0];
  return ACTIVITY_GROUPS.some((g) => g.id === id) ? (id as ActivityGroup) : null;
}

export function groupLabel(group: ActivityGroup | null): string {
  return ACTIVITY_GROUPS.find((g) => g.id === group)?.label ?? "Other";
}

// Whether two client lists give the same access (null is every client).
export function sameClients(a: string[] | null, b: string[] | null): boolean {
  if (a === null || b === null) return a === b;
  const set = new Set(a);
  return new Set(b).size === set.size && b.every((s) => set.has(s));
}

// What a Google login was allowed to read, from the scopes Google granted.
export function googleAccess(scopes: string[]): GoogleAccess[] {
  const out: GoogleAccess[] = [];
  if (scopes.some((s) => s.endsWith("/analytics.readonly"))) out.push("analytics");
  if (scopes.some((s) => s.endsWith("/webmasters.readonly"))) out.push("search_console");
  if (scopes.some((s) => s.endsWith("/adwords"))) out.push("ads");
  return out;
}

// ---------- Cleaning before saving ----------

const SECRET_KEY = /^(token|access_token|refresh_token|password|password_hash|secret|api_key|key)$/i;
const MAX_TEXT = 300;
const MAX_ITEMS = 50;
const MAX_DEPTH = 4;
// Under the table's 8,000 byte check, with room for the spaces jsonb adds.
const MAX_BYTES = 6000;

function cleanValue(v: unknown, depth: number): unknown {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return capChars(v, MAX_TEXT);
  if (Array.isArray(v)) {
    if (depth >= MAX_DEPTH) return [];
    return v.slice(0, MAX_ITEMS).map((x) => cleanValue(x, depth + 1)).filter((x) => x !== undefined);
  }
  if (typeof v === "object") {
    if (depth >= MAX_DEPTH) return {};
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) continue;
      const c = cleanValue(x, depth + 1);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  return undefined;
}

// Details as saved: JSON values only, long text and lists cut short, and no
// key that could hold a secret. Anything still too large is replaced.
export function cleanDetails(details: unknown): Record<string, unknown> {
  const v = cleanValue(details, 0);
  const obj = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  return new TextEncoder().encode(JSON.stringify(obj)).length <= MAX_BYTES ? obj : { truncated: true };
}

// ---------- Reading an entry ----------

type Details = Record<string, unknown>;
type Ctx = { client: string | null; names: ReadonlyMap<string, string> };

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
const obj = (v: unknown): Details | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Details) : null);
const objs = (v: unknown): Details[] => (Array.isArray(v) ? v.map(obj).filter((x): x is Details => x !== null) : []);
const count = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : fallback);
const quote = (v: string) => `"${v}"`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// "A", "A and B", "A, B and C", "A, B and 4 more" (of `total` items in all).
export function listOf(items: string[], max = 3, total = items.length): string {
  const shown = items.slice(0, max);
  const rest = Math.max(total - shown.length, 0);
  if (!shown.length) return rest ? plural(rest, "more", "more") : "";
  if (rest) return `${shown.join(", ")} and ${rest.toLocaleString("en-US")} more`;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

function roleLabel(v: unknown): string {
  return MEMBER_ROLES.find((r) => r.id === v)?.label ?? (str(v) || "a member");
}

// A member's clients: null is every client.
function clientsPhrase(v: unknown, names: ReadonlyMap<string, string>): string {
  if (v === null || v === undefined) return "all clients";
  const slugs = strs(v);
  if (!slugs.length) return "no clients";
  return listOf(slugs.map((s) => names.get(s) ?? s));
}

function monthText(v: unknown): string {
  const m = str(v);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? monthLabel(m) : "a month's";
}

// "Dec 3, 2026"
function dayText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d);
}

function refText(v: unknown): string {
  const r = obj(v);
  const id = str(r?.id);
  const name = str(r?.name);
  return name && id ? `${name} (${id})` : name || id;
}

function adsAccountText(v: Details): string {
  const id = formatCustomerId(str(v.id));
  const name = str(v.name);
  return name ? `${name} (${id})` : id;
}

function adsAccounts(list: Details[]): string {
  if (list.length === 1) return `the Google Ads account ${adsAccountText(list[0])}`;
  return `${plural(list.length, "Google Ads account")}: ${listOf(list.map(adsAccountText))}`;
}

function metaAccounts(list: Details[]): string {
  if (list.length === 1) return `the Meta ad account ${refText(list[0])}`;
  return `${plural(list.length, "Meta ad account")}: ${listOf(list.map(refText))}`;
}

function campaignsText(names: string[]): string {
  if (!names.length) return "a campaign";
  if (names.length === 1) return names[0];
  return `${plural(names.length, "campaign")}: ${listOf(names)}`;
}

const matchText = (v: unknown): MatchType => (v === "phrase" ? "phrase" : "exact");

// "China (country)"
function botRuleText(dimension: unknown, value: unknown): string {
  const label = BOT_DIMENSION_LABEL[dimension as BotDimension] ?? str(dimension);
  return label ? `${str(value)} (${label.toLowerCase()})` : str(value);
}

function goalText(metric: (typeof GOAL_METRICS)[number], value: number, currency: string | null): string {
  return GOAL_INFO[metric].money ? formatMoney(value, currency, "text") : value.toLocaleString("en-US");
}

const ACCESS_LABEL: Record<GoogleAccess, string> = { analytics: "Google Analytics", search_console: "Search Console", ads: "Google Ads" };

const IMAGE_CHANGES: { key: keyof ImageChanges; text: (from: unknown, to: unknown) => string }[] = [
  { key: "name", text: (_from, to) => `renamed to ${quote(str(to))}` },
  { key: "channel", text: (from, to) => `channel from ${channelText(from)} to ${channelText(to)}` },
  { key: "status", text: (from, to) => `status from ${statusText(from)} to ${statusText(to)}` },
  { key: "campaign", text: (_from, to) => (str(to) ? `campaign ${str(to)}` : "campaign removed") },
  { key: "utmContent", text: (from, to) => `utm_content from ${str(from)} to ${str(to)}` },
];
const channelText = (v: unknown) => CHANNEL_LABEL[v as UploadChannel] ?? (str(v) || "none");
const statusText = (v: unknown) => STATUS_LABEL[v as UploadStatus] ?? (str(v) || "none");

// One sentence per action. Keyed by every action, so a new one needs its words.
const SENTENCES: { [A in ActivityAction]: (d: Details, ctx: Ctx) => string } = {
  "team.invited": (d, c) =>
    `Invited ${str(d.member)} as ${roleLabel(d.role)} for ${clientsPhrase(d.clients, c.names)}${d.canApprove === true ? ", able to approve content" : ""}`,
  "team.changed": (d, c) => {
    const parts: string[] = [];
    const role = obj(d.role);
    if (role) parts.push(`role from ${roleLabel(role.from)} to ${roleLabel(role.to)}`);
    const clients = obj(d.clients);
    if (clients) parts.push(`clients from ${clientsPhrase(clients.from, c.names)} to ${clientsPhrase(clients.to, c.names)}`);
    const approve = obj(d.canApprove);
    if (approve) parts.push(approve.to === true ? "can now approve content" : "can no longer approve content");
    return `Changed access for ${str(d.member)}${parts.length ? `: ${parts.join("; ")}` : ""}`;
  },
  "team.removed": (d) => `Removed ${str(d.member)} (${roleLabel(d.role)}) from the team`,
  "team.joined": (d) => `Joined the team as ${roleLabel(d.role)}`,
  "sources.google_connected": (d) => {
    const login = str(d.login);
    const access = strs(d.access).map((a) => ACCESS_LABEL[a as GoogleAccess]).filter(Boolean);
    return `${d.again === true ? "Reconnected" : "Connected"} ${login ? `the Google login ${login}` : "a Google login"}${access.length ? `, with access to ${listOf(access)}` : ""}`;
  },
  "sources.google_disconnected": (d) =>
    `Disconnected ${str(d.login) ? `the Google login ${str(d.login)}` : "a Google login"} from every client and Google Ads account that used it`,
  "sources.key_events_allowed": (d) =>
    `Allowed marking key events in Google Analytics with ${str(d.login) ? `the Google login ${str(d.login)}` : "a Google login"}`,
  "sources.ga4_property": (d) => {
    const from = refText(d.from);
    return from ? `Changed the GA4 property from ${from} to ${refText(d.to)}` : `Set the GA4 property to ${refText(d.to)}`;
  },
  "sources.gsc_site": (d) => {
    const from = str(d.from);
    const to = str(d.to);
    if (from && to) return `Changed the Search Console site from ${from} to ${to}`;
    if (to) return `Set the Search Console site to ${to}`;
    if (from) return `Removed the Search Console site ${from}`;
    return "Changed the Search Console site";
  },
  "sources.bigquery_link": (d) => `Linked the GA4 property ${str(d.property)} to BigQuery (daily export)`,
  "sources.ads_accounts": (d) => {
    const added = objs(d.added);
    const removed = objs(d.removed);
    if (added.length && removed.length) return `Linked ${adsAccounts(added)}; unlinked ${adsAccounts(removed)}`;
    if (added.length) return `Linked ${adsAccounts(added)}`;
    if (removed.length) return `Unlinked ${adsAccounts(removed)}`;
    return "Changed the linked Google Ads accounts";
  },
  "sources.meta_connected": (d) =>
    `${d.again === true ? "Reconnected" : "Connected"} ${str(d.login) ? `the Meta login ${str(d.login)}` : "a Meta login"} (read-only ad results)`,
  "sources.meta_disconnected": (d) =>
    `Disconnected ${str(d.login) ? `the Meta login ${str(d.login)}` : "the Meta login"}; Meta ad results stop updating`,
  "sources.donations_connected": (d) =>
    `${d.again === true ? "Reconnected" : "Connected"} ${str(d.platform) || "a donation platform"} for donations (read-only)${d.viaLink === true ? ": the client pasted the key on the key request link" : ""}`,
  "sources.donations_key_link": (d) =>
    d.action === "cancelled"
      ? `Cancelled the ${str(d.platform) || "donation platform"} key request link`
      : `Made a ${str(d.platform) || "donation platform"} key request link for the client (works once, for 7 days)`,
  "sources.donations_disconnected": (d) => `Disconnected ${str(d.platform) || "a donation platform"}; its donations stay`,
  "sources.donations_imported": (d) =>
    `Imported ${typeof d.rows === "number" ? `${d.rows.toLocaleString("en-US")} donation${d.rows === 1 ? "" : "s"}` : "donations"}${str(d.file) ? ` from ${str(d.file)}` : ""}`,
  "sources.donations_import_removed": () => "Removed the imported donations",
  "sources.forms_imported": (d) =>
    `Imported ${typeof d.rows === "number" ? `${d.rows.toLocaleString("en-US")} form submission${d.rows === 1 ? "" : "s"}` : "form submissions"}${str(d.file) ? ` from ${str(d.file)}` : ""}`,
  "sources.meta_accounts": (d) => {
    const added = objs(d.added);
    const removed = objs(d.removed);
    if (added.length && removed.length) return `Linked ${metaAccounts(added)}; unlinked ${metaAccounts(removed)}`;
    if (added.length) return `Linked ${metaAccounts(added)}`;
    if (removed.length) return `Unlinked ${metaAccounts(removed)}`;
    return "Changed the linked Meta ad accounts";
  },
  "sources.ad_grants": (d) =>
    d.on === true
      ? `Marked ${adsAccounts([obj(d.account) ?? {}])} as a Google Ad Grants account`
      : `Unmarked ${adsAccounts([obj(d.account) ?? {}])} as a Google Ad Grants account`,
  "ads.grants_checked": (d) => `Confirmed "${str(d.rule)}" for ${adsAccounts([obj(d.account) ?? {}])}`,
  "sources.audit_template": (d) =>
    str(d.to) ? `Set the tracking template the Campaign Audit expects to ${str(d.to)}` : "Set the Campaign Audit back to the default tracking template",
  "sources.key_event": (d) => `Marked ${str(d.event)} as a key event in GA4`,
  "sources.tracking_key": (d) =>
    d.replaced === true ? "Replaced the attribution tracking key (the old snippet stopped sending)" : "Created the attribution tracking key",
  "sources.conversion_events": (d) => {
    const to = strs(d.to);
    return to.length ? `Set the extra attribution conversion events to ${listOf(to, 5)}` : "Removed the extra attribution conversion events";
  },
  "clients.competitor_added": (d) => `Added ${quote(str(d.name))} to Competitor Ads`,
  "clients.competitor_removed": (d) => `Removed ${quote(str(d.name))} from Competitor Ads`,
  "clients.competitor_watch_on": () => "Turned on the weekly competitor watch",
  "clients.competitor_watch_off": () => "Turned off the weekly competitor watch",
  "ads.audit_fixed": (d) =>
    `Changed the ${str(d.setting).toLowerCase()} to ${quote(str(d.to))} in ${campaignsText(strs(d.campaigns))} (${adsAccounts([obj(d.account) ?? {}])})`,
  "ads.paused": (d) => {
    const what = d.source === "pattern" ? "the pattern" : "the search term";
    return `Paused ${what} ${quote(str(d.keyword))} in ${campaignsText(strs(d.campaigns))} (${matchText(d.match)} match negative keyword)`;
  },
  "ads.undone": (d) => {
    const groups = new Map<string, { keyword: string; campaigns: string[] }>();
    const items = objs(d.undone);
    for (const n of items) {
      const keyword = str(n.keyword);
      const key = `${matchText(n.match)}\u0000${keyword}`;
      const g = groups.get(key) ?? { keyword, campaigns: [] };
      g.campaigns.push(str(n.campaign) || "a campaign");
      groups.set(key, g);
    }
    const list = [...groups.values()];
    if (list.length === 1) return `Undid the pause of ${quote(list[0].keyword)} in ${campaignsText(list[0].campaigns)}`;
    const parts = list.map((g) => `${quote(g.keyword)} in ${g.campaigns.length === 1 ? g.campaigns[0] : plural(g.campaigns.length, "campaign")}`);
    return `Undid ${plural(items.length, "pause")}: ${listOf(parts)}`;
  },
  "clients.created": (_d, c) => (c.client ? `Added the client ${c.client}` : "Added a client"),
  "clients.locked": () => "Locked the dashboards, so only admins can change their layout",
  "clients.unlocked": () => "Unlocked the dashboards",
  "clients.ads_images_on": () => "Let VizionIQ see the ad account images (Google Ads and Meta) when it picks images for campaign plans",
  "clients.ads_images_off": () => "Stopped VizionIQ seeing the ad account images (Google Ads and Meta) when it picks images for campaign plans",
  "clients.profile": (d) => {
    const types = Array.isArray(d.types) ? d.types.filter((t): t is string => typeof t === "string") : [];
    return `Set the organization type to ${types.length ? types.join(", ") : "none"}${str(d.sector) ? `, sector ${str(d.sector)}` : ""}`;
  },
  "sharing.portal_link_created": (d) => `Created a client portal link${d.protected === true ? " with a password" : ""}`,
  "sharing.portal_link_revoked": (d) => {
    const made = dayText(str(d.createdAt));
    return `Turned off a client portal link${made ? ` made ${made}` : ""}`;
  },
  "sharing.report_shown": (d) => `Showed the ${monthText(d.month)} report in the client portal`,
  "sharing.report_hidden": (d) => `Stopped showing the ${monthText(d.month)} report in the client portal`,
  "sharing.project_shared": (d) => `Shared the Bulk Builder project ${quote(str(d.project))} (${plural(count(d.links, 0), "link")})`,
  "bots.rules_added": (d) => {
    const rules = objs(d.rules).map((r) => botRuleText(r.dimension, r.value));
    const n = count(d.count, rules.length);
    return `Added ${plural(n, "rule")} to the bot filter: ${listOf(rules, 3, n)}`;
  },
  "bots.rule_removed": (d) => `Removed the bot filter rule ${botRuleText(d.dimension, d.value)}`,
  "bots.filter_on": () => "Turned the bot filter on",
  "bots.filter_off": () => "Turned the bot filter off, so reports include the traffic its rules leave out",
  "reports.goals_saved": (d) => {
    const goals = obj(d.goals) ?? {};
    const currency = str(d.currency) || null;
    const donationsCurrency = str(d.donationsCurrency) || currency;
    const parts = GOAL_METRICS.flatMap((m) => {
      const v = goals[m];
      const cur = GOAL_INFO[m].source === "donations" ? donationsCurrency : currency;
      return typeof v === "number" && Number.isFinite(v) ? [`${GOAL_INFO[m].label} ${goalText(m, v, cur)}`] : [];
    });
    const month = monthText(d.month);
    return parts.length ? `Set the monthly goals from ${month}: ${parts.join(", ")}` : `Cleared the monthly goals from ${month}`;
  },
  "reports.summary_written": (d) => `Had VizionIQ write the ${monthText(d.month)} report summary`,
  "reports.summary_edited": (d) => `${d.first === true ? "Wrote" : "Edited"} the ${monthText(d.month)} report summary`,
  "reports.summary_removed": (d) => `Removed the ${monthText(d.month)} report summary`,
  "content.voice_saved": () => "Saved the brand voice for Content",
  "content.facts_saved": () => "Saved the facts about the business that VizionIQ may use",
  "content.images_uploaded": (d) => {
    const names = strs(d.names);
    const n = count(d.count, names.length);
    return `Uploaded ${plural(n, "image")} for ${channelText(d.channel)} to the Media Library: ${listOf(names, 3, n)}`;
  },
  "content.image_edited": (d) => {
    const changes = obj(d.changes) ?? {};
    const parts = IMAGE_CHANGES.flatMap(({ key, text }) => {
      const c = obj(changes[key]);
      return c ? [text(c.from, c.to)] : [];
    });
    return `Edited the image ${quote(str(d.name))}${parts.length ? `: ${parts.join(", ")}` : ""}`;
  },
  "content.images_deleted": (d) => {
    const names = strs(d.names);
    const n = count(d.count, names.length);
    return `Deleted ${plural(n, "image")} from the Media Library: ${listOf(names, 3, n)}`;
  },
  "plans.created": (d) => {
    if (d.source === "claude") {
      const example = str(d.example);
      return `Had VizionIQ draft ${planRef(d.title)}${example ? ` in the format of ${quote(example)}` : ""}`;
    }
    if (d.source === "import") {
      const file = str(d.file);
      return `Imported ${planRef(d.title)}${file ? ` from ${quote(file)}` : ""} with VizionIQ`;
    }
    const from = str(d.copiedFrom);
    const copy = from ? ` from a copy of ${quote(from)}${d.datesMoved === true ? ", its dates moved a year later" : ""}` : "";
    return `Created ${planRef(d.title)}${copy}`;
  },
  "plans.status": (d) => {
    const to = planStatusText(d.to);
    const from = planStatusText(d.from);
    return to ? `Moved ${planRef(d.title)} ${from ? `from ${from} ` : ""}to ${to}` : `Changed the status of ${planRef(d.title)}`;
  },
  "plans.deleted": (d) => {
    const status = planStatusText(d.status);
    return `Deleted ${planRef(d.title)}${status ? ` (${status})` : ""}`;
  },
  "plans.sent": (d) => {
    const v = typeof d.version === "number" ? `version ${d.version} of ` : "";
    return `Sent ${v}${planRef(d.title)} to the client${d.final === true ? " as the final version" : " for review"}`;
  },
  "plans.client_decision": (d) => {
    const v = typeof d.version === "number" ? `version ${d.version} of ` : "";
    return d.decision === "approved" ? `Approved ${v}${planRef(d.title)}` : `Asked for changes to ${v}${planRef(d.title)}`;
  },
  "plans.review_link": (d) => {
    const plan = planRef(d.title);
    switch (d.change) {
      case "created":
        return `Made a review link for ${plan}`;
      case "new":
        return `Replaced the review link of ${plan} (the old one stopped working)`;
      case "password_set":
        return `Set a password on the review link of ${plan}`;
      case "password_removed":
        return `Removed the password from the review link of ${plan}`;
      default:
        return `Turned off the review link of ${plan}`;
    }
  },
  "plans.comment_deleted": (d) => {
    const author = str(d.author);
    const by = author ? ` by ${quote(author)}${d.by === "client" ? " (client)" : ""}` : "";
    const replies = d.reply === true ? 0 : count(d.replies, 0);
    const withReplies = replies === 1 ? " and its reply" : replies > 1 ? ` and its ${plural(replies, "reply", "replies")}` : "";
    return `Deleted ${d.reply === true ? "a reply" : "a comment"}${by}${withReplies} on ${planRef(d.title)}`;
  },
  "plans.ads_created": (d) =>
    `Created ${campaignsText(strs(d.campaigns))}, paused, in ${adsAccounts([obj(d.account) ?? {}])} from ${planRef(d.title)}`,
  "plans.ads_forgotten": (d) => `Let ${str(d.campaign) ? quote(str(d.campaign)) : "a campaign"} be created in Google Ads again from ${planRef(d.title)}`,
  "plans.ads_turned_on": (d) => `Turned on ${campaignsText(strs(d.campaigns))} in ${adsAccounts([obj(d.account) ?? {}])} from ${planRef(d.title)}`,
  "plans.ads_paused": (d) => `Paused ${campaignsText(strs(d.campaigns))} in ${adsAccounts([obj(d.account) ?? {}])} from ${planRef(d.title)}`,
  "plans.launch_step": (d) => {
    const plan = planRef(d.title);
    const step = str(d.step) ? quote(str(d.step)) : "a launch step";
    switch (d.change) {
      case "done":
        return `Marked ${step} done in ${plan}`;
      case "undone":
        return `Marked ${step} not done in ${plan}`;
      case "note":
        return `Changed the note on ${step} in ${plan}`;
      case "added":
        return `Added the launch step ${step} to ${plan}`;
      case "edited":
        return `Changed the launch step ${step} in ${plan}`;
      case "removed":
        return `Removed the launch step ${step} from ${plan}`;
      default:
        return `Changed a launch step in ${plan}`;
    }
  },
};

function planRef(title: unknown): string {
  return str(title) ? `the campaign plan ${quote(str(title))}` : "a campaign plan";
}

function planStatusText(v: unknown): string {
  return isPlanStatus(v) ? PLAN_STATUS_LABELS[v] : "";
}

export const ACTIVITY_ACTIONS = Object.keys(SENTENCES) as ActivityAction[];

export function isActivityAction(v: unknown): v is ActivityAction {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SENTENCES, v);
}

// The sentence an entry reads as. Details come from the database, so every
// field is read with care. `names` maps client slugs to their names now.
export function describeActivity(action: string, details: unknown, client: string | null, names: ReadonlyMap<string, string> = new Map()): string {
  if (!isActivityAction(action)) return "Made a change";
  return SENTENCES[action](obj(details) ?? {}, { client, names });
}

// ---------- The page's entries ----------

export type ActivityRow = {
  id: number;
  created_at: string;
  actor_id: string | null;
  actor_email: string | null;
  client_slug: string | null;
  client_name: string | null;
  action: string;
  details: unknown;
};

export type ActivityEntry = {
  id: number;
  at: string;
  actor: string;
  actorId: string | null;
  group: ActivityGroup | null;
  client: { slug: string; name: string } | null;
  text: string;
};

// A client's answer on a plan's review page: the name they typed.
function clientActor(row: ActivityRow): string {
  if (row.action !== "plans.client_decision") return "";
  const name = str(obj(row.details)?.name);
  return name ? `${name} (client)` : "The client";
}

// A row as the page shows it: the client by its name now (else as it was).
export function toActivityEntry(row: ActivityRow, names: ReadonlyMap<string, string>): ActivityEntry {
  const slug = row.client_slug;
  const clientName = slug ? (names.get(slug) ?? row.client_name ?? slug) : null;
  return {
    id: Number(row.id),
    at: row.created_at,
    actor: row.actor_email || clientActor(row) || "Someone",
    actorId: row.actor_id,
    group: groupOf(row.action),
    client: slug && clientName ? { slug, name: clientName } : null,
    text: describeActivity(row.action, row.details, clientName, names),
  };
}

export const ACTIVITY_PAGE = 50;
export const ACTIVITY_MAX_PAGE = 200;
export const ACTIVITY_RETENTION_DAYS = 730;

export type ActivityQuery = {
  client: string | null;
  // Only entries about the account (the team and Google logins).
  account: boolean;
  group: ActivityGroup | null;
  person: string | null;
  q: string;
  before: number | null;
  limit: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseActivityQuery(sp: URLSearchParams): ActivityQuery {
  const client = sp.get("client");
  const group = sp.get("group");
  const person = sp.get("person");
  const before = sp.get("before") ?? "";
  const limit = Number(sp.get("limit"));
  return {
    client: isSlug(client) ? client : null,
    account: sp.get("account") === "1",
    group: ACTIVITY_GROUPS.some((g) => g.id === group) ? (group as ActivityGroup) : null,
    person: person && UUID_RE.test(person) ? person.toLowerCase() : null,
    q: (sp.get("q") ?? "").trim().toLowerCase().slice(0, 100),
    before: /^\d{1,15}$/.test(before) ? Number(before) : null,
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, ACTIVITY_MAX_PAGE) : ACTIVITY_PAGE,
  };
}

// A case-insensitive "contains" pattern for ILIKE, with its wildcards escaped.
export function containsPattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// The cutoff the nightly cron deletes before.
export function activityCutoff(now: number): string {
  return new Date(now - ACTIVITY_RETENTION_DAYS * 86_400_000).toISOString();
}

// Entries in runs of the same day, newest first as they came. `dayOf` gives
// an entry's day where the reader is.
export function groupByDay<T extends { at: string }>(entries: T[], dayOf: (iso: string) => string): { day: string; entries: T[] }[] {
  const out: { day: string; entries: T[] }[] = [];
  for (const e of entries) {
    const day = dayOf(e.at);
    const last = out[out.length - 1];
    if (last && last.day === day) last.entries.push(e);
    else out.push({ day, entries: [e] });
  }
  return out;
}

// The Export's rows, one per entry. `when` writes the time where the reader is.
export function activityCsvRows(entries: ActivityEntry[], when: (iso: string) => string): Record<string, string>[] {
  return entries.map((e) => ({
    When: when(e.at),
    Who: e.actor,
    Client: e.client?.name ?? "Account",
    Type: groupLabel(e.group),
    What: e.text,
  }));
}
