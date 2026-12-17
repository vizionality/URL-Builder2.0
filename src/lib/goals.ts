// Monthly goals per client and how each one is pacing: which goals a month
// uses (they carry over until someone changes them), checking the editor's
// input, and each goal's month-end projection and status. Pure and
// unit-tested; lib/goals-progress.ts gathers the daily numbers.
import { addDays, daysBetween, weekdayOf } from "@/lib/dates";
import { formatMoney } from "@/lib/google-ads-report";
import { bucketLabel } from "@/lib/report";

export const GOAL_METRICS = ["leads", "sessions", "adsSpend", "adsCpl", "raised", "newDonors", "formSubmissions", "newSupporters"] as const;
export type GoalMetric = (typeof GOAL_METRICS)[number];
// The donation goals are optional: goals saved before them have none.
export type DonationGoal = "raised" | "newDonors" | "formSubmissions" | "newSupporters";
export type GoalValues = Record<Exclude<GoalMetric, DonationGoal>, number | null> & Partial<Record<DonationGoal, number | null>>;

export const NO_GOALS: GoalValues = {
  leads: null,
  sessions: null,
  adsSpend: null,
  adsCpl: null,
  raised: null,
  newDonors: null,
  formSubmissions: null,
  newSupporters: null,
};

// A saved row: the goals from `month` ("YYYY-MM") on.
export type GoalRow = GoalValues & {
  month: string;
  // The currency of the money goals (the client's Google Ads accounts' when saved).
  currency: string | null;
  // The raised goal's currency (most of the client's donations' when saved).
  donationsCurrency?: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
};

// Where each goal's numbers come from. Donation goals are for nonprofit clients.
export type GoalSource = "ga4" | "ads" | "donations" | "forms";

export const GOAL_INFO: Record<GoalMetric, { label: string; short: string; money: boolean; hint: string; source: GoalSource }> = {
  leads: { label: "Leads", short: "Leads", money: false, hint: "GA4 key events in the month.", source: "ga4" },
  sessions: { label: "Sessions", short: "Sessions", money: false, hint: "GA4 sessions in the month.", source: "ga4" },
  adsSpend: { label: "Google Ads spend", short: "Ads spend", money: true, hint: "Spend in the client's Google Ads accounts in the month.", source: "ads" },
  adsCpl: {
    label: "Google Ads cost per lead",
    short: "Cost per lead",
    money: true,
    hint: "Google Ads spend divided by Google Ads conversions. Lower is better.",
    source: "ads",
  },
  raised: { label: "Donations raised", short: "Raised", money: true, hint: "What donors gave in the month (Donations, days in UTC).", source: "donations" },
  newDonors: {
    label: "New donors",
    short: "New donors",
    money: false,
    hint: "Donors whose first donation to the organization came in the month.",
    source: "donations",
  },
  formSubmissions: {
    label: "Form submissions",
    short: "Submissions",
    money: false,
    hint: "Petitions, sign-ups and other forms from the client's CRM in the month (Form submissions, days in UTC).",
    source: "forms",
  },
  newSupporters: {
    label: "New supporters from forms",
    short: "New supporters",
    money: false,
    hint: "Supporters whose record was created the day they submitted a form in the month.",
    source: "forms",
  },
};

// ---------- Months ("YYYY-MM") ----------

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isMonth(v: unknown): v is string {
  return typeof v === "string" && MONTH_RE.test(v);
}

// The month of a "YYYY-MM-DD" date.
export function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

export function addMonths(month: string, n: number): string {
  const i = monthIndex(month) + n;
  return `${String(Math.floor(i / 12)).padStart(4, "0")}-${String((i % 12) + 1).padStart(2, "0")}`;
}

// Months from a to b (b - a).
export function monthsBetween(a: string, b: string): number {
  return monthIndex(b) - monthIndex(a);
}

export function firstDay(month: string): string {
  return `${month}-01`;
}

export function lastDay(month: string): string {
  return addDays(firstDay(addMonths(month, 1)), -1);
}

export function daysIn(month: string): number {
  return daysBetween(firstDay(month), lastDay(month)) + 1;
}

// "December 2026"
export function monthLabel(month: string): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

// "Dec 12"
export function dayLabel(iso: string): string {
  return bucketLabel(iso, "day");
}

// Goals can be set and viewed from 3 years before the current month to a year
// after it. The server allows a month of `slack` either side: its UTC month
// can be a month off the client's.
export const MONTHS_BACK = 36;
export const MONTHS_AHEAD = 12;

export function monthInRange(month: string, current: string, slack = 0): boolean {
  const n = monthsBetween(current, month);
  return n >= -MONTHS_BACK - slack && n <= MONTHS_AHEAD + slack;
}

// ---------- Which goals a month uses ----------

export function hasGoals(v: GoalValues | null | undefined): v is GoalValues {
  return v != null && GOAL_METRICS.some((m) => v[m] != null);
}

// The row in effect for `month`: the latest one at or before it. A row with
// no goals in it ended the ones before.
export function goalsFor(rows: GoalRow[], month: string): GoalRow | null {
  let best: GoalRow | null = null;
  for (const r of rows) if (r.month <= month && (!best || r.month > best.month)) best = r;
  return best;
}

export function valuesOf(row: GoalRow | null): GoalValues {
  return row
    ? {
        leads: row.leads,
        sessions: row.sessions,
        adsSpend: row.adsSpend,
        adsCpl: row.adsCpl,
        raised: row.raised ?? null,
        newDonors: row.newDonors ?? null,
        formSubmissions: row.formSubmissions ?? null,
        newSupporters: row.newSupporters ?? null,
      }
    : { ...NO_GOALS };
}

// The goals that may be in effect "this month" when it's `month` in UTC:
// near a month's end, the client's own time zone can be a month either side.
export function goalsAround(rows: GoalRow[], month: string): GoalValues[] {
  return [addMonths(month, -1), month, addMonths(month, 1)].map((m) => valuesOf(goalsFor(rows, m)));
}

// ---------- The editor's input ----------

export const MAX_GOAL = 1_000_000_000_000;

export type GoalInput = { month: string; values: GoalValues };

// A month in range (of the server's UTC month, with a month of slack), and
// each goal empty (none) or a number above 0: leads and sessions whole, money
// rounded to cents.
export function parseGoalInput(body: Record<string, unknown>, current: string): GoalInput | { error: string } {
  const month = body.month;
  if (!isMonth(month) || !monthInRange(month, current, 1)) {
    return { error: "Pick a month from 3 years back to a year ahead." };
  }
  const values: GoalValues = { ...NO_GOALS };
  for (const metric of GOAL_METRICS) {
    const raw = body[metric];
    if (raw == null) continue;
    const info = GOAL_INFO[metric];
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0 || raw > MAX_GOAL) {
      return { error: `${info.label} needs a number above 0, or leave it empty.` };
    }
    if (info.money) {
      const cents = Math.round(raw * 100) / 100;
      if (cents <= 0) return { error: `${info.label} needs an amount of at least 0.01.` };
      values[metric] = cents;
    } else {
      if (!Number.isInteger(raw)) return { error: `${info.label} needs a whole number.` };
      values[metric] = raw;
    }
  }
  return { month, values };
}

// ---------- Pacing ----------

// Below this many complete days, a projection shows without its color.
export const EARLY_DAYS = 7;
// The weeks before the month that a projection's weekday shape comes from.
export const HISTORY_DAYS = 56;
// The least history (from its first usable day) that's used at all.
export const MIN_HISTORY_DAYS = 28;

export type PaceOptions = {
  // How strongly an early projection leans on the weeks before the month: a
  // pseudo-count in the series' own units, capped at a week of them. 0: none
  // (spend follows budgets, which often change when a month starts).
  prior: number;
  // The history total needed before weekdays get their own levels (else every
  // day counts the same).
  minWeekdayTotal: number;
  // The first day the history may use: before it the source has no data
  // (not zeros). Default: the whole HISTORY_DAYS window.
  historyFrom?: string | null;
};

export type SeriesPace = {
  // The month's total over its complete days.
  actual: number;
  // The month's projected total (its actual total once it's over). Null
  // before its first complete day.
  projected: number | null;
  // Complete days counted.
  days: number;
  daysInMonth: number;
  // Every day of the month is complete.
  final: boolean;
  // In progress with fewer than EARLY_DAYS complete days.
  early: boolean;
};

// Each weekday's average over the HISTORY_DAYS before `start` (from
// `historyFrom`), or null with less than MIN_HISTORY_DAYS of it.
function weekdayLevels(
  at: (d: string) => number,
  start: string,
  o: PaceOptions
): { levels: number[]; daily: number } | null {
  let from = addDays(start, -HISTORY_DAYS);
  if (o.historyFrom && o.historyFrom > from) from = o.historyFrom;
  const days = daysBetween(from, start);
  if (days < MIN_HISTORY_DAYS) return null;
  const sums = [0, 0, 0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0, 0, 0];
  let total = 0;
  for (let d = from; d < start; d = addDays(d, 1)) {
    const v = at(d);
    const w = weekdayOf(d);
    sums[w] += v;
    counts[w] += 1;
    total += v;
  }
  const daily = total / days;
  const levels = total >= o.minWeekdayTotal && total > 0 ? sums.map((s, i) => s / counts[i]) : sums.map(() => daily);
  return { levels, daily };
}

// The month's total so far and where it's heading, from daily values
// (missing dates are 0) through `through`, the last complete day. The
// projection adds the month's remaining days at this month's pace measured
// against the 8 weeks before it, weekday by weekday; while the month has
// little data, that pace leans on those weeks (`prior`). Without 4 weeks of
// history: a plain run rate.
export function paceSeries(values: Map<string, number>, month: string, through: string, o: PaceOptions): SeriesPace {
  const start = firstDay(month);
  const end = lastDay(month);
  const daysInMonth = daysIn(month);
  const at = (d: string) => {
    const v = values.get(d);
    return v != null && Number.isFinite(v) ? v : 0;
  };
  const last = through < end ? through : end;
  if (last < start) return { actual: 0, projected: null, days: 0, daysInMonth, final: false, early: false };
  let actual = 0;
  for (let d = start; d <= last; d = addDays(d, 1)) actual += at(d);
  const days = daysBetween(start, last) + 1;
  if (last >= end) return { actual, projected: actual, days, daysInMonth, final: true, early: false };

  const early = days < EARLY_DAYS;
  const runRate = { actual, projected: (actual * daysInMonth) / days, days, daysInMonth, final: false, early };
  const h = weekdayLevels(at, start, o);
  if (!h) return runRate;
  let done = 0;
  let rest = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (d <= last) done += h.levels[weekdayOf(d)];
    else rest += h.levels[weekdayOf(d)];
  }
  const prior = Math.max(0, Math.min(o.prior, 7 * h.daily));
  if (done + prior <= 0) return runRate;
  const pace = (actual + prior) / (done + prior);
  return { actual, projected: actual + pace * rest, days, daysInMonth, final: false, early };
}

// ---------- Each goal's line ----------

export type Tone = "good" | "warn" | "bad" | "neutral";

export type GoalStatus =
  // Leads and sessions, during the month.
  | "on_track"
  | "slightly_behind"
  | "behind"
  // Leads, sessions and cost per lead, once the month is over.
  | "met"
  | "missed"
  // Spend, during and after the month.
  | "on_budget"
  | "over_budget"
  | "under_budget"
  // Cost per lead, during the month.
  | "on_target"
  | "slightly_above"
  | "above_target"
  | "no_conversions"
  // Any goal.
  | "upcoming"
  | "starting"
  | "unavailable";

export const STATUS_LABEL: Record<GoalStatus, string> = {
  on_track: "On track",
  slightly_behind: "Slightly behind",
  behind: "Behind",
  met: "Met",
  missed: "Missed",
  on_budget: "On budget",
  over_budget: "Over budget",
  under_budget: "Under budget",
  on_target: "On target",
  slightly_above: "Slightly above",
  above_target: "Above target",
  no_conversions: "No conversions yet",
  upcoming: "Not started",
  starting: "Starting",
  unavailable: "Not available",
};

// Leads and sessions: 90% of the goal or more is only slightly behind.
export const CLOSE = 0.9;
// Spend within 10% of the budget is on budget.
export const BUDGET_BAND = 0.1;
// Cost per lead up to 15% above the target is only slightly above.
export const CPL_CLOSE = 1.15;

// Why a goal can't be measured, so the client's view can say it in its own
// words (`clientGoalNote`): its source isn't set up, is still syncing, failed,
// or has no data for this month.
export type GoalReason = "setup" | "waiting" | "error" | "unavailable";

export type GoalLine = {
  metric: GoalMetric;
  target: number;
  // So far, or the month's total once it's over. Cost per lead: spend
  // divided by conversions (null without conversions).
  actual: number | null;
  // The month's projected total while it's in progress.
  projected: number | null;
  // Projected (or final) as a share of the target; cost per lead: actual
  // over the target (above 1 is worse).
  pct: number | null;
  status: GoalStatus;
  // The status's color: neutral while early, whatever the status.
  tone: Tone;
  early: boolean;
  // The last complete day counted, and how many of the month's days that is.
  through: string | null;
  days: number;
  daysInMonth: number;
  // Why it can't be measured (unavailable), in the team's words, and the kind
  // of reason.
  note: string | null;
  reason?: GoalReason;
  // Cost per lead's parts.
  spend?: number;
  conversions?: number;
  // A money goal's own currency when it isn't the Google Ads one (raised).
  currency?: string | null;
};

const TONE: Record<GoalStatus, Tone> = {
  on_track: "good",
  slightly_behind: "warn",
  behind: "bad",
  met: "good",
  missed: "bad",
  on_budget: "good",
  over_budget: "bad",
  under_budget: "warn",
  on_target: "good",
  slightly_above: "warn",
  above_target: "bad",
  no_conversions: "neutral",
  upcoming: "neutral",
  starting: "neutral",
  unavailable: "neutral",
};

function base(metric: GoalMetric, target: number, p: SeriesPace | null, through: string | null) {
  return {
    metric,
    target,
    through,
    days: p?.days ?? 0,
    daysInMonth: p?.daysInMonth ?? 0,
    early: p?.early ?? false,
    note: null,
  };
}

function starting(metric: GoalMetric, target: number, p: SeriesPace, through: string | null): GoalLine {
  return { ...base(metric, target, p, through), actual: p.actual, projected: null, pct: null, status: "starting", tone: "neutral" };
}

// A share as it's shown (a whole percent): statuses go by it, so "100%" is
// never "slightly behind".
const asShown = (pct: number) => Math.round(pct * 100) / 100;

// Leads and sessions: the projection (or the month's total) against the goal.
export function countLine(metric: GoalMetric, target: number, p: SeriesPace, through: string | null): GoalLine {
  if (p.projected == null) return starting(metric, target, p, through);
  const pct = p.projected / target;
  const r = asShown(pct);
  if (p.final) {
    const status = r >= 1 ? "met" : "missed";
    const tone = status === "met" ? "good" : r >= CLOSE ? "warn" : "bad";
    return { ...base(metric, target, p, through), actual: p.actual, projected: null, pct, status, tone };
  }
  const status = r >= 1 ? "on_track" : r >= CLOSE ? "slightly_behind" : "behind";
  return { ...base(metric, target, p, through), actual: p.actual, projected: p.projected, pct, status, tone: p.early ? "neutral" : TONE[status] };
}

// Spend: within 10% of the budget either way; over is worse than under.
export function spendLine(target: number, p: SeriesPace, through: string | null): GoalLine {
  if (p.projected == null) return starting("adsSpend", target, p, through);
  const pct = p.projected / target;
  const r = asShown(pct);
  const status = r > 1 + BUDGET_BAND ? "over_budget" : r < 1 - BUDGET_BAND ? "under_budget" : "on_budget";
  return {
    ...base("adsSpend", target, p, through),
    actual: p.actual,
    projected: p.final ? null : p.projected,
    pct,
    status,
    tone: p.early ? "neutral" : TONE[status],
  };
}

// Cost per lead: the month's spend over its conversions so far (projecting
// both by the same pace leaves the ratio as it is). Lower is better.
export function cplLine(target: number, spend: SeriesPace, conversions: SeriesPace, through: string | null): GoalLine {
  if (spend.projected == null) return starting("adsCpl", target, spend, through);
  const parts = { spend: spend.actual, conversions: conversions.actual };
  const b = { ...base("adsCpl", target, spend, through), projected: null, ...parts };
  if (!(conversions.actual > 0)) {
    // A month that spent and ended without a conversion missed it. During
    // the month, having spent a lead's worth already is behind.
    if (spend.final && spend.actual > 0) return { ...b, actual: null, pct: null, status: "missed", tone: "bad" };
    const tone: Tone = spend.actual >= target && !spend.early ? "bad" : "neutral";
    return { ...b, actual: null, pct: null, status: "no_conversions", tone };
  }
  const actual = spend.actual / conversions.actual;
  const pct = actual / target;
  const r = asShown(pct);
  if (spend.final) {
    const status = r <= 1 ? "met" : "missed";
    const tone = status === "met" ? "good" : r <= CPL_CLOSE ? "warn" : "bad";
    return { ...b, actual, pct, status, tone };
  }
  const status = r <= 1 ? "on_target" : r <= CPL_CLOSE ? "slightly_above" : "above_target";
  return { ...b, actual, pct, status, tone: spend.early ? "neutral" : TONE[status] };
}

export function upcomingLine(metric: GoalMetric, target: number): GoalLine {
  return { ...base(metric, target, null, null), actual: null, projected: null, pct: null, status: "upcoming", tone: "neutral" };
}

export function unavailableLine(metric: GoalMetric, target: number, note: string, reason: GoalReason): GoalLine {
  return { ...base(metric, target, null, null), actual: null, projected: null, pct: null, status: "unavailable", tone: "neutral", note, reason };
}

// What the client reads when a goal can't be measured (a portal link or a
// printed report): a plain line in place of the team's setup steps.
const SOURCE_DATA: Record<GoalSource, string> = {
  ga4: "Website traffic data",
  ads: "Google Ads data",
  donations: "Donation data",
  forms: "Form submission data",
};

export function clientGoalNote(l: Pick<GoalLine, "metric" | "reason">): string {
  const what = SOURCE_DATA[GOAL_INFO[l.metric].source];
  switch (l.reason) {
    case "waiting":
      return `${what} isn't ready yet.`;
    case "error":
      return `${what} couldn't load.`;
    case "unavailable":
      return `${what} isn't available for this month.`;
    default:
      return `${what} isn't part of this report, so this goal isn't tracked here.`;
  }
}

// The lines as the client reads them.
export function clientGoalLines(lines: GoalLine[]): GoalLine[] {
  return lines.map((l) => (l.status === "unavailable" ? { ...l, note: clientGoalNote(l) } : l));
}

// ---------- A month's lines from the daily numbers ----------

export type Unavailable = { note: string; reason: GoalReason };

// GA4 by day (the property's dates), complete through `through`.
export type Ga4Days = {
  through: string;
  // The first day with any sessions: before it the property had no data.
  historyFrom: string | null;
  sessions: Map<string, number>;
  leads: Map<string, number>;
};

// The synced Google Ads rows by day (the accounts' dates), complete through `through`.
export type AdsDays = {
  through: string;
  // The first day every account has synced data for.
  dataStart: string | null;
  // The first day with any spend (or dataStart).
  historyFrom: string | null;
  spend: Map<string, number>;
  conversions: Map<string, number>;
};

// Donations come in bursts (a campaign email, a giving day), so they pace at
// the month's own rate against the weeks before, every day counting the same.
export type DonationDays = {
  // Days in UTC, complete through yesterday.
  through: string;
  // The first day with any donation: before it the client had none recorded.
  historyFrom: string | null;
  raised: Map<string, number>;
  newDonors: Map<string, number>;
  // The currency `raised` counts.
  currency: string | null;
};

// Form submissions by day (UTC), complete through yesterday.
export type FormDays = {
  through: string;
  historyFrom: string | null;
  formSubmissions: Map<string, number>;
  newSupporters: Map<string, number>;
};

export const DONATION_PACE: Omit<PaceOptions, "historyFrom"> = { prior: 0, minWeekdayTotal: Number.POSITIVE_INFINITY };

export const COUNT_PACE: Omit<PaceOptions, "historyFrom"> = { prior: 10, minWeekdayTotal: 280 };
export const SPEND_PACE: Omit<PaceOptions, "historyFrom"> = { prior: 0, minWeekdayTotal: 0 };

// One line per goal set for `month`, in GOAL_METRICS order. `today` is the
// first day that isn't complete: a month starting after it hasn't begun.
export function goalLines(
  goals: GoalValues,
  month: string,
  today: string,
  ga4: Ga4Days | Unavailable | null,
  ads: AdsDays | Unavailable | null,
  donations: DonationDays | Unavailable | null = null,
  forms: FormDays | Unavailable | null = null
): GoalLine[] {
  const lines: GoalLine[] = [];
  const upcoming = firstDay(month) > today;
  for (const metric of GOAL_METRICS) {
    const target = goals[metric];
    if (target == null) continue;
    if (upcoming) {
      lines.push(upcomingLine(metric, target));
      continue;
    }
    if (metric === "leads" || metric === "sessions") {
      if (!ga4) lines.push(unavailableLine(metric, target, "GA4 data couldn't load.", "error"));
      else if ("note" in ga4) lines.push(unavailableLine(metric, target, ga4.note, ga4.reason));
      else {
        const p = paceSeries(ga4[metric], month, ga4.through, { ...COUNT_PACE, historyFrom: ga4.historyFrom });
        lines.push(countLine(metric, target, p, ga4.through));
      }
      continue;
    }
    if (metric === "formSubmissions" || metric === "newSupporters") {
      if (!forms) lines.push(unavailableLine(metric, target, "Form submissions couldn't load.", "error"));
      else if ("note" in forms) lines.push(unavailableLine(metric, target, forms.note, forms.reason));
      else lines.push(countLine(metric, target, paceSeries(forms[metric], month, forms.through, { ...DONATION_PACE, historyFrom: forms.historyFrom }), forms.through));
      continue;
    }
    if (metric === "raised" || metric === "newDonors") {
      if (!donations) lines.push(unavailableLine(metric, target, "Donations couldn't load.", "error"));
      else if ("note" in donations) lines.push(unavailableLine(metric, target, donations.note, donations.reason));
      else {
        const p = paceSeries(donations[metric], month, donations.through, { ...DONATION_PACE, historyFrom: donations.historyFrom });
        const line = countLine(metric, target, p, donations.through);
        lines.push(metric === "raised" ? { ...line, currency: donations.currency } : line);
      }
      continue;
    }
    if (!ads) lines.push(unavailableLine(metric, target, "Google Ads data couldn't load.", "error"));
    else if ("note" in ads) lines.push(unavailableLine(metric, target, ads.note, ads.reason));
    else if (ads.dataStart && ads.dataStart > firstDay(month)) {
      lines.push(unavailableLine(metric, target, `The synced Google Ads data starts ${dayLabel(ads.dataStart)}.`, "unavailable"));
    } else if (ads.through < firstDay(month) && today > addDays(firstDay(month), 2)) {
      // The syncs stopped before the month began (a new month waits a day or two for its first).
      lines.push(unavailableLine(metric, target, `The synced Google Ads data runs through ${dayLabel(ads.through)}.`, "unavailable"));
    } else {
      const spend = paceSeries(ads.spend, month, ads.through, { ...SPEND_PACE, historyFrom: ads.historyFrom });
      if (metric === "adsSpend") lines.push(spendLine(target, spend, ads.through));
      else lines.push(cplLine(target, spend, paceSeries(ads.conversions, month, ads.through, SPEND_PACE), ads.through));
    }
  }
  return lines;
}

// The first day in [from, to] with a value above 0, or null.
export function firstWithData(values: Map<string, number>, from: string, to: string): string | null {
  let first: string | null = null;
  for (const [d, v] of values) if (v > 0 && d >= from && d <= to && (!first || d < first)) first = d;
  return first;
}

// ---------- Words ----------

const IN_PROGRESS = new Set<GoalStatus>([
  "on_track",
  "slightly_behind",
  "behind",
  "on_budget",
  "over_budget",
  "under_budget",
  "on_target",
  "slightly_above",
  "above_target",
]);

// The status in words; a projection with under a week behind it says so instead.
export function statusLabel(l: GoalLine): string {
  return l.early && IN_PROGRESS.has(l.status) ? "Early estimate" : STATUS_LABEL[l.status];
}

export function formatGoal(metric: GoalMetric, v: number, currency: string | null): string {
  return GOAL_INFO[metric].money ? formatMoney(v, currency, "text") : Math.round(v).toLocaleString("en-US");
}

const percent = (p: number) => `${Math.round(p * 100)}%`;
const conversionCount = (n: number) => {
  const v = Number(n.toFixed(1));
  return `${v.toLocaleString("en-US")} conversion${v === 1 ? "" : "s"}`;
};

// A line as words: the big number (`value`) and what it's out of (`sub`),
// a sentence on where it's heading (`detail`) and a short form of it
// (`short`; none when the goal can't be measured: the detail says why).
export function goalText(
  l: GoalLine,
  month: string,
  currency: string | null
): { value: string; sub: string; detail: string; short: string } {
  const fmt = (v: number) => formatGoal(l.metric, v, l.currency !== undefined ? l.currency : currency);
  const target = fmt(l.target);
  const goalWord = l.metric === "adsSpend" ? "budget" : l.metric === "adsCpl" ? "target per lead" : "goal";
  if (l.status === "upcoming") {
    const starts = `Starts ${dayLabel(firstDay(month))}`;
    return { value: target, sub: goalWord, detail: starts, short: starts.toLowerCase() };
  }
  if (l.status === "starting") {
    return { value: target, sub: goalWord, detail: "Pacing starts after the month's first full day.", short: "starts tomorrow" };
  }
  if (l.status === "unavailable") return { value: target, sub: goalWord, detail: l.note ?? "", short: "" };

  const end = dayLabel(lastDay(month));
  if (l.metric === "adsCpl") {
    const sub = `per lead, target ${target}`;
    if (l.actual == null) {
      const spent = `${fmt(l.spend ?? 0)} spent`;
      return { value: "None yet", sub, detail: `${spent} without a conversion.`, short: spent };
    }
    const r = Math.round((l.pct ?? 0) * 100);
    const off = r < 100 ? `${100 - r}% below the target` : r > 100 ? `${r - 100}% above the target` : "Right at the target";
    return { value: fmt(l.actual), sub, detail: `${off} (${conversionCount(l.conversions ?? 0)}).`, short: off };
  }
  const value = fmt(l.actual ?? 0);
  const pct = percent(l.pct ?? 0);
  if (l.metric === "adsSpend") {
    if (l.projected == null) return { value, sub: `of ${target}`, detail: `Spent ${pct} of the budget.`, short: `${pct} of the budget` };
    return {
      value,
      sub: `of ${target}`,
      detail: `On track to spend ${pct} of the budget (${fmt(l.projected)} by ${end}).`,
      short: `on track to spend ${pct}`,
    };
  }
  if (l.projected == null) return { value, sub: `of ${target}`, detail: `${pct} of the goal.`, short: `${pct} of the goal` };
  return {
    value,
    sub: `of ${target}`,
    detail: `On track for ${pct} of the goal (${fmt(l.projected)} by ${end}).`,
    short: `on track for ${pct}`,
  };
}

// ---------- What the routes send ----------

// A month's goals and how they're pacing.
export type GoalsView = {
  month: string;
  // This month, in the client's time zone (its GA4 property's, else its
  // Google Ads accounts', else UTC).
  current: string;
  // The goals in effect for `month` (all empty: none), the month they were
  // saved for (earlier: carried over) and who saved them when.
  goals: GoalValues;
  setIn: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  // The money goals' currency.
  currency: string | null;
  lines: GoalLine[];
  // A nonprofit client: the donation goals can be set.
  nonprofit?: boolean;
};

// What the editor needs for a month: the goals in effect and the currency
// money goals save in.
export type GoalsEdit = {
  month: string;
  current: string;
  goals: GoalValues;
  setIn: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  saveCurrency: string | null;
  // The currency the raised goal saves in, and whether the client is a
  // nonprofit (only nonprofits get the donation goals).
  donationsCurrency?: string | null;
  nonprofit?: boolean;
};
