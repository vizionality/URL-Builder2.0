// Pure helpers for the Meta Ads tab: sums of the synced daily campaign rows,
// derived metrics, trend buckets, campaign sorting, formats and CSV rows. No IO,
// unit-tested. Money is in the ad account's currency (Meta reports spend in
// currency units, not micros).
import { addDays, todayIn } from "@/lib/dates";
import { formatMoney } from "@/lib/google-ads-report";
import { bucketStart, compact, pctDelta, type TimeGrain } from "@/lib/report";

export type MetaBase = {
  spend: number;
  impressions: number;
  clicks: number;
  linkClicks: number;
  leads: number;
  purchases: number;
  purchaseValue: number;
};

export const EMPTY_META: MetaBase = { spend: 0, impressions: 0, clicks: 0, linkClicks: 0, leads: 0, purchases: 0, purchaseValue: 0 };

// A meta_ads_campaign_daily row as the report reads it (numbers may arrive as strings).
export type MetaStoredRow = {
  ad_account_id: string;
  date: string;
  campaign_id: string;
  campaign_name: string | null;
  objective: string | null;
  spend: number | string | null;
  impressions: number | string | null;
  clicks: number | string | null;
  link_clicks: number | string | null;
  leads: number | string | null;
  purchases: number | string | null;
  purchase_value: number | string | null;
};

export type MetaDay = MetaBase & { date: string };
export type MetaCampaign = MetaBase & { adAccountId: string; campaignId: string; name: string; objective: string | null };
export type MetaReport = { totals: MetaBase; previous: MetaBase | null; daily: MetaDay[]; campaigns: MetaCampaign[] };

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function addInto(acc: MetaBase, b: MetaBase): void {
  acc.spend += b.spend;
  acc.impressions += b.impressions;
  acc.clicks += b.clicks;
  acc.linkClicks += b.linkClicks;
  acc.leads += b.leads;
  acc.purchases += b.purchases;
  acc.purchaseValue += b.purchaseValue;
}

// Sums rows into [start, end] and its previous period. Rows before dataStart
// (the first day every account in view has data for) are left out, and the
// previous period is only compared when the data reaches its first day.
export function buildMetaReport(
  rows: MetaStoredRow[],
  o: { start: string; end: string; prevStart: string; prevEnd: string; dataStart?: string | null }
): MetaReport {
  const dataStart = o.dataStart ?? "";
  const totals = { ...EMPTY_META };
  const previous = { ...EMPTY_META };
  const days = new Map<string, MetaDay>();
  for (let d = dataStart > o.start ? dataStart : o.start; d <= o.end; d = addDays(d, 1)) days.set(d, { date: d, ...EMPTY_META });
  const campaigns = new Map<string, MetaCampaign>();
  const lastDates = new Map<string, string>();
  for (const r of rows) {
    const date = String(r.date).slice(0, 10);
    if (date < dataStart) continue;
    const b: MetaBase = {
      spend: num(r.spend),
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      linkClicks: num(r.link_clicks),
      leads: num(r.leads),
      purchases: num(r.purchases),
      purchaseValue: num(r.purchase_value),
    };
    if (date >= o.prevStart && date <= o.prevEnd) addInto(previous, b);
    if (date < o.start || date > o.end) continue;
    addInto(totals, b);
    const day = days.get(date);
    if (day) addInto(day, b);
    // The latest day's name and objective are the current ones.
    const key = `${r.ad_account_id}:${r.campaign_id}`;
    const latest = { name: r.campaign_name || `Campaign ${r.campaign_id}`, objective: r.objective };
    const seen = lastDates.get(key);
    let c = campaigns.get(key);
    if (!c) {
      c = { adAccountId: r.ad_account_id, campaignId: r.campaign_id, ...latest, ...EMPTY_META };
      campaigns.set(key, c);
    } else if (seen && date > seen) {
      Object.assign(c, latest);
    }
    if (!seen || date > seen) lastDates.set(key, date);
    addInto(c, b);
  }
  return {
    totals,
    previous: !dataStart || dataStart <= o.prevStart ? previous : null,
    daily: [...days.values()],
    campaigns: sortMetaCampaigns([...campaigns.values()], "spend", "desc"),
  };
}

// The last complete day an account has: the day before its last sync, in its time zone.
export function metaDataEnd(timeZone: string | null, syncedAt: string | null): string | null {
  if (!syncedAt) return null;
  const at = new Date(syncedAt);
  return Number.isNaN(at.getTime()) ? null : addDays(todayIn(timeZone, at), -1);
}

// ---------- Metrics ----------

export type MetaMetrics = {
  spend: number;
  impressions: number;
  linkClicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  leads: number;
  costPerLead: number | null;
  purchases: number;
  costPerPurchase: number | null;
  purchaseValue: number;
  roas: number | null;
};
export type MetaMetricId = keyof MetaMetrics;

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

// Ratios come from sums. CTR and CPC use link clicks (clicks to the site), as
// Ads Manager's "Link CTR" and "CPC (cost per link click)" do.
export function deriveMeta(b: MetaBase): MetaMetrics {
  return {
    spend: b.spend,
    impressions: b.impressions,
    linkClicks: b.linkClicks,
    ctr: ratio(b.linkClicks, b.impressions),
    cpc: ratio(b.spend, b.linkClicks),
    cpm: b.impressions > 0 ? (b.spend / b.impressions) * 1000 : null,
    leads: b.leads,
    costPerLead: ratio(b.spend, b.leads),
    purchases: b.purchases,
    costPerPurchase: ratio(b.spend, b.purchases),
    purchaseValue: b.purchaseValue,
    roas: ratio(b.purchaseValue, b.spend),
  };
}

type Format = "money" | "count" | "decimal" | "percent" | "ratio";
export const META_METRICS: { id: MetaMetricId; label: string; format: Format; better: "up" | "down" | "neutral"; sales?: boolean }[] = [
  { id: "spend", label: "Spend", format: "money", better: "neutral" },
  { id: "impressions", label: "Impressions", format: "count", better: "up" },
  { id: "linkClicks", label: "Link clicks", format: "count", better: "up" },
  { id: "ctr", label: "Link CTR", format: "percent", better: "up" },
  { id: "cpc", label: "Cost per link click", format: "money", better: "down" },
  { id: "cpm", label: "CPM", format: "money", better: "down" },
  { id: "leads", label: "Leads", format: "decimal", better: "up" },
  { id: "costPerLead", label: "Cost per lead", format: "money", better: "down" },
  { id: "purchases", label: "Purchases", format: "decimal", better: "up", sales: true },
  { id: "costPerPurchase", label: "Cost per purchase", format: "money", better: "down", sales: true },
  { id: "purchaseValue", label: "Purchase value", format: "money", better: "up", sales: true },
  { id: "roas", label: "ROAS", format: "ratio", better: "up", sales: true },
];

export function metaMetricInfo(id: MetaMetricId) {
  return META_METRICS.find((m) => m.id === id) ?? META_METRICS[0];
}

// The scorecards: lead cards always, sales cards when the range or the one
// before has purchases.
export function metaScorecards(totals: MetaBase, previous: MetaBase | null): MetaMetricId[] {
  const sales = totals.purchases > 0 || (previous?.purchases ?? 0) > 0;
  return sales
    ? ["spend", "impressions", "linkClicks", "ctr", "cpc", "leads", "purchases", "roas"]
    : ["spend", "impressions", "linkClicks", "ctr", "cpc", "cpm", "leads", "costPerLead"];
}

export function metaDeltas(cur: MetaBase, prev: MetaBase | null): Record<MetaMetricId, number | null> {
  const a = deriveMeta(cur);
  const b = prev ? deriveMeta(prev) : null;
  const out = {} as Record<MetaMetricId, number | null>;
  for (const { id } of META_METRICS) {
    const x = a[id];
    const y = b ? b[id] : null;
    out[id] = x === null || y === null ? null : pctDelta(x, y);
  }
  return out;
}

export function metaDeltaTone(id: MetaMetricId, delta: number | null): "good" | "bad" | "neutral" {
  const better = metaMetricInfo(id).better;
  if (delta === null || delta === 0 || better === "neutral") return "neutral";
  return (delta > 0) === (better === "up") ? "good" : "bad";
}

export function metaTrend(days: MetaDay[], grain: TimeGrain, metric: MetaMetricId): { date: string; value: number | null }[] {
  let buckets: MetaDay[] = days;
  if (grain !== "day") {
    const out = new Map<string, MetaDay>();
    for (const d of days) {
      const key = bucketStart(d.date, grain);
      let acc = out.get(key);
      if (!acc) {
        acc = { date: key, ...EMPTY_META };
        out.set(key, acc);
      }
      addInto(acc, d);
    }
    buckets = [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  return buckets.map((d) => ({ date: d.date, value: deriveMeta(d)[metric] }));
}

// ---------- Campaigns ----------

const OBJECTIVES: Record<string, string> = {
  OUTCOME_LEADS: "Leads",
  OUTCOME_SALES: "Sales",
  OUTCOME_TRAFFIC: "Traffic",
  OUTCOME_ENGAGEMENT: "Engagement",
  OUTCOME_AWARENESS: "Awareness",
  OUTCOME_APP_PROMOTION: "App promotion",
  LEAD_GENERATION: "Leads",
  CONVERSIONS: "Sales",
  LINK_CLICKS: "Traffic",
  POST_ENGAGEMENT: "Engagement",
  REACH: "Awareness",
  BRAND_AWARENESS: "Awareness",
  VIDEO_VIEWS: "Engagement",
  MESSAGES: "Engagement",
  APP_INSTALLS: "App promotion",
};

export function objectiveLabel(o: string | null): string {
  if (!o) return "Other";
  if (OBJECTIVES[o]) return OBJECTIVES[o];
  const words = o.replace(/^OUTCOME_/, "").toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type MetaSortKey = "name" | "objective" | MetaMetricId;

// Metrics that can't be computed go last either way; ties by name.
export function sortMetaCampaigns(rows: MetaCampaign[], key: MetaSortKey, dir: "asc" | "desc"): MetaCampaign[] {
  const sign = dir === "asc" ? 1 : -1;
  const byName = (a: MetaCampaign, b: MetaCampaign) => a.name.localeCompare(b.name) || a.campaignId.localeCompare(b.campaignId);
  if (key === "name") return [...rows].sort((a, b) => sign * byName(a, b));
  if (key === "objective") return [...rows].sort((a, b) => sign * objectiveLabel(a.objective).localeCompare(objectiveLabel(b.objective)) || byName(a, b));
  return rows
    .map((c) => ({ c, v: deriveMeta(c)[key] }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? byName(a.c, b.c) : a.v === null ? 1 : -1;
      return sign * (a.v - b.v) || byName(a.c, b.c);
    })
    .map((r) => r.c);
}

// ---------- Display ----------

export function formatMeta(id: MetaMetricId, v: number | null, currency: string | null, style: "table" | "card" | "axis" = "table"): string {
  if (v === null || !Number.isFinite(v)) return "n/a";
  switch (metaMetricInfo(id).format) {
    case "money":
      return formatMoney(v, currency, style);
    case "count":
      return style === "axis" ? compact(v) : Math.round(v).toLocaleString("en-US");
    case "decimal":
      if (style === "axis") return Math.abs(v) >= 1000 ? compact(v) : String(Number(v.toFixed(1)));
      return v.toLocaleString("en-US", { maximumFractionDigits: Number.isInteger(v) ? 0 : 2 });
    case "percent":
      return `${(v * 100).toFixed(style === "axis" ? 1 : 2)}%`;
    case "ratio":
      return `${v.toFixed(2)}x`;
  }
}

export function metaCsvRows(rows: MetaCampaign[], accountName: (id: string) => string, currency: string | null): Record<string, string>[] {
  const fixed = (v: number | null) => (v === null ? "" : v.toFixed(2));
  return rows.map((c) => {
    const m = deriveMeta(c);
    return {
      "Ad account": accountName(c.adAccountId),
      "Ad account ID": c.adAccountId,
      Campaign: c.name,
      "Campaign ID": c.campaignId,
      Objective: objectiveLabel(c.objective),
      Currency: currency ?? "",
      Spend: fixed(m.spend),
      Impressions: String(m.impressions),
      "Link clicks": String(m.linkClicks),
      "Link CTR": m.ctr === null ? "" : `${(m.ctr * 100).toFixed(2)}%`,
      "Cost per link click": fixed(m.cpc),
      CPM: fixed(m.cpm),
      Leads: fixed(m.leads),
      "Cost per lead": fixed(m.costPerLead),
      Purchases: fixed(m.purchases),
      "Purchase value": fixed(m.purchaseValue),
      ROAS: fixed(m.roas),
    };
  });
}
