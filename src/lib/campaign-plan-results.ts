// A campaign plan against what ran: each campaign's GA4 sessions and key
// events (by its name as the campaign GA4 reports, which tagged links and
// Google Ads auto-tagging both set), and for Google Ads campaigns the synced
// spend, clicks and conversions of the Google Ads campaigns with its name,
// against the budget planned to date. Meta, LinkedIn and Microsoft Ads get
// GA4 only, as the app doesn't sync their spend. Pure; the results route and
// the Results tab share it. Computed on read, never stored.
import { addDays, daysBetween } from "@/lib/dates";
import { campaignBudget, campaignDates, monthsCovered, type Plan, type PlanCampaign } from "@/lib/campaign-plans";
import { EMPTY_METRICS, campaignKey, rate, type AdsStatus, type CampaignMetrics } from "@/lib/campaign-performance";
import { EMPTY_BASE, type AdsBase, type AdsStoredRow } from "@/lib/google-ads-report";
import type { Platform } from "@/lib/campaign-plan-specs";
import type { ResultsState } from "@/lib/content";

// The longest stretch read at once, as on Campaign Performance.
export const MAX_RESULT_DAYS = 1096;

export type ResultsWindow =
  // Some campaign has no start date (its own or the plan's).
  | { state: "no_dates" }
  // Nothing has started by the last complete day.
  | { state: "not_started"; start: string }
  | { state: "too_long"; start: string; end: string }
  | { state: "ok"; start: string; end: string };

// The days to read: from the first campaign's start to the last one's end,
// up to `through` (the client's last complete day).
export function resultsWindow(plan: Plan, through: string): ResultsWindow {
  const runs = plan.campaigns.length ? plan.campaigns.map((c) => campaignDates(c, plan)) : [{ start: plan.startDate, end: plan.endDate }];
  if (runs.some((r) => !r.start)) return { state: "no_dates" };
  const start = runs.map((r) => r.start as string).sort()[0];
  if (start > through) return { state: "not_started", start };
  const ends = runs.map((r) => (r.end && r.end < through ? r.end : through)).sort();
  const end = ends[ends.length - 1];
  if (daysBetween(start, end) >= MAX_RESULT_DAYS) return { state: "too_long", start, end };
  return { state: "ok", start, end };
}

// What a campaign was planned to spend by the end of `through`: its budget a
// day for each day so far, a month's for the share of each month so far, or
// one for its dates spread evenly over them. Null: no budget, no start date,
// or one for its dates without an end date. 0 before it starts.
export function plannedThrough(c: PlanCampaign, plan: Pick<Plan, "startDate" | "endDate">, through: string): number | null {
  if (c.budget === null) return null;
  const { start, end } = campaignDates(c, plan);
  if (!start) return null;
  if (through < start) return 0;
  if (end && end < start) return null;
  const last = end && end < through ? end : through;
  const days = daysBetween(start, last) + 1;
  if (c.budgetPeriod === "daily") return c.budget * days;
  if (c.budgetPeriod === "monthly") return c.budget * monthsCovered(start, last);
  return end ? (c.budget * days) / (daysBetween(start, end) + 1) : null;
}

// ---------- Rows read from GA4 and the synced Google Ads data ----------

// GA4's [date, sessionCampaignName] rows.
export type Ga4DayRow = CampaignMetrics & { date: string; name: string };

type DayMap = Map<string, Map<string, CampaignMetrics>>;

// GA4's days per campaign name (ignoring case and spaces at the ends).
export function ga4Days(rows: Ga4DayRow[]): DayMap {
  const out: DayMap = new Map();
  for (const r of rows) {
    const key = campaignKey(r.name);
    if (!key) continue;
    const days = out.get(key) ?? new Map<string, CampaignMetrics>();
    out.set(key, days);
    const d = days.get(r.date) ?? { ...EMPTY_METRICS };
    d.sessions += r.sessions;
    d.engagedSessions += r.engagedSessions;
    d.keyEvents += r.keyEvents;
    d.revenue += r.revenue;
    days.set(r.date, d);
  }
  return out;
}

export type AdsDays = Map<string, { campaigns: Set<string>; days: Map<string, AdsBase> }>;

const toNum = (v: number | string | null) => Number(v ?? 0) || 0;

// The synced Google Ads days per campaign name. Each Google Ads campaign goes
// by its name on its latest day, as the Google Ads tab shows it; campaigns
// sharing a name (in several accounts) add up.
export function adsDays(rows: AdsStoredRow[]): AdsDays {
  const latest = new Map<string, { date: string; name: string }>();
  for (const r of rows) {
    const id = `${r.customer_id}:${r.campaign_id}`;
    const seen = latest.get(id);
    if (r.campaign_name && (!seen || r.date >= seen.date)) latest.set(id, { date: r.date, name: r.campaign_name });
  }
  const out: AdsDays = new Map();
  for (const r of rows) {
    const id = `${r.customer_id}:${r.campaign_id}`;
    const key = campaignKey(latest.get(id)?.name ?? "");
    if (!key) continue;
    const entry = out.get(key) ?? { campaigns: new Set<string>(), days: new Map<string, AdsBase>() };
    out.set(key, entry);
    entry.campaigns.add(id);
    const d = entry.days.get(r.date) ?? { ...EMPTY_BASE };
    d.costMicros += toNum(r.cost_micros);
    d.impressions += toNum(r.impressions);
    d.clicks += toNum(r.clicks);
    d.conversions += toNum(r.conversions);
    d.conversionsValue += toNum(r.conversions_value);
    entry.days.set(r.date, d);
  }
  return out;
}

// ---------- The results ----------

export type CampaignRun = "not_started" | "running" | "ended";

// Why a campaign's spend isn't compared with its plan.
export type SpendNote =
  // Only Google Ads spend is synced.
  | "not_google"
  // No synced Google Ads campaign has its name in the dates.
  | "no_match"
  // The client's Google Ads data isn't there (not linked, still syncing, failed).
  | "unavailable"
  // The Google Ads accounts report in another currency than the plan's.
  | "currency";

export type PlanResultRow = {
  campaignId: string;
  name: string;
  platform: Platform;
  existing: boolean;
  start: string | null;
  end: string | null;
  run: CampaignRun;
  // The budget for its dates, and what it should have spent by `through`.
  planned: number | null;
  plannedToDate: number | null;
  // GA4 in its dates so far; null without GA4.
  ga4: CampaignMetrics | null;
  // Google Ads in its dates so far: null with a note when there's nothing to
  // show. Spend is in `adsCurrency`.
  ads: (AdsBase & { campaigns: number }) | null;
  spend: number | null;
  costPerConversion: number | null;
  // Spend against the plan to date (1 = on plan); only in the plan's currency.
  pace: number | null;
  spendNote: SpendNote | null;
};

export type PlanResultTotals = {
  ga4: CampaignMetrics | null;
  // Google Ads campaigns of the plan with synced spend in the plan's currency,
  // and their planned budgets to date and for their dates.
  spend: number | null;
  plannedToDate: number | null;
  planned: number | null;
  conversions: number | null;
  costPerConversion: number | null;
  pace: number | null;
  // Every campaign's budget to date, whatever its platform.
  plannedToDateAll: number | null;
};

export type PlanResultsResponse = {
  window: ResultsWindow;
  // The client's last complete day.
  through: string;
  ga4: ResultsState;
  // Null: not read (nothing in the plan's dates has run yet).
  ads: AdsStatus | null;
  rows: PlanResultRow[];
  totals: PlanResultTotals;
  // The currency the plan's budgets are in.
  currency: string;
};

function sumGa4(days: Map<string, CampaignMetrics> | undefined, from: string, to: string): CampaignMetrics {
  const out = { ...EMPTY_METRICS };
  for (const [date, m] of days ?? []) {
    if (date < from || date > to) continue;
    out.sessions += m.sessions;
    out.engagedSessions += m.engagedSessions;
    out.keyEvents += m.keyEvents;
    out.revenue += m.revenue;
  }
  return out;
}

function sumAds(days: Map<string, AdsBase>, from: string, to: string): AdsBase {
  const out = { ...EMPTY_BASE };
  for (const [date, m] of days) {
    if (date < from || date > to) continue;
    out.costMicros += m.costMicros;
    out.impressions += m.impressions;
    out.clicks += m.clicks;
    out.conversions += m.conversions;
    out.conversionsValue += m.conversionsValue;
  }
  return out;
}

const addNullable = (a: number | null, b: number | null) => (b === null ? a : (a ?? 0) + b);

export type ResultsInput = {
  plan: Plan;
  through: string;
  // Null without GA4.
  ga4: DayMap | null;
  // Null when the Google Ads data isn't there.
  ads: AdsDays | null;
  // The currency of the Google Ads accounts read.
  adsCurrency: string | null;
};

// Each campaign of the plan in its own dates so far, and the totals.
export function planResults(o: ResultsInput): { rows: PlanResultRow[]; totals: PlanResultTotals } {
  const { plan, through } = o;
  const sameCurrency = !!o.adsCurrency && o.adsCurrency.toUpperCase() === plan.currency.toUpperCase();
  const totals: PlanResultTotals = {
    ga4: o.ga4 ? { ...EMPTY_METRICS } : null,
    spend: null,
    plannedToDate: null,
    planned: null,
    conversions: null,
    costPerConversion: null,
    pace: null,
    plannedToDateAll: null,
  };
  const rows = plan.campaigns.map((c): PlanResultRow => {
    const { start, end } = campaignDates(c, plan);
    const run: CampaignRun = !start || start > through ? "not_started" : end && end < through ? "ended" : "running";
    const from = start ?? through;
    const to = end && end < through ? end : through;
    const live = run !== "not_started";
    const key = campaignKey(c.name);
    const planned = campaignBudget(c, plan).flight;
    const plannedToDate = plannedThrough(c, plan, through);
    totals.plannedToDateAll = addNullable(totals.plannedToDateAll, plannedToDate);

    const ga4 = o.ga4 ? (live && key ? sumGa4(o.ga4.get(key), from, to) : { ...EMPTY_METRICS }) : null;
    if (ga4 && totals.ga4) {
      totals.ga4.sessions += ga4.sessions;
      totals.ga4.engagedSessions += ga4.engagedSessions;
      totals.ga4.keyEvents += ga4.keyEvents;
      totals.ga4.revenue += ga4.revenue;
    }

    let ads: PlanResultRow["ads"] = null;
    let spendNote: SpendNote | null = null;
    if (c.platform !== "google") spendNote = "not_google";
    else if (!o.ads) spendNote = "unavailable";
    else {
      const entry = key ? o.ads.get(key) : undefined;
      if (!entry) spendNote = "no_match";
      else ads = { ...(live ? sumAds(entry.days, from, to) : { ...EMPTY_BASE }), campaigns: entry.campaigns.size };
      if (ads && !sameCurrency) spendNote = "currency";
    }
    const spend = ads ? ads.costMicros / 1_000_000 : null;
    const costPerConversion = ads && ads.conversions > 0 && spend !== null ? spend / ads.conversions : null;
    const pace = spend !== null && sameCurrency && plannedToDate ? spend / plannedToDate : null;
    if (ads && sameCurrency && spend !== null) {
      totals.spend = (totals.spend ?? 0) + spend;
      totals.conversions = (totals.conversions ?? 0) + ads.conversions;
      totals.plannedToDate = addNullable(totals.plannedToDate, plannedToDate);
      totals.planned = addNullable(totals.planned, planned);
    }
    return {
      campaignId: c.id,
      name: c.name,
      platform: c.platform,
      existing: c.existing,
      start,
      end,
      run,
      planned,
      plannedToDate,
      ga4,
      ads,
      spend,
      costPerConversion,
      pace,
      spendNote,
    };
  });
  if (totals.spend !== null) {
    totals.costPerConversion = totals.conversions ? totals.spend / totals.conversions : null;
    totals.pace = totals.plannedToDate ? totals.spend / totals.plannedToDate : null;
  }
  return { rows, totals };
}

// ---------- Reading the results ----------

export type PaceLevel = "on_plan" | "under" | "over";

// Within 10% of the plan to date either way is on plan, as for monthly goals.
export function paceLevel(pace: number | null): PaceLevel | null {
  if (pace === null) return null;
  if (pace > 1.1) return "over";
  if (pace < 0.9) return "under";
  return "on_plan";
}

export const engagementRate = (m: CampaignMetrics): number | null => rate(m.engagedSessions, m.sessions);

// The last complete day: the day before `today` in the client's time zone.
export const lastCompleteDay = (today: string): string => addDays(today, -1);

// The campaign names GA4 is asked about (each once, as typed).
export function ga4Names(plan: Plan): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of plan.campaigns) {
    const name = c.name.trim();
    const key = campaignKey(name);
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

// The Results tab's CSV: a row per campaign.
export function resultsCsv(r: PlanResultsResponse): Record<string, string>[] {
  const fixed = (v: number | null) => (v === null ? "" : v.toFixed(2));
  const whole = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(Math.round(v * 100) / 100));
  const adsCurrency = r.ads?.state === "ok" ? r.ads.currency : null;
  return r.rows.map((row) => ({
    Campaign: row.name,
    Platform: row.platform,
    Start: row.start ?? "",
    End: row.end ?? "",
    [`Planned for its dates (${r.currency})`]: fixed(row.planned),
    [`Planned to date (${r.currency})`]: fixed(row.plannedToDate),
    [`Google Ads spend${adsCurrency ? ` (${adsCurrency})` : ""}`]: fixed(row.spend),
    "Spend vs plan to date": row.pace === null ? "" : `${(row.pace * 100).toFixed(0)}%`,
    "Google Ads clicks": whole(row.ads?.clicks),
    "Google Ads conversions": whole(row.ads?.conversions),
    [`Cost per conversion${adsCurrency ? ` (${adsCurrency})` : ""}`]: fixed(row.costPerConversion),
    "GA4 sessions": whole(row.ga4?.sessions),
    "GA4 engaged sessions": whole(row.ga4?.engagedSessions),
    "GA4 key events": whole(row.ga4?.keyEvents),
  }));
}
