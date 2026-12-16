// Anomalies on the Signals page: the alert shape GET /api/anomalies returns and
// the helpers the page and the routes share (labels, sorting, filters, ids,
// dates). Pure and unit-tested; the detectors are in lib/anomaly-detect.ts.

export type AnomalySource = "ga4" | "google_ads" | "competitors" | "connection";
export type AnomalySeverity = "critical" | "warning" | "info";
export type AnomalyStatus = "active" | "resolved";
// Which product's logo the card shows.
export type AnomalyPlatform = "ga4" | "google_ads" | "search_console" | "competitors";

export type Ga4MetricId = "sessions" | "conversions" | "conversionRate";

export const GA4_METRICS: { id: Ga4MetricId; label: string }[] = [
  { id: "sessions", label: "Sessions" },
  { id: "conversions", label: "Conversions" },
  { id: "conversionRate", label: "Conversion rate" },
];

export type AnomalyKind =
  | "ga4_drop"
  | "ga4_spike"
  | "ga4_tracking"
  | "ga4_no_data"
  | "ads_overspend"
  | "ads_campaign_stopped"
  | "ads_account_stopped"
  | "ads_ctr_drop"
  | "ads_cpc_jump"
  | "ads_cpa_jump"
  | "ads_tracking"
  | "grants_ctr"
  | "grants_conversions"
  | "grants_structure"
  | "grants_checklist"
  | "competitor_new_ads"
  | "connection_login"
  | "connection_ga4"
  | "connection_ads"
  | "connection_ads_stale";

// Where View goes: a Signals chart on the same page, or another page of the client.
export type AnomalyLink = { kind: "metric"; metric: Ga4MetricId } | { kind: "path"; path: string; label: string };

export type Anomaly = {
  // Stable while the problem lasts: kind, subject and the day it started.
  id: string;
  kind: AnomalyKind;
  source: AnomalySource;
  platform: AnomalyPlatform;
  severity: AnomalySeverity;
  // Resolved: the numbers are back to normal (kept on the list for a while).
  status: AnomalyStatus;
  title: string;
  // The "Why" line, with the numbers behind it.
  detail: string;
  // The Ads account and the campaign or metric the alert is about.
  account: string | null;
  subject: string | null;
  // The headline number and what it's compared with, formatted.
  figure: string | null;
  figureNote: string | null;
  startedOn: string;
  lastSeenOn: string;
  link: AnomalyLink;
  // Connection problems go away when fixed, so they can't be acknowledged.
  ackable: boolean;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  // GA4 level shifts: the Signals rows (fired_on dates) the episode groups.
  signalDates?: string[];
};

const PILLS: Record<AnomalyKind, string> = {
  ga4_drop: "Drop",
  ga4_spike: "Spike",
  ga4_tracking: "Tracking",
  ga4_no_data: "Tracking",
  ads_overspend: "Overspend",
  ads_campaign_stopped: "Stopped",
  ads_account_stopped: "Stopped",
  ads_ctr_drop: "CTR drop",
  ads_cpc_jump: "Cost jump",
  ads_cpa_jump: "Cost jump",
  ads_tracking: "Tracking",
  grants_ctr: "Ad Grants",
  grants_conversions: "Ad Grants",
  grants_structure: "Ad Grants",
  grants_checklist: "Ad Grants",
  competitor_new_ads: "New ads",
  connection_login: "Connection",
  connection_ga4: "Connection",
  connection_ads: "Connection",
  connection_ads_stale: "Connection",
};

export function anomalyPill(a: Pick<Anomaly, "kind" | "status">): string {
  return a.status === "resolved" ? "Resolved" : PILLS[a.kind];
}

export const SOURCE_LABELS: Record<AnomalySource, string> = {
  ga4: "Google Analytics",
  google_ads: "Google Ads",
  competitors: "Competitors",
  connection: "Connections",
};

const SEVERITY_RANK: Record<AnomalySeverity, number> = { critical: 0, warning: 1, info: 2 };

// Open before acknowledged, active before resolved, then the most serious and
// the most recent first.
export function sortAnomalies(list: Anomaly[]): Anomaly[] {
  return [...list].sort(
    (a, b) =>
      Number(Boolean(a.acknowledgedAt)) - Number(Boolean(b.acknowledgedAt)) ||
      Number(a.status === "resolved") - Number(b.status === "resolved") ||
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.lastSeenOn.localeCompare(a.lastSeenOn) ||
      b.startedOn.localeCompare(a.startedOn) ||
      a.id.localeCompare(b.id)
  );
}

// Open: not acknowledged yet (active or recently resolved).
export type AnomalyView = "open" | "acknowledged" | "all";

export function filterAnomalies(list: Anomaly[], view: AnomalyView, source: AnomalySource | "all" = "all"): Anomaly[] {
  return list.filter(
    (a) =>
      (source === "all" || a.source === source) &&
      (view === "all" || (view === "open" ? !a.acknowledgedAt : Boolean(a.acknowledgedAt)))
  );
}

// The "N active" count: still happening and nobody has acknowledged it.
export function activeCount(list: Anomaly[]): number {
  return list.filter((a) => a.status === "active" && !a.acknowledgedAt).length;
}

// ---------- Ids ----------

// Kinds a person can acknowledge (the first part of their ids).
const ACKABLE_PREFIXES = new Set([
  "ga4",
  "ga4_tracking",
  "ga4_no_data",
  "ads_overspend",
  "ads_campaign_stopped",
  "ads_account_stopped",
  "ads_ctr_drop",
  "ads_cpc_jump",
  "ads_cpa_jump",
  "ads_tracking",
  "grants_ctr",
  "grants_conversions",
  "grants_structure",
  "grants_checklist",
  "competitor_new_ads",
]);
const ID_RE = /^[a-z0-9_]+(?::[A-Za-z0-9_.-]{1,64}){1,4}$/;
export const MAX_ANOMALY_ID = 200;

export function isAckableId(id: unknown): id is string {
  if (typeof id !== "string" || id.length > MAX_ANOMALY_ID || !ID_RE.test(id)) return false;
  return ACKABLE_PREFIXES.has(id.slice(0, id.indexOf(":")));
}

// A GA4 level shift's id: "ga4:<metric>:<up|down>:<first signal date>".
export function ga4BreakId(metric: Ga4MetricId, direction: "up" | "down", startedOn: string): string {
  return `ga4:${metric}:${direction}:${startedOn}`;
}

export function parseGa4BreakId(id: string): { metric: Ga4MetricId; direction: "up" | "down"; startedOn: string } | null {
  const m = /^ga4:(sessions|conversions|conversionRate):(up|down):(\d{4}-\d{2}-\d{2})$/.exec(id);
  return m ? { metric: m[1] as Ga4MetricId, direction: m[2] as "up" | "down", startedOn: m[3] } : null;
}

// ---------- Dates ----------

function utc(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

// "Dec 10"
export function shortDate(iso: string): string {
  return utc(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

// "Wednesday"
export function weekdayName(iso: string): string {
  return utc(iso).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

// "Dec 10" or "Dec 8 to Dec 10"
export function dayRange(start: string, end: string): string {
  return start === end ? shortDate(start) : `${shortDate(start)} to ${shortDate(end)}`;
}

// When the card says it happened: "Since Dec 8" while active, the days once resolved.
export function anomalyWhen(a: Pick<Anomaly, "status" | "startedOn" | "lastSeenOn">): string {
  return a.status === "active" ? `Since ${shortDate(a.startedOn)}` : dayRange(a.startedOn, a.lastSeenOn);
}
