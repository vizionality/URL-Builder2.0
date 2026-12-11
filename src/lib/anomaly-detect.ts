// The anomaly detectors behind GET /api/anomalies. Pure: the route reads GA4,
// the synced Google Ads rows and the connection state; these decide what is
// unusual. Unit-tested.
//
// GA4: level shifts are the Signals engine's own CUSUM signals, grouped into
// episodes. Conversion tracking breaks and days without data are runs of zero
// days, measured against the same weekdays of the 4 weeks before.
// Google Ads (synced rows only, amounts in each account's own currency): daily
// spend against the same weekday of the 6 weeks before, and the last 7 days'
// CTR, cost per click and cost per conversion against the 4 weeks before.
// Connections: Google logins to reconnect, lost GA4 access, Ads accounts that
// can't sync and stale Ads data.
// Alerts resolve by themselves once the numbers are back to normal.

import { runIndicators, type IndicatorPayload, type Signal } from "@/lib/indicators";
import { addDays, daysBetween, weekdayOf } from "@/lib/indicators/dates";
import { mean, median } from "@/lib/indicators/stats";
import { wilsonInterval } from "@/lib/indicators/wilson";
import { adsStatusMessage, formatCustomerId, todayIn } from "@/lib/google-ads-core";
import { adsDataStart, type AdsStoredRow } from "@/lib/google-ads-report";
import {
  GA4_METRICS,
  ga4BreakId,
  shortDate,
  weekdayName,
  type Anomaly,
  type AnomalyLink,
  type Ga4MetricId,
} from "@/lib/anomalies";

// ---------- Formats ----------

function count(v: number): string {
  return Math.round(v).toLocaleString("en-US");
}

// A daily average: one decimal below 10 ("3.4"), whole numbers above ("1,240").
function perDay(v: number): string {
  return Math.abs(v) < 10 ? (Math.round(v * 10) / 10).toLocaleString("en-US") : count(v);
}

function percent(rate: number): string {
  return `${(rate * 100).toFixed(2)}%`;
}

// A relative change as a whole percent: 0.48 -> "48%".
function pctOf(change: number): string {
  return `${Math.round(Math.abs(change) * 100)}%`;
}

// Money from micros in the account's currency: whole units from 100 up and
// for round amounts ("$40", not "$40.00"), cents otherwise ("$3.10").
export function money(micros: number, currency: string | null): string {
  const v = micros / 1e6;
  const whole = Math.abs(v) >= 100 || Number.isInteger(Math.round(v * 100) / 100);
  const digits = whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {};
  if (currency) {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency, ...digits }).format(v);
    } catch {
      // An invalid code: a plain number.
    }
  }
  const fraction = whole ? 0 : 2;
  return v.toLocaleString("en-US", { minimumFractionDigits: fraction, maximumFractionDigits: fraction });
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// "a, b and c"
function list(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// "on Dec 4" or "from Dec 4 to Dec 6"
function onDays(start: string, end: string): string {
  return start === end ? `on ${shortDate(start)}` : `from ${shortDate(start)} to ${shortDate(end)}`;
}

function blank(): Pick<Anomaly, "acknowledgedAt" | "acknowledgedBy"> {
  return { acknowledgedAt: null, acknowledgedBy: null };
}

// ---------- Shared helpers ----------

// Maximal runs of consecutive days (ascending, one per day) where `test` holds.
function dayRuns(days: string[], test: (day: string) => boolean): [string, string][] {
  const out: [string, string][] = [];
  let start: string | null = null;
  let prev: string | null = null;
  for (const d of days) {
    if (test(d)) start ??= d;
    else if (start && prev) {
      out.push([start, prev]);
      start = null;
    }
    prev = d;
  }
  if (start && prev) out.push([start, prev]);
  return out;
}

// The `weeks` most recent days before `start` on the same weekday as `day`.
function sameWeekdaysBefore(start: string, day: string, weeks: number): string[] {
  const back = (weekdayOf(start) - weekdayOf(day) + 7) % 7 || 7;
  const first = addDays(start, -back);
  return Array.from({ length: weeks }, (_, k) => addDays(first, -7 * k));
}

type Counts = { successes: number; trials: number };

// What a run of days would normally have produced: each day's trials (sessions
// or clicks) at the rate of its weekday over the 4 weeks before the run, plus
// the usual trials of those weekdays. Null without enough history.
function expectedOverRun(get: (day: string) => Counts | null, start: string, end: string, weeks = 4): { expected: number; trials: number; usualTrials: number } | null {
  let expected = 0;
  let trials = 0;
  let usualTrials = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const day = get(d);
    if (!day) return null;
    const base = sameWeekdaysBefore(start, d, weeks)
      .map(get)
      .filter((v): v is Counts => v !== null);
    if (base.length < Math.ceil(weeks / 2)) return null;
    const s = base.reduce((t, v) => t + v.successes, 0);
    const n = base.reduce((t, v) => t + v.trials, 0);
    if (n > 0) expected += (s / n) * day.trials;
    usualTrials += n / base.length;
    trials += day.trials;
  }
  return { expected, trials, usualTrials };
}

// ---------- GA4 ----------

export type Ga4Daily = { date: string; sessions: number; conversions: number };

export const GA4_RULES = {
  // Signals in one direction this close together are one episode.
  episodeGapDays: 14,
  // An episode stays listed until its last signal is this old.
  showDays: 30,
  // "Now": the last 7 settled days.
  recentDays: 7,
  // A conversion tracking break: at least this many conversions expected over
  // the zero days, with at least half the usual sessions.
  minExpectedConversions: 8,
  minSessionsShare: 0.5,
  // A day without sessions is flagged when the property usually has this many.
  minDailySessions: 20,
  // Resolved runs stay listed for a week.
  resolvedDays: 7,
  // How far back the start of a zero run is looked for.
  maxRunDays: 90,
} as const;

// Every day in [start, end]: GA4 leaves out days without traffic.
export function denseGa4Daily(start: string, end: string, byDate: Map<string, { sessions: number; conversions: number }>): Ga4Daily[] {
  const out: Ga4Daily[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const v = byDate.get(d);
    out.push({ date: d, sessions: v?.sessions ?? 0, conversions: v?.conversions ?? 0 });
  }
  return out;
}

// The Signals engine on all three metrics, exactly as the Signals charts run it.
export function ga4Indicators(series: Ga4Daily[]): Record<Ga4MetricId, IndicatorPayload> {
  const points = (value: (d: Ga4Daily) => number) => series.map((d) => ({ date: d.date, value: value(d) }));
  return {
    sessions: runIndicators({ metric: "sessions", kind: "count", series: points((d) => d.sessions) }),
    conversions: runIndicators({ metric: "conversions", kind: "count", series: points((d) => d.conversions) }),
    conversionRate: runIndicators({
      metric: "conversionRate",
      kind: "rate",
      series: points((d) => (d.sessions > 0 ? d.conversions / d.sessions : 0)),
      rateSamples: series.map((d) => ({ date: d.date, successes: d.conversions, trials: d.sessions })),
    }),
  };
}

// Signals on settled days only (the Signals route stores the same ones).
export function settledSignals(payload: IndicatorPayload): Signal[] {
  const from = payload.provisionalFromDate;
  return payload.signals.filter((s) => !from || s.date < from);
}

function chain(signals: Signal[], gapDays: number): Signal[][] {
  const out: Signal[][] = [];
  for (const s of signals) {
    const last = out[out.length - 1];
    if (last && daysBetween(last[last.length - 1].date, s.date) <= gapDays) last.push(s);
    else out.push([s]);
  }
  return out;
}

// The metric over [from, to]: the average day for counts, the pooled rate for
// conversion rate. Null when no day of the range is in the series.
function ga4Level(metric: Ga4MetricId, byDate: Map<string, Ga4Daily>, from: string, to: string): number | null {
  let days = 0;
  let sessions = 0;
  let conversions = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const v = byDate.get(d);
    if (!v) continue;
    days++;
    sessions += v.sessions;
    conversions += v.conversions;
  }
  if (!days) return null;
  if (metric === "conversionRate") return sessions > 0 ? conversions / sessions : null;
  return (metric === "sessions" ? sessions : conversions) / days;
}

function deseasonalizedLevel(payload: IndicatorPayload, from: string, to: string): number | null {
  const values = payload.deseasonalized.filter((p) => p.date >= from && p.date <= to).map((p) => p.value);
  return values.length ? mean(values) : null;
}

const GA4_TITLES: Record<Ga4MetricId, { down: string; up: string; noun: string }> = {
  sessions: { down: "Sessions dropped", up: "Sessions jumped", noun: "sessions" },
  conversions: { down: "Conversions dropped", up: "Conversions jumped", noun: "conversions" },
  conversionRate: { down: "Conversion rate fell", up: "Conversion rate rose", noun: "conversion rate" },
};

const GA4_HINTS: Partial<Record<string, string>> = {
  "sessions:up": "If you didn't launch a campaign, check Bot Detection for fake traffic.",
  "sessions:down": "Check for site problems, tracking changes or a paused campaign.",
  "conversions:up": "If nothing changed in your marketing, check that a key event isn't counted twice.",
  "conversions:down": "Check that forms and checkout work and that key events still fire.",
  "conversionRate:down": "Check that forms and checkout work and that key events still fire.",
};

function ga4Break(
  metric: Ga4MetricId,
  direction: "up" | "down",
  episode: Signal[],
  byDate: Map<string, Ga4Daily>,
  payload: IndicatorPayload,
  lastSettled: string
): Anomaly {
  const first = episode[0];
  const lastSeen = episode[episode.length - 1].date;
  const isRate = metric === "conversionRate";
  const recentFrom = addDays(lastSettled, -(GA4_RULES.recentDays - 1));
  // The detector's own baseline for the first signal: days 29 to 56 before it.
  const before = ga4Level(metric, byDate, addDays(first.date, -56), addDays(first.date, -29));
  const now = ga4Level(metric, byDate, recentFrom, lastSettled);
  // Still going: a signal in the last week, or the last week beyond one
  // standard deviation of that baseline (deseasonalized for counts, as the
  // detector measures them).
  const level = isRate ? now : deseasonalizedLevel(payload, recentFrom, lastSettled);
  const mu = first.baselineMean;
  const sd = first.baselineSd;
  const outside = level !== null && mu !== undefined && sd !== undefined && (direction === "down" ? level < mu - sd : level > mu + sd);
  const active = daysBetween(lastSeen, lastSettled) < GA4_RULES.recentDays || outside;

  const fmt = (v: number) => (isRate ? percent(v) : perDay(v));
  const text = GA4_TITLES[metric];
  let detail: string;
  if (now === null || before === null) {
    detail = `The Signals detector found a sustained ${direction === "down" ? "drop" : "rise"} in ${text.noun}.`;
  } else if (active) {
    const change = before > 0 ? `${pctOf((now - before) / before)} ${now < before ? "below" : "above"}` : "against";
    detail = isRate
      ? `Conversion rate is ${fmt(now)} over the last 7 days, against the usual ${fmt(before)}.`
      : `${cap(text.noun)} average ${fmt(now)} a day over the last 7 days, ${change} the usual ${fmt(before)}.`;
    const hint = GA4_HINTS[`${metric}:${direction}`];
    if (hint) detail += ` ${hint}`;
  } else {
    detail = isRate
      ? `Flagged ${onDays(first.date, lastSeen)}. The last 7 days are at ${fmt(now)}, back near the usual ${fmt(before)}.`
      : `Flagged ${onDays(first.date, lastSeen)}. The last 7 days average ${fmt(now)} a day, back near the usual ${fmt(before)}.`;
  }

  return {
    id: ga4BreakId(metric, direction, first.date),
    kind: direction === "down" ? "ga4_drop" : "ga4_spike",
    source: "ga4",
    platform: "ga4",
    severity: direction === "down" ? "warning" : "info",
    status: active ? "active" : "resolved",
    title: text[direction],
    detail,
    account: null,
    subject: GA4_METRICS.find((m) => m.id === metric)?.label ?? metric,
    figure: now === null ? null : isRate ? percent(now) : `${perDay(now)}/day`,
    figureNote: before === null ? null : `vs ${fmt(before)} usual`,
    startedOn: first.date,
    lastSeenOn: lastSeen,
    link: { kind: "metric", metric },
    ackable: true,
    ...blank(),
    signalDates: episode.map((s) => s.date),
  };
}

// Level shifts in sessions, conversions and conversion rate: the Signals
// engine's settled signals, one episode per run of same-direction signals.
export function ga4BreakAnomalies(series: Ga4Daily[], payloads: Record<Ga4MetricId, IndicatorPayload>): Anomaly[] {
  const byDate = new Map(series.map((d) => [d.date, d]));
  const out: Anomaly[] = [];
  for (const { id: metric } of GA4_METRICS) {
    const payload = payloads[metric];
    if (!payload.provisionalFromDate) continue;
    const lastSettled = addDays(payload.provisionalFromDate, -1);
    for (const direction of ["down", "up"] as const) {
      const signals = payload.signals
        .filter((s) => s.direction === direction && s.date <= lastSettled)
        .sort((a, b) => a.date.localeCompare(b.date));
      for (const episode of chain(signals, GA4_RULES.episodeGapDays)) {
        if (daysBetween(episode[episode.length - 1].date, lastSettled) > GA4_RULES.showDays) continue;
        out.push(ga4Break(metric, direction, episode, byDate, payload, lastSettled));
      }
    }
  }
  return out;
}

// Days without any data, and conversions stuck at zero while sessions come in,
// up to the last complete day in the property's time zone.
export function ga4TrackingAnomalies(series: Ga4Daily[], lastComplete: string): Anomaly[] {
  const byDate = new Map(series.map((d) => [d.date, d]));
  const days = series.map((d) => d.date).filter((d) => d <= lastComplete);
  if (!days.length) return [];
  const last = days[days.length - 1];
  const scanned = days.slice(-(GA4_RULES.resolvedDays + GA4_RULES.maxRunDays));
  const shownFrom = addDays(last, -(GA4_RULES.resolvedDays - 1));
  const out: Anomaly[] = [];

  const sessionsOnly = (d: string): Counts | null => {
    const v = byDate.get(d);
    return v ? { successes: 0, trials: v.sessions } : null;
  };
  for (const [start, end] of dayRuns(scanned, (d) => byDate.get(d)!.sessions === 0)) {
    if (end < shownFrom) continue;
    const exp = expectedOverRun(sessionsOnly, start, end);
    const length = daysBetween(start, end) + 1;
    if (!exp || exp.usualTrials / length < GA4_RULES.minDailySessions) continue;
    const usual = perDay(exp.usualTrials / length);
    const active = end === last;
    out.push({
      id: `ga4_no_data:${start}`,
      kind: "ga4_no_data",
      source: "ga4",
      platform: "ga4",
      severity: "critical",
      status: active ? "active" : "resolved",
      title: "Google Analytics stopped receiving data",
      detail: active
        ? `${length === 1 ? `No sessions on ${shortDate(start)}` : `No sessions since ${shortDate(start)} (${length} days)`}, against about ${usual} a day before. Check that the GA4 tag is still on the site.`
        : `No sessions ${onDays(start, end)}, against about ${usual} a day before. Data came back on ${shortDate(addDays(end, 1))}.`,
      account: null,
      subject: "Sessions",
      figure: "0",
      figureNote: `vs ${usual}/day usual`,
      startedOn: start,
      lastSeenOn: end,
      link: { kind: "metric", metric: "sessions" },
      ackable: true,
      ...blank(),
    });
  }

  const conversions = (d: string): Counts | null => {
    const v = byDate.get(d);
    return v ? { successes: v.conversions, trials: v.sessions } : null;
  };
  for (const [start, end] of dayRuns(scanned, (d) => byDate.get(d)!.conversions === 0)) {
    if (end < shownFrom) continue;
    const exp = expectedOverRun(conversions, start, end);
    if (!exp || exp.expected < GA4_RULES.minExpectedConversions || exp.trials < GA4_RULES.minSessionsShare * exp.usualTrials) continue;
    const length = daysBetween(start, end) + 1;
    const active = end === last;
    out.push({
      id: `ga4_tracking:${start}`,
      kind: "ga4_tracking",
      source: "ga4",
      platform: "ga4",
      severity: "critical",
      status: active ? "active" : "resolved",
      title: active ? "Conversion tracking may be broken" : "Conversions went missing",
      detail: active
        ? `No conversions (GA4 key events) ${length === 1 ? `on ${shortDate(start)}` : `since ${shortDate(start)} (${length} days)`} from ${count(exp.trials)} sessions. At the usual rate that's about ${count(exp.expected)}. Check that key events still fire on forms and checkout.`
        : `No conversions ${onDays(start, end)} from ${count(exp.trials)} sessions (about ${count(exp.expected)} expected). They came back on ${shortDate(addDays(end, 1))}.`,
      account: null,
      subject: "Conversions",
      figure: "0",
      figureNote: `vs ~${count(exp.expected)} expected`,
      startedOn: start,
      lastSeenOn: end,
      link: { kind: "metric", metric: "conversions" },
      ackable: true,
      ...blank(),
    });
  }
  return out;
}

// Drops a GA4 drop alert that started with an active no-data run or tracking
// break: those already explain it.
export function dedupeGa4(list: Anomaly[]): Anomaly[] {
  const noData = list.filter((a) => a.kind === "ga4_no_data" && a.status === "active");
  const tracking = list.filter((a) => a.kind === "ga4_tracking" && a.status === "active");
  return list.filter((a) => {
    if (a.kind !== "ga4_drop" || a.link.kind !== "metric") return true;
    if (noData.some((n) => a.startedOn >= n.startedOn)) return false;
    const conversionMetric = a.link.metric === "conversions" || a.link.metric === "conversionRate";
    return !(conversionMetric && tracking.some((t) => a.startedOn >= t.startedOn));
  });
}

// ---------- Google Ads ----------

export type AdsAccountInput = {
  customerId: string;
  name: string | null;
  currencyCode: string | null;
  timeZone: string | null;
  backfilledAt: string | null;
  lastSyncedAt: string | null;
};

export const ADS_RULES = {
  // Alerts are listed while flagged, and for a week once resolved; the start
  // of a problem is looked for up to 4 weeks further back.
  resolvedDays: 7,
  scanDays: 28,
  // Daily spend against the median of the same weekday over 6 weeks (at least 3 synced).
  weekdayWeeks: 6,
  minWeekdayPoints: 3,
  // Overspend: at least 1.5x the usual day, and the extra at least 10% of the
  // account's usual day (so small campaigns don't flood the list).
  overspendRatio: 1.5,
  overspendAccountShare: 0.1,
  // Stopped: at most 5% of a usual day, for a campaign that spends on at least
  // 2 of 3 of those weekdays and is at least 5% of the account's day.
  stoppedRatio: 0.05,
  regularShare: 2 / 3,
  stoppedAccountShare: 0.05,
  // Rolling checks: the last 7 days against the 4 weeks before (at least 2 synced).
  recentDays: 7,
  baselineDays: 28,
  minBaselineDays: 14,
  ctr: { minRecentImpressions: 1000, minBaselineImpressions: 2000, minDrop: 0.25 },
  cpc: { minRecentClicks: 50, minBaselineClicks: 100, minRatio: 1.4 },
  // Conversions keep arriving for days, so cost per conversion stops 2 days short.
  cpa: { minRecentConversions: 5, minBaselineConversions: 15, minRatio: 1.5, lagDays: 2 },
  // Cost checks skip campaigns under 5% of the account's spend.
  minSpendShare: 0.05,
  // A rolling alert counts as resolved once within 10% of where it was before.
  recoveredWithin: 0.1,
  // Conversion tracking: at least 3 days at zero, about 8 or more expected.
  trackingMinDays: 3,
  trackingMinExpected: 8,
} as const;

const EVAL_DAYS = ADS_RULES.resolvedDays + ADS_RULES.scanDays;
// Days of synced rows the checks read, back from an account's latest day.
export const ADS_READ_DAYS = EVAL_DAYS + ADS_RULES.weekdayWeeks * 7;

// The latest complete day in the account's time zone at its last sync.
export function adsEvaluationDay(a: Pick<AdsAccountInput, "timeZone" | "backfilledAt" | "lastSyncedAt">): string | null {
  if (!a.backfilledAt || !a.lastSyncedAt) return null;
  const t = Date.parse(a.lastSyncedAt);
  if (!Number.isFinite(t)) return null;
  return addDays(todayIn(a.timeZone, new Date(t)), -1);
}

// The synced days the checks need across accounts (null: nothing to check).
export function adsReadRange(accounts: AdsAccountInput[]): { start: string; end: string } | null {
  const days = accounts
    .map(adsEvaluationDay)
    .filter((d): d is string => d !== null)
    .sort();
  if (!days.length) return null;
  return { start: addDays(days[0], -(ADS_READ_DAYS - 1)), end: days[days.length - 1] };
}

type Base = { cost: number; impressions: number; clicks: number; conversions: number };

type Campaign = { id: string; name: string; status: string | null; latest: string; days: Map<string, Base> };

type AccountData = {
  customerId: string;
  label: string;
  currency: string | null;
  // The latest complete day, and the first synced day.
  day: string;
  dataStart: string;
  campaigns: Campaign[];
  totals: Map<string, Base>;
  link: AnomalyLink;
};

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function add(map: Map<string, Base>, day: string, row: AdsStoredRow): void {
  const b = map.get(day) ?? { cost: 0, impressions: 0, clicks: 0, conversions: 0 };
  b.cost += num(row.cost_micros);
  b.impressions += num(row.impressions);
  b.clicks += num(row.clicks);
  b.conversions += num(row.conversions);
  map.set(day, b);
}

function accountData(a: AdsAccountInput, rows: AdsStoredRow[]): AccountData | null {
  const day = adsEvaluationDay(a);
  const dataStart = adsDataStart(a.timeZone, a.backfilledAt);
  if (!day || !dataStart || dataStart > day) return null;
  const campaigns = new Map<string, Campaign>();
  const totals = new Map<string, Base>();
  for (const r of rows) {
    if (r.date < dataStart || r.date > day) continue;
    let c = campaigns.get(r.campaign_id);
    if (!c) campaigns.set(r.campaign_id, (c = { id: r.campaign_id, name: r.campaign_name || r.campaign_id, status: r.campaign_status, latest: r.date, days: new Map() }));
    if (r.date >= c.latest) {
      c.latest = r.date;
      c.name = r.campaign_name || c.name;
      c.status = r.campaign_status;
    }
    add(c.days, r.date, r);
    add(totals, r.date, r);
  }
  return {
    customerId: a.customerId,
    label: a.name || formatCustomerId(a.customerId),
    currency: a.currencyCode,
    day,
    dataStart,
    campaigns: [...campaigns.values()],
    totals,
    link: { kind: "path", path: `/dashboard/ads?account=${a.customerId}`, label: "Open Google Ads" },
  };
}

function isPaused(status: string | null): boolean {
  return status === "PAUSED" || status === "REMOVED";
}

// Ascending days ending `offset` days before the account's latest day.
function evalDays(acct: AccountData, offset = 0): string[] {
  const last = addDays(acct.day, -offset);
  return Array.from({ length: EVAL_DAYS }, (_, i) => addDays(last, i - (EVAL_DAYS - 1))).filter((d) => d >= acct.dataStart);
}

type Episode<T> = { start: string; end: string; hits: T[] };

// Runs of consecutive days on which `test` finds something, keeping those that
// reach the last week of `days`.
function episodes<T>(days: string[], test: (day: string) => T | null): Episode<T>[] {
  if (!days.length) return [];
  const out: Episode<T>[] = [];
  let cur: Episode<T> | null = null;
  for (const d of days) {
    const hit = test(d);
    if (hit === null) {
      cur = null;
    } else if (cur) {
      cur.end = d;
      cur.hits.push(hit);
    } else {
      cur = { start: d, end: d, hits: [hit] };
      out.push(cur);
    }
  }
  const shownFrom = addDays(days[days.length - 1], -(ADS_RULES.resolvedDays - 1));
  return out.filter((e) => e.end >= shownFrom);
}

// The same weekday over the weeks before `day`, synced days only.
function weekdayHistory(acct: AccountData, days: Map<string, Base>, day: string): number[] {
  const out: number[] = [];
  for (let k = 1; k <= ADS_RULES.weekdayWeeks; k++) {
    const d = addDays(day, -7 * k);
    if (d >= acct.dataStart) out.push(days.get(d)?.cost ?? 0);
  }
  return out;
}

function usualDay(acct: AccountData, days: Map<string, Base>, day: string): number | null {
  const history = weekdayHistory(acct, days, day);
  return history.length >= ADS_RULES.minWeekdayPoints ? median(history) : null;
}

// Spends on most of those weekdays, not just now and then.
function spendsRegularly(acct: AccountData, days: Map<string, Base>, day: string): boolean {
  const history = weekdayHistory(acct, days, day);
  return history.filter((v) => v > 0).length >= Math.ceil(history.length * ADS_RULES.regularShare);
}

type DayHit = { actual: number; expected: number };

function sumHits(hits: DayHit[]): DayHit {
  return hits.reduce((t, h) => ({ actual: t.actual + h.actual, expected: t.expected + h.expected }), { actual: 0, expected: 0 });
}

function adsBase(acct: AccountData, kind: Anomaly["kind"], id: string, ep: { start: string; end: string }): Pick<
  Anomaly,
  "id" | "kind" | "source" | "platform" | "status" | "account" | "startedOn" | "lastSeenOn" | "link" | "ackable" | "acknowledgedAt" | "acknowledgedBy"
> {
  return {
    id: `${kind}:${id}:${ep.start}`,
    kind,
    source: "google_ads",
    platform: "google_ads",
    status: ep.end === acct.day ? "active" : "resolved",
    account: acct.label,
    startedOn: ep.start,
    lastSeenOn: ep.end,
    link: acct.link,
    ackable: true,
    ...blank(),
  };
}

function overspend(acct: AccountData, c: Campaign): Anomaly[] {
  const m = (v: number) => money(v, acct.currency);
  const test = (day: string): DayHit | null => {
    const expected = usualDay(acct, c.days, day);
    if (expected === null || !(expected > 0)) return null;
    const actual = c.days.get(day)?.cost ?? 0;
    const accountDay = usualDay(acct, acct.totals, day) ?? expected;
    if (actual < ADS_RULES.overspendRatio * expected || actual - expected < ADS_RULES.overspendAccountShare * accountDay) return null;
    return { actual, expected };
  };
  return episodes(evalDays(acct), test).map((ep) => {
    const { actual, expected } = sumHits(ep.hits);
    const last = ep.hits[ep.hits.length - 1];
    const over = pctOf((actual - expected) / expected);
    const base = adsBase(acct, "ads_overspend", `${acct.customerId}:${c.id}`, ep);
    const when =
      ep.start === ep.end
        ? `Spent ${m(actual)} on ${weekdayName(ep.start)}, ${shortDate(ep.start)}, ${over} above the usual ${m(expected)} for a ${weekdayName(ep.start)}.`
        : `Spent ${m(actual)} from ${shortDate(ep.start)} to ${shortDate(ep.end)}, ${over} above the usual ${m(expected)} for those days.`;
    return {
      ...base,
      severity: "warning",
      title: "Spend above normal",
      detail: `${when} ${base.status === "active" ? "Check for budget, bid or targeting changes." : `Within the usual range since ${shortDate(addDays(ep.end, 1))}.`}`,
      subject: c.name,
      figure: m(last.actual),
      figureNote: `vs ${m(last.expected)} usual`,
    };
  });
}

// The days a campaign or account spent next to nothing where it usually
// spends. A run that ended without spending coming back (the usual level
// adapted) isn't listed as resolved.
function stoppedRuns(acct: AccountData, days: Map<string, Base>, status: string | null): Episode<DayHit>[] {
  const test = (day: string): DayHit | null => {
    if (isPaused(status)) return null;
    const expected = usualDay(acct, days, day);
    if (expected === null || !(expected > 0) || !spendsRegularly(acct, days, day)) return null;
    if (days !== acct.totals) {
      const accountDay = usualDay(acct, acct.totals, day);
      if (accountDay !== null && expected < ADS_RULES.stoppedAccountShare * accountDay) return null;
    }
    const actual = days.get(day)?.cost ?? 0;
    return actual <= ADS_RULES.stoppedRatio * expected ? { actual, expected } : null;
  };
  return episodes(evalDays(acct), test).filter((ep) => ep.end === acct.day || (days.get(addDays(ep.end, 1))?.cost ?? 0) > 0);
}

function stoppedText(acct: AccountData, ep: Episode<DayHit>, who: string): string {
  const m = (v: number) => money(v, acct.currency);
  const { actual, expected } = sumHits(ep.hits);
  const length = ep.hits.length;
  const usual = m(expected / length);
  const spent = actual > 0 ? `spent only ${m(actual)}` : "spent nothing";
  if (ep.end !== acct.day) {
    return `${cap(who)} ${spent} ${onDays(ep.start, ep.end)} (usually about ${usual} a day). Spending started again on ${shortDate(addDays(ep.end, 1))}.`;
  }
  if (length === 1) return `${cap(who)} ${spent} on ${weekdayName(ep.start)}, ${shortDate(ep.start)}, against about ${usual} on a usual ${weekdayName(ep.start)}.`;
  return `${cap(who)} has ${spent} since ${shortDate(ep.start)} (${length} days), against about ${usual} a day usually.`;
}

function campaignStopped(acct: AccountData, c: Campaign, accountStops: Episode<DayHit>[]): Anomaly[] {
  const m = (v: number) => money(v, acct.currency);
  return stoppedRuns(acct, c.days, c.status)
    .filter((ep) => !accountStops.some((s) => ep.start <= s.end && s.start <= ep.end))
    .map((ep) => {
      const base = adsBase(acct, "ads_campaign_stopped", `${acct.customerId}:${c.id}`, ep);
      const last = ep.hits[ep.hits.length - 1];
      const advice = base.status === "active" ? " It wasn't paused at the last sync, so check billing, budget, end date and ad approvals." : "";
      return {
        ...base,
        severity: "warning",
        title: "Campaign stopped spending",
        detail: stoppedText(acct, ep, "the campaign") + advice,
        subject: c.name,
        figure: m(last.actual),
        figureNote: `vs ${m(last.expected)} usual`,
      };
    });
}

function accountStopped(acct: AccountData, runs: Episode<DayHit>[]): Anomaly[] {
  const m = (v: number) => money(v, acct.currency);
  return runs
    .filter((ep) => {
      // Every campaign that spent in the 2 weeks before was paused or removed:
      // someone stopped the account on purpose.
      const from = addDays(ep.start, -14);
      const recent = acct.campaigns.filter((c) => [...c.days].some(([d, b]) => d >= from && d < ep.start && b.cost > 0));
      return !recent.length || !recent.every((c) => isPaused(c.status));
    })
    .map((ep) => {
      const base = adsBase(acct, "ads_account_stopped", acct.customerId, ep);
      const last = ep.hits[ep.hits.length - 1];
      const advice = base.status === "active" ? " Check billing and the account's status in Google Ads." : "";
      return {
        ...base,
        severity: "critical",
        title: "Account stopped spending",
        detail: stoppedText(acct, ep, "the account") + advice,
        subject: null,
        figure: m(last.actual),
        figureNote: `vs ${m(last.expected)} usual`,
      };
    });
}

type Windows = { recent: Base; base: Base };

function sumRange(days: Map<string, Base>, from: string, to: string): Base {
  const out = { cost: 0, impressions: 0, clicks: 0, conversions: 0 };
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const b = days.get(d);
    if (!b) continue;
    out.cost += b.cost;
    out.impressions += b.impressions;
    out.clicks += b.clicks;
    out.conversions += b.conversions;
  }
  return out;
}

// The 7 days to `end` and the 4 weeks before them, synced days only (null
// without a full recent week or at least 2 weeks before it).
function windows(acct: AccountData, days: Map<string, Base>, end: string): Windows | null {
  const recentFrom = addDays(end, -(ADS_RULES.recentDays - 1));
  if (recentFrom < acct.dataStart || end > acct.day) return null;
  const baseTo = addDays(recentFrom, -1);
  const earliest = addDays(baseTo, -(ADS_RULES.baselineDays - 1));
  const baseFrom = earliest < acct.dataStart ? acct.dataStart : earliest;
  if (daysBetween(baseFrom, baseTo) + 1 < ADS_RULES.minBaselineDays) return null;
  return { recent: sumRange(days, recentFrom, end), base: sumRange(days, baseFrom, baseTo) };
}

type RatioHit = { now: number; before: number; volume: number; end: string };

type RollingCheck = {
  kind: "ads_ctr_drop" | "ads_cpc_jump" | "ads_cpa_jump";
  offset: number;
  // The ratio over a window, or null when there's too little to judge.
  value: (b: Base) => number | null;
  flag: (w: Windows, acct: AccountData, end: string) => RatioHit | null;
  // Higher is worse (costs) or lower is worse (CTR).
  worseUp: boolean;
};

function spendShareOk(acct: AccountData, w: Windows, end: string): boolean {
  const account = windows(acct, acct.totals, end);
  return !account || w.recent.cost >= ADS_RULES.minSpendShare * account.recent.cost;
}

const CTR_CHECK: RollingCheck = {
  kind: "ads_ctr_drop",
  offset: 0,
  worseUp: false,
  value: (b) => (b.impressions > 0 ? b.clicks / b.impressions : null),
  flag: ({ recent, base }, _acct, end) => {
    const r = ADS_RULES.ctr;
    if (recent.impressions < r.minRecentImpressions || base.impressions < r.minBaselineImpressions) return null;
    const now = recent.clicks / recent.impressions;
    const before = base.clicks / base.impressions;
    if (!(before > 0) || 1 - now / before < r.minDrop) return null;
    // Clearly lower, not noise: the two 95% intervals don't overlap.
    if (wilsonInterval(recent.clicks, recent.impressions).upper >= wilsonInterval(base.clicks, base.impressions).lower) return null;
    return { now, before, volume: recent.impressions, end };
  },
};

const CPC_CHECK: RollingCheck = {
  kind: "ads_cpc_jump",
  offset: 0,
  worseUp: true,
  value: (b) => (b.clicks > 0 ? b.cost / b.clicks : null),
  flag: (w, acct, end) => {
    const r = ADS_RULES.cpc;
    if (w.recent.clicks < r.minRecentClicks || w.base.clicks < r.minBaselineClicks) return null;
    const now = w.recent.cost / w.recent.clicks;
    const before = w.base.cost / w.base.clicks;
    if (!(before > 0) || now < r.minRatio * before || !spendShareOk(acct, w, end)) return null;
    return { now, before, volume: w.recent.clicks, end };
  },
};

const CPA_CHECK: RollingCheck = {
  kind: "ads_cpa_jump",
  offset: ADS_RULES.cpa.lagDays,
  worseUp: true,
  value: (b) => (b.conversions > 0 ? b.cost / b.conversions : null),
  flag: (w, acct, end) => {
    const r = ADS_RULES.cpa;
    if (w.recent.conversions < r.minRecentConversions || w.base.conversions < r.minBaselineConversions) return null;
    const now = w.recent.cost / w.recent.conversions;
    const before = w.base.cost / w.base.conversions;
    if (!(before > 0) || now < r.minRatio * before || !spendShareOk(acct, w, end)) return null;
    return { now, before, volume: w.recent.conversions, end };
  },
};

function rollingText(check: RollingCheck, hit: RatioHit, current: number | null, acct: AccountData, active: boolean): { title: string; detail: string; figure: string; note: string } {
  const isCtr = check.kind === "ads_ctr_drop";
  const f = (v: number) => (isCtr ? percent(v) : money(v, acct.currency));
  const change = pctOf((hit.now - hit.before) / hit.before);
  const name = { ads_ctr_drop: "Click-through rate", ads_cpc_jump: "Cost per click", ads_cpa_jump: "Cost per conversion" }[check.kind];
  const title = { ads_ctr_drop: "Click-through rate falling", ads_cpc_jump: "Cost per click jumped", ads_cpa_jump: "Cost per conversion jumped" }[check.kind];
  const span = check.offset ? `the 7 days to ${shortDate(hit.end)}` : "the last 7 days";
  let detail: string;
  if (!active) {
    detail = `${name} ${isCtr ? "fell" : "rose"} to ${f(hit.now)} in the 7 days to ${shortDate(hit.end)}, from ${f(hit.before)}.${current !== null ? ` It's back to ${f(current)} now.` : ""}`;
  } else if (isCtr) {
    detail = `${name} is ${f(hit.now)} over ${span}, down ${change} from ${f(hit.before)} in the 4 weeks before (${count(hit.volume)} impressions). Tired ads or new competitors are common causes.`;
  } else {
    detail = `${name} is ${f(hit.now)} over ${span}, up ${change} from ${f(hit.before)} in the 4 weeks before.${
      check.kind === "ads_cpc_jump" ? " Check bid strategy changes and the competition in auction insights." : " The last 2 days are left out while conversions come in."
    }`;
  }
  return { title, detail, figure: f(hit.now), note: `vs ${f(hit.before)} usual` };
}

function rolling(acct: AccountData, c: Campaign, check: RollingCheck): Anomaly[] {
  const days = evalDays(acct, check.offset);
  if (!days.length) return [];
  const lastDay = days[days.length - 1];
  const out: Anomaly[] = [];
  for (const ep of episodes(days, (end) => {
    const w = windows(acct, c.days, end);
    return w ? check.flag(w, acct, end) : null;
  })) {
    const hit = ep.hits[ep.hits.length - 1];
    const active = ep.end === lastDay;
    let current: number | null = null;
    if (!active) {
      // Listed as resolved only once back within 10% of where it was before.
      const w = windows(acct, c.days, lastDay);
      current = w ? check.value(w.recent) : null;
      const recovered =
        current !== null && (check.worseUp ? current <= hit.before * (1 + ADS_RULES.recoveredWithin) : current >= hit.before * (1 - ADS_RULES.recoveredWithin));
      if (!recovered) continue;
    }
    const text = rollingText(check, hit, current, acct, active);
    out.push({
      ...adsBase(acct, check.kind, `${acct.customerId}:${c.id}`, ep),
      status: active ? "active" : "resolved",
      severity: "warning",
      title: text.title,
      detail: text.detail,
      subject: c.name,
      figure: text.figure,
      figureNote: text.note,
    });
  }
  return out;
}

// Conversions at zero for 3 days or more while clicks keep coming.
function adsTracking(acct: AccountData): Anomaly[] {
  const days = evalDays(acct);
  if (!days.length) return [];
  const shownFrom = addDays(acct.day, -(ADS_RULES.resolvedDays - 1));
  const get = (d: string): Counts | null => {
    if (d < acct.dataStart || d > acct.day) return null;
    const b = acct.totals.get(d);
    return { successes: b?.conversions ?? 0, trials: b?.clicks ?? 0 };
  };
  const out: Anomaly[] = [];
  for (const [start, end] of dayRuns(days, (d) => (acct.totals.get(d)?.conversions ?? 0) <= 0)) {
    const length = daysBetween(start, end) + 1;
    if (end < shownFrom || length < ADS_RULES.trackingMinDays) continue;
    const exp = expectedOverRun(get, start, end);
    if (!exp || exp.trials <= 0 || exp.expected < ADS_RULES.trackingMinExpected) continue;
    const active = end === acct.day;
    out.push({
      ...adsBase(acct, "ads_tracking", acct.customerId, { start, end }),
      severity: "critical",
      title: active ? "Google Ads conversions stopped" : "Google Ads conversions went missing",
      detail: active
        ? `No conversions since ${shortDate(start)} (${length} days) from ${count(exp.trials)} clicks. At the usual rate that's about ${count(exp.expected)}. Check the conversion tags and conversion actions in Google Ads.`
        : `No conversions ${onDays(start, end)} from ${count(exp.trials)} clicks (about ${count(exp.expected)} expected). They came back on ${shortDate(addDays(end, 1))}.`,
      subject: null,
      figure: "0",
      figureNote: `vs ~${count(exp.expected)} expected`,
    });
  }
  return out;
}

// Every Google Ads check on each synced account's rows.
export function adsAnomalies(accounts: AdsAccountInput[], rows: AdsStoredRow[]): Anomaly[] {
  const byAccount = new Map<string, AdsStoredRow[]>();
  for (const r of rows) {
    const list = byAccount.get(r.customer_id);
    if (list) list.push(r);
    else byAccount.set(r.customer_id, [r]);
  }
  const out: Anomaly[] = [];
  for (const a of accounts) {
    const acct = accountData(a, byAccount.get(a.customerId) ?? []);
    if (!acct) continue;
    const accountRuns = stoppedRuns(acct, acct.totals, null);
    out.push(...accountStopped(acct, accountRuns), ...adsTracking(acct));
    for (const c of acct.campaigns) {
      out.push(...overspend(acct, c), ...campaignStopped(acct, c, accountRuns));
      for (const check of [CTR_CHECK, CPC_CHECK, CPA_CHECK]) out.push(...rolling(acct, c, check));
    }
  }
  return out;
}

// ---------- Connections ----------

export type LoginUse = "Google Analytics" | "Search Console" | "Google Ads";

export type LoginState = { id: string; email: string | null; needsReconnectSince: string | null; uses: LoginUse[] };

export type AdsAccountState = AdsAccountInput & { status: string; loginId: string | null; loginEmail: string | null; createdAt: string | null };

// Ads data older than this means the nightly update didn't run.
export const STALE_HOURS = 36;

const SETUP_PATHS: Record<LoginUse, string> = {
  "Google Analytics": "/integrations/google-analytics",
  "Search Console": "/integrations/search-console",
  "Google Ads": "/integrations/google-ads",
};

function connection(
  kind: Anomaly["kind"],
  id: string,
  fields: Pick<Anomaly, "platform" | "severity" | "title" | "detail" | "account" | "subject" | "startedOn" | "lastSeenOn" | "link">
): Anomaly {
  return { id: `${kind}:${id}`, kind, source: "connection", status: "active", figure: null, figureNote: null, ackable: false, ...blank(), ...fields };
}

function accountLabel(a: AdsAccountInput): string {
  return a.name || formatCustomerId(a.customerId);
}

export function connectionAnomalies(input: {
  logins: LoginState[];
  // The GA4 property answered 403: the login lost access to it.
  ga4AccessLost?: { email: string | null } | null;
  ads: AdsAccountState[];
  now: Date;
}): Anomaly[] {
  const today = input.now.toISOString().slice(0, 10);
  const out: Anomaly[] = [];
  const flagged = new Set<string>();

  for (const l of input.logins) {
    if (!l.needsReconnectSince || !l.uses.length) continue;
    flagged.add(l.id);
    const since = l.needsReconnectSince.slice(0, 10);
    out.push(
      connection("connection_login", l.id, {
        platform: l.uses.includes("Google Analytics") ? "ga4" : l.uses.includes("Google Ads") ? "google_ads" : "search_console",
        severity: "critical",
        title: "Google login needs reconnecting",
        detail: `Google stopped accepting the saved access for ${l.email ?? "a Google login"} on ${shortDate(since)}, so ${list(l.uses)} can't update for this client. An admin can reconnect it on Integrations.`,
        account: null,
        subject: l.email,
        startedOn: since,
        lastSeenOn: today,
        link: { kind: "path", path: SETUP_PATHS[l.uses[0]], label: "Reconnect" },
      })
    );
  }

  if (input.ga4AccessLost) {
    out.push(
      connection("connection_ga4", "access", {
        platform: "ga4",
        severity: "critical",
        title: "Can't read the Google Analytics property",
        detail: `${input.ga4AccessLost.email ?? "The connected Google login"} no longer has access to this client's GA4 property, so its reports can't load. An admin can give it access in GA4 or pick another login on Integrations.`,
        account: null,
        subject: input.ga4AccessLost.email,
        startedOn: today,
        lastSeenOn: today,
        link: { kind: "path", path: SETUP_PATHS["Google Analytics"], label: "Open setup" },
      })
    );
  }

  // Ads accounts that can't sync, one alert per problem (an expired login is
  // already listed above).
  const byStatus = new Map<string, AdsAccountState[]>();
  for (const a of input.ads) {
    if (a.status === "ok" || (a.status === "needs_reconnect" && a.loginId && flagged.has(a.loginId))) continue;
    byStatus.set(a.status, [...(byStatus.get(a.status) ?? []), a]);
  }
  for (const [status, accounts] of byStatus) {
    const synced = accounts.map((a) => a.lastSyncedAt?.slice(0, 10)).filter((d): d is string => Boolean(d)).sort();
    out.push(
      connection("connection_ads", status, {
        platform: "google_ads",
        severity: status === "quota" || status === "error" || status === "not_enabled" ? "warning" : "critical",
        title: "Google Ads data can't update",
        detail: adsStatusMessage(status, accounts[0].loginEmail),
        account: accounts.map(accountLabel).join(", "),
        subject: null,
        startedOn: synced[0] ?? today,
        lastSeenOn: today,
        link: { kind: "path", path: SETUP_PATHS["Google Ads"], label: "Open setup" },
      })
    );
  }

  // Ads data the nightly update hasn't refreshed in a day and a half.
  const hoursSince = (iso: string | null) => (iso ? (input.now.getTime() - Date.parse(iso)) / 3_600_000 : NaN);
  const ok = input.ads.filter((a) => a.status === "ok");
  const stale = ok.filter((a) => a.lastSyncedAt && hoursSince(a.lastSyncedAt) > STALE_HOURS);
  const never = ok.filter((a) => !a.lastSyncedAt && hoursSince(a.createdAt) > STALE_HOURS);
  if (stale.length || never.length) {
    const oldest = stale.map((a) => a.lastSyncedAt!.slice(0, 10)).sort()[0];
    const parts = [
      stale.length ? `${list(stale.map(accountLabel))} ${stale.length === 1 ? "was" : "were"} last updated ${shortDate(oldest)}.` : "",
      never.length ? `${list(never.map(accountLabel))} ${never.length === 1 ? "hasn't" : "haven't"} loaded yet.` : "",
      "The update normally runs every night. An admin can use Sync now on Integrations > Google Ads.",
    ];
    out.push(
      connection("connection_ads_stale", "all", {
        platform: "google_ads",
        severity: "warning",
        title: "Google Ads data is out of date",
        detail: parts.filter(Boolean).join(" "),
        account: [...stale, ...never].map(accountLabel).join(", "),
        subject: null,
        startedOn: oldest ?? today,
        lastSeenOn: today,
        link: { kind: "path", path: SETUP_PATHS["Google Ads"], label: "Open setup" },
      })
    );
  }
  return out;
}
