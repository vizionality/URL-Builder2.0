// Pure helpers for the Google Ads tab: sums of the synced daily campaign rows,
// the metrics derived from them, trend buckets, campaign sorting, display
// formats and CSV rows. No IO, unit-tested. Cost stays in micros through every
// sum and is divided by 1,000,000 only when the metrics are derived.
import { addDays, todayIn } from "@/lib/dates";
import { BACKFILL_DAYS, formatCustomerId } from "@/lib/google-ads-core";
import { bucketStart, compact, pctDelta, type TimeGrain } from "@/lib/report";

// ---------- Sums ----------

export type AdsBase = {
  costMicros: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversionsValue: number;
};

export const EMPTY_BASE: AdsBase = { costMicros: 0, impressions: 0, clicks: 0, conversions: 0, conversionsValue: 0 };

// A google_ads_campaign_daily row as the report reads it (bigint and numeric
// columns may arrive as strings).
export type AdsStoredRow = {
  customer_id: string;
  date: string;
  campaign_id: string;
  campaign_name: string | null;
  campaign_status: string | null;
  channel_type: string | null;
  cost_micros: number | string | null;
  impressions: number | string | null;
  clicks: number | string | null;
  conversions: number | string | null;
  conversions_value: number | string | null;
};

export type AdsDay = AdsBase & { date: string };

export type AdsCampaign = AdsBase & {
  customerId: string;
  campaignId: string;
  name: string;
  status: string | null;
  channelType: string | null;
};

export type AdsReport = {
  totals: AdsBase;
  // The previous period of the same length. Null when the synced data doesn't
  // reach back to its first day, so a %Δ would compare against missing days.
  previous: AdsBase | null;
  // Every day from the later of the range start and dataStart, zero-filled.
  daily: AdsDay[];
  // Campaigns with activity in the range, biggest spend first.
  campaigns: AdsCampaign[];
};

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function addInto(acc: AdsBase, b: AdsBase): void {
  acc.costMicros += b.costMicros;
  acc.impressions += b.impressions;
  acc.clicks += b.clicks;
  acc.conversions += b.conversions;
  acc.conversionsValue += b.conversionsValue;
}

// Sums stored rows into the report for [start, end] and its previous period
// [prevStart, prevEnd]. Rows before dataStart (the first day every account in
// view has synced) are left out, so a total never mixes complete and missing days.
export function buildAdsReport(
  rows: AdsStoredRow[],
  o: { start: string; end: string; prevStart: string; prevEnd: string; dataStart?: string | null }
): AdsReport {
  const dataStart = o.dataStart ?? "";
  const totals = { ...EMPTY_BASE };
  const previous = { ...EMPTY_BASE };
  const days = new Map<string, AdsDay>();
  for (let d = dataStart > o.start ? dataStart : o.start; d <= o.end; d = addDays(d, 1)) days.set(d, { date: d, ...EMPTY_BASE });
  const campaigns = new Map<string, AdsCampaign>();
  const lastDates = new Map<string, string>();

  for (const r of rows) {
    const date = String(r.date).slice(0, 10);
    if (date < dataStart) continue;
    const b: AdsBase = {
      costMicros: num(r.cost_micros),
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      conversions: num(r.conversions),
      conversionsValue: num(r.conversions_value),
    };
    if (date >= o.prevStart && date <= o.prevEnd) addInto(previous, b);
    if (date < o.start || date > o.end) continue;
    addInto(totals, b);
    const day = days.get(date);
    if (day) addInto(day, b);
    // Name, status and type are Google's values when the day was last synced,
    // so the latest day's are the current ones.
    const key = `${r.customer_id}:${r.campaign_id}`;
    const latest = { name: r.campaign_name || r.campaign_id, status: r.campaign_status, channelType: r.channel_type };
    const seen = lastDates.get(key);
    let c = campaigns.get(key);
    if (!c) {
      c = { customerId: r.customer_id, campaignId: r.campaign_id, ...latest, ...EMPTY_BASE };
      campaigns.set(key, c);
    } else if (seen && date > seen) {
      Object.assign(c, latest);
    }
    if (!seen || date > seen) lastDates.set(key, date);
    addInto(c, b);
  }

  return {
    totals,
    previous: dataStart <= o.prevStart ? previous : null,
    daily: [...days.values()],
    campaigns: sortCampaigns([...campaigns.values()], "spend", "desc"),
  };
}

// ---------- Synced data coverage ----------

// The first day an account has synced data for: its first sync pulled
// BACKFILL_DAYS days back from that day, in the account's time zone.
export function adsDataStart(timeZone: string | null, backfilledAt: string | null): string | null {
  if (!backfilledAt) return null;
  const at = new Date(backfilledAt);
  if (Number.isNaN(at.getTime())) return null;
  return addDays(todayIn(timeZone, at), -BACKFILL_DAYS);
}

// The last complete day an account has synced data for: the day before its
// last sync, in the account's time zone (that day was still running, so its
// numbers were partial; the next nightly sync fills it in).
export function adsDataEnd(timeZone: string | null, lastSyncedAt: string | null): string | null {
  if (!lastSyncedAt) return null;
  const at = new Date(lastSyncedAt);
  if (Number.isNaN(at.getTime())) return null;
  return addDays(todayIn(timeZone, at), -1);
}

// For the accounts in view that have synced: the first day all of them have
// data for, the last complete day all of them have, and the last sync of the
// one updated longest ago.
export function scopeCoverage(
  accounts: { timeZone: string | null; backfilledAt: string | null; lastSyncedAt: string | null }[]
): { dataStart: string | null; dataEnd: string | null; updatedAt: string | null } {
  let dataStart: string | null = null;
  let dataEnd: string | null = null;
  let updatedAt: string | null = null;
  for (const a of accounts) {
    const start = adsDataStart(a.timeZone, a.backfilledAt);
    if (!start) continue;
    if (!dataStart || start > dataStart) dataStart = start;
    const end = adsDataEnd(a.timeZone, a.lastSyncedAt);
    if (end && (!dataEnd || end < dataEnd)) dataEnd = end;
    const t = a.lastSyncedAt ? Date.parse(a.lastSyncedAt) : NaN;
    if (Number.isFinite(t) && (!updatedAt || t < Date.parse(updatedAt))) updatedAt = a.lastSyncedAt;
  }
  return { dataStart, dataEnd, updatedAt };
}

// ---------- Which accounts a report covers ----------

export type ScopeAccount = { customerId: string; currencyCode: string | null };
export type AdsScope = { account: string | null; currency: string; customerIds: string[] };

// The currencies a client's accounts use, most accounts first (ties A to Z).
// A missing currency code is "".
export function currencyGroups(accounts: ScopeAccount[]): { currency: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const a of accounts) counts.set(a.currencyCode ?? "", (counts.get(a.currencyCode ?? "") ?? 0) + 1);
  return [...counts]
    .map(([currency, count]) => ({ currency, count }))
    .sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}

// One account, or every account in one currency: totals never add up
// different currencies. An unknown account or currency falls back to the
// currency most of the client's accounts use.
export function pickScope(accounts: ScopeAccount[], want: { account?: string | null; currency?: string | null }): AdsScope {
  const one = want.account ? accounts.find((a) => a.customerId === want.account) : undefined;
  if (one) return { account: one.customerId, currency: one.currencyCode ?? "", customerIds: [one.customerId] };
  const groups = currencyGroups(accounts);
  const asked = want.currency != null ? groups.find((g) => g.currency === want.currency) : undefined;
  const currency = (asked ?? groups[0])?.currency ?? "";
  return { account: null, currency, customerIds: accounts.filter((a) => (a.currencyCode ?? "") === currency).map((a) => a.customerId) };
}

// ---------- Metrics ----------

export type AdsMetrics = {
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  conversions: number;
  costPerConversion: number | null;
  conversionsValue: number;
  roas: number | null;
};

export type AdsMetricId = keyof AdsMetrics;

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

// Ratios come from the sums (never averaged), and are null without a base:
// CTR without impressions, cost per click without clicks, and so on.
export function deriveMetrics(b: AdsBase): AdsMetrics {
  const spend = b.costMicros / 1_000_000;
  return {
    spend,
    impressions: b.impressions,
    clicks: b.clicks,
    ctr: ratio(b.clicks, b.impressions),
    cpc: ratio(spend, b.clicks),
    conversions: b.conversions,
    costPerConversion: ratio(spend, b.conversions),
    conversionsValue: b.conversionsValue,
    roas: ratio(b.conversionsValue, spend),
  };
}

export type MetricFormat = "money" | "count" | "decimal" | "percent" | "ratio";

// "better" says which way a change reads as good. Spend is neither.
export const ADS_METRICS: { id: AdsMetricId; label: string; format: MetricFormat; better: "up" | "down" | "neutral" }[] = [
  { id: "spend", label: "Spend", format: "money", better: "neutral" },
  { id: "impressions", label: "Impressions", format: "count", better: "up" },
  { id: "clicks", label: "Clicks", format: "count", better: "up" },
  { id: "ctr", label: "CTR", format: "percent", better: "up" },
  { id: "cpc", label: "Avg. CPC", format: "money", better: "down" },
  { id: "conversions", label: "Conversions", format: "decimal", better: "up" },
  { id: "costPerConversion", label: "Cost per conversion", format: "money", better: "down" },
  { id: "conversionsValue", label: "Conversion value", format: "money", better: "up" },
  { id: "roas", label: "ROAS", format: "ratio", better: "up" },
];

// The scorecards, in order.
export const ADS_SCORECARDS: AdsMetricId[] = ["spend", "impressions", "clicks", "ctr", "cpc", "conversions", "costPerConversion", "roas"];

export function metricInfo(id: AdsMetricId) {
  return ADS_METRICS.find((m) => m.id === id) ?? ADS_METRICS[0];
}

export function parseAdsMetric(v: string | null, fallback: AdsMetricId): AdsMetricId {
  return ADS_METRICS.some((m) => m.id === v) ? (v as AdsMetricId) : fallback;
}

// %Δ of every metric vs the previous period (a percentage, like pctDelta).
// Null when there's nothing to compare with.
export function metricDeltas(cur: AdsBase, prev: AdsBase | null): Record<AdsMetricId, number | null> {
  const a = deriveMetrics(cur);
  const b = prev ? deriveMetrics(prev) : null;
  const out = {} as Record<AdsMetricId, number | null>;
  for (const { id } of ADS_METRICS) {
    const x = a[id];
    const y = b ? b[id] : null;
    out[id] = x === null || y === null ? null : pctDelta(x, y);
  }
  return out;
}

// How a change reads: good (green), bad (red) or neutral (grey). Lower is
// better for the cost per click and per conversion; spend is neutral.
export function deltaTone(id: AdsMetricId, delta: number | null): "good" | "bad" | "neutral" {
  const better = metricInfo(id).better;
  if (delta === null || delta === 0 || better === "neutral") return "neutral";
  return (delta > 0) === (better === "up") ? "good" : "bad";
}

// ---------- Trend ----------

// Rolls days up to the grain by summing the counts; ratios are derived per
// bucket afterwards. A partial first or last bucket covers only its days.
export function bucketAdsDays(days: AdsDay[], grain: TimeGrain): AdsDay[] {
  if (grain === "day") return days;
  const out = new Map<string, AdsDay>();
  for (const d of days) {
    const key = bucketStart(d.date, grain);
    let acc = out.get(key);
    if (!acc) {
      acc = { date: key, ...EMPTY_BASE };
      out.set(key, acc);
    }
    addInto(acc, d);
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// One metric per bucket for the trend chart. Null where it can't be computed
// (CTR on a day without impressions, ...), so the line shows a gap.
export function trendPoints(days: AdsDay[], grain: TimeGrain, metric: AdsMetricId): { date: string; value: number | null }[] {
  return bucketAdsDays(days, grain).map((d) => ({ date: d.date, value: deriveMetrics(d)[metric] }));
}

// ---------- Campaigns ----------

const CHANNELS: Record<string, string> = {
  SEARCH: "Search",
  DISPLAY: "Display",
  SHOPPING: "Shopping",
  VIDEO: "Video",
  PERFORMANCE_MAX: "Performance Max",
  DEMAND_GEN: "Demand Gen",
  DISCOVERY: "Discovery",
  MULTI_CHANNEL: "App",
  LOCAL: "Local",
  LOCAL_SERVICES: "Local Services",
  SMART: "Smart",
  HOTEL: "Hotel",
  TRAVEL: "Travel",
};

// Google's advertising_channel_type as a short label.
export function channelLabel(type: string | null): string {
  if (!type || type === "UNSPECIFIED" || type === "UNKNOWN") return "Other";
  return CHANNELS[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, " ");
}

// A badge for campaigns that aren't running ("Paused", "Removed"); none for enabled ones.
export function statusLabel(status: string | null): string | null {
  if (!status || ["ENABLED", "UNSPECIFIED", "UNKNOWN"].includes(status)) return null;
  return status.charAt(0) + status.slice(1).toLowerCase();
}

export type CampaignSortKey = "name" | "channel" | AdsMetricId;

// Campaigns sorted by a column. Metrics that can't be computed (cost per
// click without clicks, ...) go last in either direction. Ties go by name.
export function sortCampaigns(rows: AdsCampaign[], key: CampaignSortKey, dir: "asc" | "desc"): AdsCampaign[] {
  const sign = dir === "asc" ? 1 : -1;
  const byName = (a: AdsCampaign, b: AdsCampaign) => a.name.localeCompare(b.name) || a.campaignId.localeCompare(b.campaignId);
  if (key === "name") return [...rows].sort((a, b) => sign * byName(a, b));
  if (key === "channel") {
    return [...rows].sort((a, b) => sign * channelLabel(a.channelType).localeCompare(channelLabel(b.channelType)) || byName(a, b));
  }
  return rows
    .map((c) => ({ c, v: deriveMetrics(c)[key] }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? byName(a.c, b.c) : a.v === null ? 1 : -1;
      return sign * (a.v - b.v) || byName(a.c, b.c);
    })
    .map((r) => r.c);
}

// ---------- Display ----------

// Where a number is shown: a table cell or tooltip (exact, the same decimals
// down a column), a scorecard (big amounts without cents) or a chart axis (short).
export type FormatStyle = "table" | "card" | "axis";

// Money can also sit in a sentence: whole units from 100 up and for round
// amounts ("$2,140", "$40"), cents otherwise ("$3.10").
export type MoneyStyle = FormatStyle | "text";

// Money in the account's currency, with the currency's own decimals. Without
// a usable currency code it's a plain number. The one money format for every
// page and message.
export function formatMoney(v: number, currency: string | null, style: MoneyStyle = "table"): string {
  const abs = Math.abs(v);
  const compactAxis = style === "axis" && abs >= 1000;
  const whole =
    style === "axis"
      ? abs >= 10 || v === 0
      : style === "card"
        ? abs >= 10_000
        : style === "text"
          ? abs >= 100 || Number.isInteger(Math.round(v * 100) / 100)
          : false;
  const digits = compactAxis
    ? { notation: "compact" as const, minimumFractionDigits: 0, maximumFractionDigits: 1 }
    : whole
      ? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
      : {};
  if (currency) {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency, ...digits }).format(v);
    } catch {
      // An invalid code: fall through to a plain number.
    }
  }
  if (compactAxis) return compact(v);
  const fraction = whole ? 0 : 2;
  return v.toLocaleString("en-US", { minimumFractionDigits: fraction, maximumFractionDigits: fraction });
}

export function formatMetric(id: AdsMetricId, v: number | null, currency: string | null, style: FormatStyle = "table"): string {
  if (v === null || !Number.isFinite(v)) return "n/a";
  const abs = Math.abs(v);
  switch (metricInfo(id).format) {
    case "money":
      return formatMoney(v, currency, style);
    case "count":
      return style === "axis" ? compact(v) : Math.round(v).toLocaleString("en-US");
    case "decimal":
      // Google Ads conversions can be fractional (data-driven attribution).
      if (style === "axis") return abs >= 1000 ? compact(v) : String(Number(v.toFixed(1)));
      if (style === "card") return v.toLocaleString("en-US", { maximumFractionDigits: abs >= 1000 ? 0 : 2 });
      return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case "percent":
      return `${(v * 100).toFixed(style === "axis" ? 1 : 2)}%`;
    case "ratio":
      return `${v.toFixed(2)}x`;
  }
}

// CSV rows for the campaigns table: plain numbers, cost in currency units.
export function campaignCsvRows(
  rows: AdsCampaign[],
  accountName: (customerId: string) => string,
  currency: string | null
): Record<string, string>[] {
  const fixed = (v: number | null) => (v === null ? "" : v.toFixed(2));
  return rows.map((c) => {
    const m = deriveMetrics(c);
    return {
      Account: accountName(c.customerId),
      "Account ID": formatCustomerId(c.customerId),
      Campaign: c.name,
      "Campaign ID": c.campaignId,
      Type: channelLabel(c.channelType),
      Status: c.status ? c.status.charAt(0) + c.status.slice(1).toLowerCase() : "",
      Currency: currency ?? "",
      Cost: fixed(m.spend),
      Impressions: String(m.impressions),
      Clicks: String(m.clicks),
      CTR: m.ctr === null ? "" : `${(m.ctr * 100).toFixed(2)}%`,
      "Avg. CPC": fixed(m.cpc),
      Conversions: fixed(m.conversions),
      "Cost per conversion": fixed(m.costPerConversion),
      "Conversion value": fixed(m.conversionsValue),
      ROAS: fixed(m.roas),
    };
  });
}
