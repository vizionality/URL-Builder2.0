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

// What a campaign was planned to spend from `from` (null: its start) to `to`,
// both counted: its plan to date at `to` less its plan to the day before.
export function plannedBetween(c: PlanCampaign, plan: Pick<Plan, "startDate" | "endDate">, from: string | null, to: string): number | null {
  const upTo = plannedThrough(c, plan, to);
  if (upTo === null || from === null) return upTo;
  if (to < from) return 0;
  return upTo - (plannedThrough(c, plan, addDays(from, -1)) ?? 0);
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
  // Google Ads in its dates so far, up to the last complete synced day: null
  // with a note when there's nothing to show. Spend is in `adsCurrency`.
  ads: (AdsBase & { campaigns: number }) | null;
  spend: number | null;
  costPerConversion: number | null;
  // Spend against the plan for the same days (1 = on plan): from the first
  // day of synced data to the last complete one. Only in the plan's currency,
  // and not when another Google Ads campaign of the plan has its name (their
  // spend can't be told apart).
  pace: number | null;
  spendNote: SpendNote | null;
  // Another campaign of the plan has its name (ignoring case and spaces at the
  // ends): GA4 sessions and Google Ads spend go by name, so both show them
  // all, and the totals count them once.
  sharedName: boolean;
};

export type PlanResultTotals = {
  // Each name once.
  ga4: CampaignMetrics | null;
  // The plan's Google Ads campaigns with synced spend in the plan's currency,
  // each name once, up to the last complete synced day.
  spend: number | null;
  conversions: number | null;
  costPerConversion: number | null;
  // The part of `spend` the pace compares (the names whose campaigns all have
  // a budget to date), their budgets for the same days, and the pace.
  paceSpend: number | null;
  plannedToDate: number | null;
  pace: number | null;
  // Those Google Ads campaigns' budgets for their dates.
  planned: number | null;
  // Every campaign's budget to date, whatever its platform.
  plannedToDateAll: number | null;
};

export type PlanResultsResponse = {
  window: ResultsWindow;
  // The client's last complete day.
  through: string;
  ga4: ResultsState;
  // GA4 had more rows than the app reads in one report, so some are left out.
  ga4Cut: boolean;
  // Null: not read (nothing in the plan's dates has run yet).
  ads: AdsStatus | null;
  rows: PlanResultRow[];
  totals: PlanResultTotals;
  // The currency the plan's budgets are in.
  currency: string;
};

// Days from the first to the last, both counted.
type Span = readonly [string, string];

const inSpans = (date: string, spans: readonly Span[]) => spans.some(([from, to]) => date >= from && date <= to);

// Each day once, however many spans it's in.
function sumGa4(days: Map<string, CampaignMetrics> | undefined, spans: readonly Span[]): CampaignMetrics {
  const out = { ...EMPTY_METRICS };
  for (const [date, m] of days ?? []) {
    if (!inSpans(date, spans)) continue;
    out.sessions += m.sessions;
    out.engagedSessions += m.engagedSessions;
    out.keyEvents += m.keyEvents;
    out.revenue += m.revenue;
  }
  return out;
}

function sumAds(days: Map<string, AdsBase> | undefined, spans: readonly Span[]): AdsBase {
  const out = { ...EMPTY_BASE };
  for (const [date, m] of days ?? []) {
    if (!inSpans(date, spans)) continue;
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
  // The first day of synced Google Ads data and the last complete one (the
  // day before the oldest last sync); null: no limit.
  adsStart: string | null;
  adsEnd: string | null;
};

// A name's Google Ads campaigns in the plan, for the totals: the days they
// ran with synced data, and their budgets for those days (unbudgeted: one has
// no budget to date, so the name's spend has nothing to compare with).
type AdsName = { spans: Span[]; planned: number; unbudgeted: boolean };

// Each campaign of the plan in its own dates so far, and the totals, which
// count each name once: campaigns that share a name share its GA4 sessions
// and Google Ads spend. Spend runs to the last complete synced day and is
// compared with the plan for the days it covers.
export function planResults(o: ResultsInput): { rows: PlanResultRow[]; totals: PlanResultTotals } {
  const { plan, through } = o;
  const sameCurrency = !!o.adsCurrency && o.adsCurrency.toUpperCase() === plan.currency.toUpperCase();
  const adsEnd = o.adsEnd && o.adsEnd < through ? o.adsEnd : through;
  const keys = plan.campaigns.map((c) => campaignKey(c.name));
  const named = new Map<string, { all: number; google: number }>();
  plan.campaigns.forEach((c, i) => {
    if (!keys[i]) return;
    const n = named.get(keys[i]) ?? { all: 0, google: 0 };
    n.all += 1;
    if (c.platform === "google") n.google += 1;
    named.set(keys[i], n);
  });

  const ga4Spans = new Map<string, Span[]>();
  const adsNames = new Map<string, AdsName>();
  let plannedToDateAll: number | null = null;
  let adsPlanned: number | null = null;

  const rows = plan.campaigns.map((c, i): PlanResultRow => {
    const { start, end } = campaignDates(c, plan);
    const run: CampaignRun = !start || start > through ? "not_started" : end && end < through ? "ended" : "running";
    const from = start ?? through;
    const to = end && end < through ? end : through;
    const live = run !== "not_started";
    const key = keys[i];
    const sharedName = !!key && (named.get(key)?.all ?? 0) > 1;
    const planned = campaignBudget(c, plan).flight;
    const plannedToDate = plannedThrough(c, plan, through);
    plannedToDateAll = addNullable(plannedToDateAll, plannedToDate);

    if (live && key) ga4Spans.set(key, [...(ga4Spans.get(key) ?? []), [from, to]]);
    const ga4 = o.ga4 ? (live && key ? sumGa4(o.ga4.get(key), [[from, to]]) : { ...EMPTY_METRICS }) : null;

    // The days with synced Google Ads data.
    const adsFrom = o.adsStart && o.adsStart > from ? o.adsStart : from;
    const adsTo = to < adsEnd ? to : adsEnd;
    const adsSpan: Span[] = live && adsFrom <= adsTo ? [[adsFrom, adsTo]] : [];
    let ads: PlanResultRow["ads"] = null;
    let spendNote: SpendNote | null = null;
    if (c.platform !== "google") spendNote = "not_google";
    else if (!o.ads) spendNote = "unavailable";
    else {
      const entry = key ? o.ads.get(key) : undefined;
      if (!entry) spendNote = "no_match";
      else ads = { ...sumAds(entry.days, adsSpan), campaigns: entry.campaigns.size };
      if (ads && !sameCurrency) spendNote = "currency";
    }
    const spend = ads ? ads.costMicros / 1_000_000 : null;
    const costPerConversion = ads && ads.conversions > 0 && spend !== null ? spend / ads.conversions : null;
    // The plan for the days the spend covers.
    const plannedForSpend = adsSpan.length ? plannedBetween(c, plan, adsFrom, adsTo) : plannedToDate === null ? null : 0;
    const sharesSpend = !!key && (named.get(key)?.google ?? 0) > 1;
    const pace = spend !== null && sameCurrency && !sharesSpend && plannedForSpend ? spend / plannedForSpend : null;
    if (ads && sameCurrency && key) {
      const n = adsNames.get(key) ?? { spans: [], planned: 0, unbudgeted: false };
      adsNames.set(key, n);
      n.spans.push(...adsSpan);
      if (plannedForSpend === null) n.unbudgeted = true;
      else n.planned += plannedForSpend;
      adsPlanned = addNullable(adsPlanned, planned);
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
      sharedName,
    };
  });

  const totals: PlanResultTotals = {
    ga4: null,
    spend: null,
    conversions: null,
    costPerConversion: null,
    paceSpend: null,
    plannedToDate: null,
    pace: null,
    planned: adsPlanned,
    plannedToDateAll,
  };
  if (o.ga4) {
    const sum = { ...EMPTY_METRICS };
    for (const [key, spans] of ga4Spans) {
      const m = sumGa4(o.ga4.get(key), spans);
      sum.sessions += m.sessions;
      sum.engagedSessions += m.engagedSessions;
      sum.keyEvents += m.keyEvents;
      sum.revenue += m.revenue;
    }
    totals.ga4 = sum;
  }
  if (o.ads && adsNames.size) {
    let spend = 0;
    let conversions = 0;
    for (const [key, n] of adsNames) {
      const sum = sumAds(o.ads.get(key)?.days, n.spans);
      const s = sum.costMicros / 1_000_000;
      spend += s;
      conversions += sum.conversions;
      if (!n.unbudgeted) {
        totals.paceSpend = (totals.paceSpend ?? 0) + s;
        totals.plannedToDate = (totals.plannedToDate ?? 0) + n.planned;
      }
    }
    totals.spend = spend;
    totals.conversions = conversions;
    totals.costPerConversion = conversions ? spend / conversions : null;
    totals.pace = totals.paceSpend !== null && totals.plannedToDate ? totals.paceSpend / totals.plannedToDate : null;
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
    // Its numbers are the name's, which another campaign shares.
    "Shared name": row.sharedName ? "Yes" : "",
  }));
}
