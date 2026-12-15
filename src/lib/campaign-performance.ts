// Pure helpers for Campaign Performance (/c/<slug>/campaign-performance): GA4
// results per campaign, merged by name whatever its case, the campaigns built
// in this app, Google Ads spend joined to them by campaign name, one
// campaign's breakdowns (UTM Content with the links built for it, source /
// medium, landing pages, days), sorting and the CSV. No IO, unit-tested.
import { KEY_EVENT_WORDS, type ResultWords } from "@/lib/main-result";
import { addDays } from "@/lib/dates";
import { rowContent, rowLink } from "@/lib/bulk-rows";
import { isSocialProject, SOCIAL_PROJECT_NAME } from "@/lib/social-posts";
import { bucketStart, type TimeGrain } from "@/lib/report";
import type { AdsBase, AdsCampaign, AdsDay } from "@/lib/google-ads-report";
import type { ContentPost, ResultsState } from "@/lib/content";
import type { BulkProjectsState, UtmOptions } from "@/lib/types";

// ---------- Metrics ----------

// What GA4 reports for a campaign (or one of its parts). Revenue is GA4's
// totalRevenue, in the property's currency.
export type CampaignMetrics = {
  sessions: number;
  engagedSessions: number;
  keyEvents: number;
  revenue: number;
};

export const EMPTY_METRICS: CampaignMetrics = { sessions: 0, engagedSessions: 0, keyEvents: 0, revenue: 0 };

function addInto(acc: CampaignMetrics, m: CampaignMetrics): void {
  acc.sessions += m.sessions;
  acc.engagedSessions += m.engagedSessions;
  acc.keyEvents += m.keyEvents;
  acc.revenue += m.revenue;
}

// part / whole, or null without a whole.
export const rate = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

// The campaign name as rows are matched: GA4, the Bulk Builder and Google Ads
// can each spell it in another case or with stray spaces.
export const campaignKey = (name: string): string => name.trim().toLowerCase();

// GA4's own values for sessions without a campaign: (direct), (organic),
// (referral), (not set) and the like. Never a campaign of the client's.
export function isPlaceholderCampaign(name: string): boolean {
  const v = name.trim();
  return v === "" || /^\(.*\)$/.test(v);
}

// ---------- GA4 campaigns ----------

// One row of GA4's sessionCampaignName report.
export type Ga4CampaignRow = CampaignMetrics & { name: string };

export type Ga4Campaign = CampaignMetrics & {
  key: string;
  // The spelling with the most sessions.
  name: string;
  // Every spelling GA4 has for it, most sessions first. GA4 keeps them apart,
  // so more than one usually means links were tagged inconsistently.
  spellings: string[];
};

// GA4's rows merged by campaignKey, most sessions first, with its placeholders
// ((direct), (organic), ...) summed apart.
export function mergeGa4Campaigns(rows: Ga4CampaignRow[]): { campaigns: Ga4Campaign[]; notCampaign: CampaignMetrics } {
  const notCampaign = { ...EMPTY_METRICS };
  const byKey = new Map<string, { metrics: CampaignMetrics; spellings: Map<string, number> }>();
  for (const r of rows) {
    const m: CampaignMetrics = { sessions: r.sessions, engagedSessions: r.engagedSessions, keyEvents: r.keyEvents, revenue: r.revenue };
    if (isPlaceholderCampaign(r.name)) {
      addInto(notCampaign, m);
      continue;
    }
    const key = campaignKey(r.name);
    let entry = byKey.get(key);
    if (!entry) {
      entry = { metrics: { ...EMPTY_METRICS }, spellings: new Map() };
      byKey.set(key, entry);
    }
    addInto(entry.metrics, m);
    entry.spellings.set(r.name, (entry.spellings.get(r.name) ?? 0) + r.sessions);
  }
  const campaigns = [...byKey].map(([key, { metrics, spellings }]): Ga4Campaign => {
    const ordered = [...spellings].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
    return { key, name: ordered[0], spellings: ordered, ...metrics };
  });
  campaigns.sort((a, b) => b.sessions - a.sessions || a.key.localeCompare(b.key));
  return { campaigns, notCampaign };
}

// The totals less a part (GA4's grand totals less its placeholders gives the
// campaigns' sessions even when the row list was cut off), never below zero.
export function minus(a: CampaignMetrics, b: CampaignMetrics): CampaignMetrics {
  return {
    sessions: Math.max(0, a.sessions - b.sessions),
    engagedSessions: Math.max(0, a.engagedSessions - b.engagedSessions),
    keyEvents: Math.max(0, a.keyEvents - b.keyEvents),
    revenue: Math.max(0, a.revenue - b.revenue),
  };
}

// ---------- Campaigns built here ----------

// The campaign names built in this app: the Bulk Builder's rows (every
// project, Social posts too), UTM Options and the posts marked as posted in
// Content. Keyed by campaignKey, with the first spelling seen.
export function builtCampaigns(bulk: BulkProjectsState | null, options: UtmOptions | null, posts: ContentPost[]): Map<string, string> {
  const out = new Map<string, string>();
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    const name = value.trim();
    if (name && !isPlaceholderCampaign(name) && !out.has(campaignKey(name))) out.set(campaignKey(name), name);
  };
  for (const p of bulk?.projects ?? []) for (const r of p.rows ?? []) add(r.campaign);
  for (const c of options?.campaigns ?? []) add(c);
  for (const p of posts) add(p.campaign);
  return out;
}

// ---------- Google Ads ----------

// The synced Google Ads campaigns that share a name, summed (one client can
// run the same name in several accounts).
export type AdsSpend = AdsBase & {
  key: string;
  // Google's current name of the one that spent most.
  name: string;
  // How many Google Ads campaigns share it.
  campaigns: number;
};

export function adsByName(campaigns: AdsCampaign[]): AdsSpend[] {
  const out = new Map<string, AdsSpend>();
  // The biggest single spend behind each name so far, which names it.
  const top = new Map<string, number>();
  for (const c of campaigns) {
    const key = campaignKey(c.name);
    if (!key) continue;
    let s = out.get(key);
    if (!s) {
      s = { key, name: c.name.trim(), campaigns: 0, costMicros: 0, impressions: 0, clicks: 0, conversions: 0, conversionsValue: 0 };
      out.set(key, s);
    }
    if (c.costMicros > (top.get(key) ?? -1)) {
      top.set(key, c.costMicros);
      s.name = c.name.trim();
    }
    s.campaigns += 1;
    s.costMicros += c.costMicros;
    s.impressions += c.impressions;
    s.clicks += c.clicks;
    s.conversions += c.conversions;
    s.conversionsValue += c.conversionsValue;
  }
  return [...out.values()].sort((a, b) => b.costMicros - a.costMicros || a.key.localeCompare(b.key));
}

// ---------- The table ----------

export type PerformanceRow = CampaignMetrics & {
  key: string;
  name: string;
  // GA4's spellings (none when GA4 has no sessions for it).
  spellings: string[];
  // In the Bulk Builder, UTM Options or a posted Content draft.
  built: boolean;
  // Google Ads campaigns with this name that ran in the dates.
  ads: AdsSpend | null;
};

// Every campaign GA4, this app or Google Ads knows for the dates, one row per
// name. It shows the spelling the team built, else GA4's, else Google's.
export function performanceRows(ga4: Ga4Campaign[], built: Map<string, string>, ads: AdsSpend[]): PerformanceRow[] {
  const rows = new Map<string, PerformanceRow>();
  for (const c of ga4) {
    rows.set(c.key, { ...c, spellings: c.spellings, built: built.has(c.key), ads: null, name: built.get(c.key) ?? c.name });
  }
  for (const [key, name] of built) {
    if (!rows.has(key)) rows.set(key, { key, name, spellings: [], built: true, ads: null, ...EMPTY_METRICS });
  }
  for (const a of ads) {
    const row = rows.get(a.key);
    if (row) row.ads = a;
    else rows.set(a.key, { key: a.key, name: a.name, spellings: [], built: false, ads: a, ...EMPTY_METRICS });
  }
  return sortRows([...rows.values()], "sessions", "desc", true);
}

export const spendOf = (r: { ads: AdsBase | null }): number | null => (r.ads ? r.ads.costMicros / 1_000_000 : null);

// Google Ads spend per GA4 key event. Only when the synced Google Ads data
// covers every day of the dates (`complete`): spend from part of them would
// read as a cheaper key event than it was.
export function costPerKeyEvent(r: { ads: AdsBase | null; keyEvents: number }, complete: boolean): number | null {
  if (!complete || !r.ads || r.ads.costMicros <= 0 || r.keyEvents <= 0) return null;
  return r.ads.costMicros / 1_000_000 / r.keyEvents;
}

export type CampaignView = "all" | "built" | "ads" | "other";

export const CAMPAIGN_VIEWS: { id: CampaignView; label: string; hint: string }[] = [
  { id: "all", label: "All", hint: "Every campaign with sessions, spend or a link built here." },
  { id: "built", label: "Built here", hint: "Campaigns in the Bulk Builder, UTM Options or posts marked as posted in Content." },
  { id: "ads", label: "Google Ads", hint: "Campaigns that spent in the client's Google Ads accounts in these dates." },
  {
    id: "other",
    label: "Not built here",
    hint: "Campaigns with sessions in GA4 that weren't built here and didn't spend in Google Ads: often a naming mismatch.",
  },
];

export function inView(r: PerformanceRow, view: CampaignView): boolean {
  if (view === "built") return r.built;
  if (view === "ads") return r.ads !== null;
  if (view === "other") return !r.built && r.ads === null;
  return true;
}

// Case-insensitive, on the name and GA4's spellings.
export function matchesSearch(r: PerformanceRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return r.key.includes(q) || r.name.toLowerCase().includes(q) || r.spellings.some((s) => s.toLowerCase().includes(q));
}

export type PerformanceSortKey =
  | "name"
  | "sessions"
  | "engagementRate"
  | "keyEvents"
  | "keyEventRate"
  | "revenue"
  | "spend"
  | "costPerKeyEvent";

// The first click on a column: names A to Z, cost per key event lowest first,
// everything else highest first.
export function defaultDir(key: PerformanceSortKey): "asc" | "desc" {
  return key === "name" || key === "costPerKeyEvent" ? "asc" : "desc";
}

function sortValue(r: PerformanceRow, key: Exclude<PerformanceSortKey, "name">, complete: boolean): number | null {
  switch (key) {
    case "sessions":
      return r.sessions;
    case "engagementRate":
      return rate(r.engagedSessions, r.sessions);
    case "keyEvents":
      return r.keyEvents;
    case "keyEventRate":
      return rate(r.keyEvents, r.sessions);
    case "revenue":
      return r.revenue;
    case "spend":
      return spendOf(r);
    case "costPerKeyEvent":
      return costPerKeyEvent(r, complete);
  }
}

// Sorted by a column. Values that can't be worked out (a rate without
// sessions, spend for a campaign that isn't in Google Ads) go last either way;
// ties go by sessions, then name.
export function sortRows(rows: PerformanceRow[], key: PerformanceSortKey, dir: "asc" | "desc", complete: boolean): PerformanceRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const byName = (a: PerformanceRow, b: PerformanceRow) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  if (key === "name") return [...rows].sort((a, b) => sign * byName(a, b));
  return rows
    .map((r) => ({ r, v: sortValue(r, key, complete) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) {
        if (a.v !== b.v) return a.v === null ? 1 : -1;
      } else if (a.v !== b.v) {
        return sign * (a.v - b.v);
      }
      return b.r.sessions - a.r.sessions || byName(a.r, b.r);
    })
    .map(({ r }) => r);
}

// ---------- Summary tiles ----------

export type PerformanceSummary = {
  built: number;
  builtWithSessions: number;
  // Google Ads spend in the dates (null without Google Ads data) and the
  // campaign names it went to.
  spend: number | null;
  adsCampaigns: number;
};

export function summarize(rows: PerformanceRow[], withAds: boolean): PerformanceSummary {
  let built = 0;
  let builtWithSessions = 0;
  let costMicros = 0;
  let adsCampaigns = 0;
  for (const r of rows) {
    if (r.built) {
      built += 1;
      if (r.sessions > 0) builtWithSessions += 1;
    }
    if (r.ads) {
      costMicros += r.ads.costMicros;
      adsCampaigns += 1;
    }
  }
  return { built, builtWithSessions, spend: withAds ? costMicros / 1_000_000 : null, adsCampaigns };
}

// ---------- One campaign ----------

export type SourceMediumRow = CampaignMetrics & { source: string; medium: string };
export type PageRow = CampaignMetrics & { page: string };
export type ContentRow = CampaignMetrics & { content: string };
export type DayRow = CampaignMetrics & { date: string };

// Every day of [start, end], zero where GA4 has none.
export function fillDays(rows: DayRow[], start: string, end: string): DayRow[] {
  const byDate = new Map<string, DayRow>();
  for (const r of rows) {
    const acc = byDate.get(r.date) ?? { date: r.date, ...EMPTY_METRICS };
    addInto(acc, r);
    byDate.set(r.date, acc);
  }
  const out: DayRow[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(byDate.get(d) ?? { date: d, ...EMPTY_METRICS });
  return out;
}

// A link built here for a campaign: a Bulk Builder row (Social posts rows
// too) or a post marked as posted in Content.
export type BuiltLink = {
  kind: "bulk" | "social" | "content";
  // The project's name, or the Content post's topic.
  where: string;
  link: string;
  // Its utm_content, "" without one.
  content: string;
  // Bulk Builder rows: the project, for Open in Bulk Builder.
  projectId?: string;
  // Content posts: the draft, for Open in Content.
  draftId?: string;
};

export function campaignLinks(key: string, bulk: BulkProjectsState | null, posts: ContentPost[]): BuiltLink[] {
  const out: BuiltLink[] = [];
  for (const p of bulk?.projects ?? []) {
    for (const r of p.rows ?? []) {
      if (typeof r.campaign !== "string" || campaignKey(r.campaign) !== key) continue;
      const link = rowLink(r);
      if (!link) continue;
      const social = isSocialProject(p);
      out.push({
        kind: social ? "social" : "bulk",
        where: social ? SOCIAL_PROJECT_NAME : p.name || "Untitled project",
        link,
        content: rowContent(r).trim(),
        projectId: p.id,
      });
    }
  }
  for (const p of posts) {
    if (campaignKey(p.campaign) !== key || !p.link) continue;
    out.push({ kind: "content", where: p.topic.trim() || "Content post", link: p.link, content: p.utmContent.trim(), draftId: p.id });
  }
  return out;
}

export type ContentPerformance = CampaignMetrics & {
  // campaignKey of the utm_content; "" for sessions and links without one.
  key: string;
  // As GA4 spells it (most sessions), else as built.
  content: string;
  links: BuiltLink[];
  inGa4: boolean;
};

// GA4's sessions by utm_content for one campaign, with the links built for it:
// a link that brought no sessions yet still gets a row. Links and sessions
// without a utm_content share the last row. Most sessions first.
export function contentPerformance(rows: ContentRow[], links: BuiltLink[]): ContentPerformance[] {
  const out = new Map<string, ContentPerformance>();
  // The most sessions any one GA4 spelling had so far, which names the row.
  const top = new Map<string, number>();
  const entry = (key: string, content: string) => {
    let e = out.get(key);
    if (!e) {
      e = { key, content, links: [], inGa4: false, ...EMPTY_METRICS };
      out.set(key, e);
    }
    return e;
  };
  for (const r of rows) {
    const none = isPlaceholderCampaign(r.content);
    const key = none ? "" : campaignKey(r.content);
    const e = entry(key, none ? "" : r.content.trim());
    addInto(e, r);
    e.inGa4 = true;
    if (!none && r.sessions > (top.get(key) ?? -1)) {
      top.set(key, r.sessions);
      e.content = r.content.trim();
    }
  }
  for (const l of links) entry(campaignKey(l.content), l.content).links.push(l);
  return [...out.values()].sort((a, b) => {
    if (!a.key !== !b.key) return a.key ? -1 : 1;
    return b.sessions - a.sessions || b.links.length - a.links.length || a.content.localeCompare(b.content);
  });
}

// ---------- The trend ----------

export type TrendMetric = "sessions" | "engagedSessions" | "keyEvents" | "spend";

export const TREND_METRICS: { id: TrendMetric; label: string }[] = [
  { id: "sessions", label: "Sessions" },
  { id: "engagedSessions", label: "Engaged sessions" },
  { id: "keyEvents", label: "Key events" },
  { id: "spend", label: "Google Ads spend" },
];

// One value per bucket of the grain: GA4's metrics from its days, spend from
// the synced Google Ads days (which start where that data does). A partial
// first or last bucket covers only its days.
export function trendPoints(days: DayRow[], adsDays: AdsDay[], metric: TrendMetric, grain: TimeGrain): { date: string; value: number }[] {
  const out = new Map<string, number>();
  if (metric === "spend") {
    for (const d of adsDays) {
      const k = bucketStart(d.date, grain);
      out.set(k, (out.get(k) ?? 0) + d.costMicros / 1_000_000);
    }
  } else {
    for (const d of days) {
      const k = bucketStart(d.date, grain);
      out.set(k, (out.get(k) ?? 0) + d[metric]);
    }
  }
  return [...out].map(([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- API responses ----------

export type AdsStatus =
  // No Google Ads account is linked to the client.
  | { state: "none" }
  // The Google Ads tables are missing (migration not run).
  | { state: "setup" }
  // Linked, but no account has finished its first sync.
  | { state: "waiting" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      // Every account in view uses it; accounts in other currencies are left out.
      currency: string | null;
      // The first day every account in view has synced data for, and the last
      // complete one (the day before the oldest last sync).
      dataStart: string | null;
      dataEnd: string | null;
      updatedAt: string | null;
      accounts: { customerId: string; name: string }[];
      // Linked accounts still waiting for their first sync, and those in another currency.
      waiting: number;
      otherCurrency: number;
    };

export type CampaignPerformanceResponse = {
  startDate: string;
  endDate: string;
  ga4: ResultsState;
  // The GA4 property's currency, for revenue.
  currency: string | null;
  // Every session in the dates (with the client's bot filter), and those
  // without a campaign. Null without GA4.
  all: CampaignMetrics | null;
  notCampaign: CampaignMetrics | null;
  campaigns: Ga4Campaign[];
  // GA4 had more campaigns than the report lists (the ones with fewest sessions are missing).
  truncated: boolean;
  ads: AdsStatus;
  adsCampaigns: AdsSpend[];
  // What the client's main result is called; keyEvents counts it (absent:
  // key events).
  words?: ResultWords;
};

export type CampaignDetailResponse = {
  startDate: string;
  endDate: string;
  ga4: ResultsState;
  contents: ContentRow[];
  sourceMedium: SourceMediumRow[];
  pages: PageRow[];
  // Every day of the dates.
  days: DayRow[];
  ads: AdsStatus;
  // The Google Ads campaigns with this name, biggest spend first, and their
  // days from where the synced data starts.
  adsCampaigns: AdsCampaign[];
  adsDays: AdsDay[];
  words?: ResultWords;
};

// The days of the dates the synced Google Ads data covers, when that isn't all
// of them: it starts after their first day (the first sync went 90 days back)
// or is complete only up to a day before their last (the nightly sync hasn't
// filled that day in yet, or stopped). `from` after `to`: none of them.
// Null when it covers every day, or there is no data.
export type AdsCoverage = { from: string; to: string; startsLate: boolean; endsEarly: boolean };

export function adsCoverage(ads: AdsStatus, startDate: string, endDate: string): AdsCoverage | null {
  if (ads.state !== "ok") return null;
  const startsLate = !!ads.dataStart && ads.dataStart > startDate;
  const endsEarly = !!ads.dataEnd && ads.dataEnd < endDate;
  if (!startsLate && !endsEarly) return null;
  return {
    from: startsLate && ads.dataStart ? ads.dataStart : startDate,
    to: endsEarly && ads.dataEnd ? ads.dataEnd : endDate,
    startsLate,
    endsEarly,
  };
}

// Whether the synced Google Ads data covers every day of the dates, so cost
// per key event can be worked out.
export function adsComplete(ads: AdsStatus, startDate: string, endDate: string): boolean {
  return ads.state === "ok" && adsCoverage(ads, startDate, endDate) === null;
}

// ---------- CSV ----------

const fixed = (v: number | null) => (v === null ? "" : v.toFixed(2));
const pct = (v: number | null) => (v === null ? "" : `${(v * 100).toFixed(2)}%`);
const withCurrency = (label: string, currency: string | null) => (currency ? `${label} (${currency})` : label);

// The table as CSV: plain numbers, money in currency units. GA4's columns are
// blank without GA4 (never a zero it didn't report), and the Google Ads
// columns are there only when the client has Google Ads data.
export function performanceCsv(
  rows: PerformanceRow[],
  o: { withGa4: boolean; revenueCurrency: string | null; adsCurrency: string | null; withAds: boolean; complete: boolean; words?: ResultWords }
): Record<string, string>[] {
  const w = o.words ?? KEY_EVENT_WORDS;
  const ga4 = (v: string) => (o.withGa4 ? v : "");
  return rows.map((r) => {
    const out: Record<string, string> = {
      Campaign: r.name,
      "Built here": r.built ? "Yes" : "",
      Sessions: ga4(String(r.sessions)),
      "Engaged sessions": ga4(String(r.engagedSessions)),
      "Engagement rate": ga4(pct(rate(r.engagedSessions, r.sessions))),
      [w.label]: ga4(String(r.keyEvents)),
      [w.rate]: ga4(pct(rate(r.keyEvents, r.sessions))),
      [withCurrency("Revenue", o.revenueCurrency)]: ga4(r.revenue.toFixed(2)),
    };
    if (o.withAds) {
      out["Google Ads"] = r.ads ? "Yes" : "";
      out[withCurrency("Spend", o.adsCurrency)] = fixed(spendOf(r));
      out[`Cost per ${w.one}`] = ga4(fixed(costPerKeyEvent(r, o.complete)));
      out["Ads clicks"] = r.ads ? String(r.ads.clicks) : "";
      out["Ads impressions"] = r.ads ? String(r.ads.impressions) : "";
      out["Ads conversions"] = r.ads ? r.ads.conversions.toFixed(2) : "";
    }
    out["Spellings in GA4"] = r.spellings.length > 1 ? r.spellings.join(" | ") : "";
    return out;
  });
}
