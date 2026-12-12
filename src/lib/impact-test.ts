// Impact Tests: compare 2 to 6 images that ran over the same dates. Pure, no
// I/O, unit-tested.
//
// Each metric is a rate: clicks per impression, conversions per click,
// conversions per unit of spend (shown as cost per conversion), engaged
// sessions or key events per GA4 session. Only the days every image ran are
// compared. A winner is named only when the leader beats every other image
// with 95% confidence across all pairs of images (Holm), after 7+ days together
// and enough expected events, with day-to-day swings beyond chance taken into
// account. Otherwise the test says roughly how much longer it needs at the
// current pace.
import { wilsonInterval } from "@/lib/indicators/wilson";
import {
  CHANNEL_LABEL,
  PLACEMENT_LABEL,
  placementOf,
  type MediaStatus,
  type Placement,
  type StoredImageDaily,
  type UploadChannel,
  type UploadStatus,
} from "@/lib/media-library";

export const MIN_IMAGES = 2;
export const MAX_IMAGES = 6;
// Each image's letter in a test, in the order they were picked.
export const TEST_LETTERS = "ABCDEF";
// Days the images must run together before any verdict: a full week, so
// weekdays and weekends both count.
export const MIN_DAYS = 7;
// Events each image should have at the group's average rate before testing
// (the normal approximation behind the test needs them).
export const MIN_EXPECTED = 5;
// 95% confidence, across every pair of images.
export const ALPHA = 0.05;
// The chance of a clear result after the extra days, for "how much longer".
export const POWER = 0.8;
// A gap that would take longer than this to confirm is too small to matter.
export const MAX_MORE_DAYS = 180;

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const clamp01 = (p: number) => Math.min(1, Math.max(0, p));

// ---------- The normal distribution ----------

// The complementary error function (Numerical Recipes' erfcc: relative error
// under 1.2e-7 everywhere).
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
    );
  return x >= 0 ? r : 2 - r;
}

// The two-sided p-value of a z statistic.
export function twoSidedP(z: number): number {
  return Math.min(1, erfc(Math.abs(z) / Math.SQRT2));
}

// The standard normal quantile for 0 < p < 1 (Acklam's algorithm: relative
// error under 1.2e-9).
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) return p <= 0 ? -Infinity : Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const tail = (q: number) =>
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

// Holm's step-down procedure: which hypotheses to reject so the chance of any
// false rejection stays at most alpha.
export function holmRejects(pValues: number[], alpha = ALPHA): boolean[] {
  const order = pValues.map((p, i) => ({ p, i })).sort((x, y) => x.p - y.p);
  const out = pValues.map(() => false);
  for (let r = 0; r < order.length; r++) {
    if (!(order[r].p <= alpha / (order.length - r))) break;
    out[order[r].i] = true;
  }
  return out;
}

// ---------- Which images ----------

export type TestKind = "google" | "upload";

const GOOGLE_KEY = /^g:\d{1,20}:\d{1,20}$/;
const UPLOAD_KEY = /^u:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function testKindOf(key: string): TestKind | null {
  if (GOOGLE_KEY.test(key)) return "google";
  if (UPLOAD_KEY.test(key)) return "upload";
  return null;
}

// Why these images can't be compared, or null when they can.
export function compareProblem(keys: string[]): string | null {
  if (keys.length < MIN_IMAGES) return "Pick at least 2 images.";
  if (keys.length > MAX_IMAGES) return "Pick at most 6 images.";
  const kinds = new Set(keys.map(testKindOf));
  if (kinds.has(null)) return "Some of these images can't be found.";
  if (kinds.size > 1) return "Compare Google Ads images with each other, or uploads with uploads.";
  return null;
}

// "g:123:456,g:123:789" -> 2 to 6 distinct images of one kind.
export function parseTestItems(raw: string | null): { kind: TestKind; keys: string[] } | { error: string } {
  const keys = [
    ...new Set(
      (raw ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
  const problem = compareProblem(keys);
  if (problem) return { error: problem };
  return { kind: testKindOf(keys[0])!, keys };
}

// ---------- Daily results ----------

// A Google Ads image's results on one day in one placement (cost in the
// account's currency).
export type AdRow = { date: string; placement: Placement; impressions: number; clicks: number; cost: number; conversions: number };
export type AdDay = { date: string; impressions: number; clicks: number; cost: number; conversions: number };
// An upload's GA4 results on one day, from links tagged with its utm_content.
export type SessionDay = { date: string; sessions: number; engagedSessions: number; keyEvents: number };

// Stored rows of one image (any source, campaign and field type) to one row
// per day and placement.
export function adRows(daily: StoredImageDaily[]): AdRow[] {
  const map = new Map<string, AdRow & { micros: number }>();
  for (const r of daily) {
    const date = String(r.date).slice(0, 10);
    const placement = placementOf(r.source, r.channel_type);
    const key = `${date}|${placement}`;
    let row = map.get(key);
    if (!row) {
      row = { date, placement, impressions: 0, clicks: 0, cost: 0, conversions: 0, micros: 0 };
      map.set(key, row);
    }
    row.impressions += num(r.impressions);
    row.clicks += num(r.clicks);
    row.micros += num(r.cost_micros);
    row.conversions += num(r.conversions);
  }
  return [...map.values()]
    .map(({ micros, ...row }) => ({ ...row, cost: micros / 1_000_000 }))
    .sort((x, y) => x.date.localeCompare(y.date) || x.placement.localeCompare(y.placement));
}

// One placement's days, or every placement's ("") summed by day.
export function adDays(rows: AdRow[], placement: Placement | "" = ""): AdDay[] {
  const map = new Map<string, AdDay>();
  for (const r of rows) {
    if (placement && r.placement !== placement) continue;
    let day = map.get(r.date);
    if (!day) {
      day = { date: r.date, impressions: 0, clicks: 0, cost: 0, conversions: 0 };
      map.set(r.date, day);
    }
    day.impressions += r.impressions;
    day.clicks += r.clicks;
    day.cost += r.cost;
    day.conversions += r.conversions;
  }
  return [...map.values()].sort((x, y) => x.date.localeCompare(y.date));
}

// The placements an image had impressions in between start and end, most first.
export function placementsOf(rows: AdRow[], start: string, end: string): Placement[] {
  const totals = new Map<Placement, number>();
  for (const r of rows) {
    if (r.date < start || r.date > end || !(r.impressions > 0)) continue;
    totals.set(r.placement, (totals.get(r.placement) ?? 0) + r.impressions);
  }
  return [...totals.entries()].sort((x, y) => y[1] - x[1]).map(([p]) => p);
}

// ---------- What the test route returns ----------

export type TestGa4State = { state: "ok" | "not_connected" | "no_property" | "error"; message?: string };

// What GET /api/media/test returns for each image.
export type GoogleArm = {
  key: string;
  // False when it's no longer in one of the client's linked accounts.
  found: boolean;
  name: string;
  url: string | null;
  width: number | null;
  height: number | null;
  status: MediaStatus;
  role: "image" | "logo";
  account: { customerId: string; name: string | null; currencyCode: string | null } | null;
  rows: AdRow[];
};

export type UploadArm = {
  key: string;
  // False when the upload was deleted.
  found: boolean;
  name: string;
  thumbUrl: string | null;
  width: number | null;
  height: number | null;
  status: UploadStatus | null;
  channel: UploadChannel | null;
  campaign: string | null;
  utmContent: string | null;
  days: SessionDay[];
};

export type TestData =
  | { state: "setup"; migration: string }
  | { state: "ok"; kind: "google"; startDate: string; endDate: string; canEdit: boolean; dataStart: string | null; arms: GoogleArm[] }
  | { state: "ok"; kind: "upload"; startDate: string; endDate: string; canEdit: boolean; ga4: TestGa4State; arms: UploadArm[] };

// ---------- Metrics ----------

export type Exposure = "impressions" | "clicks" | "spend" | "sessions";

export type TestMetric<D> = {
  id: string;
  label: string;
  // binomial: a share that can't pass 100% (clicks of impressions); poisson: a
  // count per unit of exposure that can (conversions per click).
  model: "binomial" | "poisson";
  num: (d: D) => number;
  den: (d: D) => number;
  // What the count counts, for messages.
  events: string;
  exposure: Exposure;
  // Shown upside down (cost per conversion = spend / conversions): lower is better.
  inverse: boolean;
};

const CTR: TestMetric<AdDay> = {
  id: "ctr",
  label: "Click-through rate",
  model: "binomial",
  num: (d) => d.clicks,
  den: (d) => d.impressions,
  events: "clicks",
  exposure: "impressions",
  inverse: false,
};
const CONVERSION_RATE: TestMetric<AdDay> = {
  id: "conversionRate",
  label: "Conversion rate",
  model: "poisson",
  num: (d) => d.conversions,
  den: (d) => d.clicks,
  events: "conversions",
  exposure: "clicks",
  inverse: false,
};
const COST_PER_CONVERSION: TestMetric<AdDay> = {
  id: "costPerConversion",
  label: "Cost per conversion",
  model: "poisson",
  num: (d) => d.conversions,
  den: (d) => d.cost,
  events: "conversions",
  exposure: "spend",
  inverse: true,
};

// Cost per conversion only when every image's account uses the same currency.
export function adMetrics(sameCurrency: boolean): TestMetric<AdDay>[] {
  return sameCurrency ? [CTR, CONVERSION_RATE, COST_PER_CONVERSION] : [CTR, CONVERSION_RATE];
}

export const SESSION_METRICS: TestMetric<SessionDay>[] = [
  {
    id: "engagementRate",
    label: "Engagement rate",
    model: "binomial",
    num: (d) => d.engagedSessions,
    den: (d) => d.sessions,
    events: "engaged sessions",
    exposure: "sessions",
    inverse: false,
  },
  {
    id: "keyEventRate",
    label: "Key event rate",
    model: "poisson",
    num: (d) => d.keyEvents,
    den: (d) => d.sessions,
    events: "key events",
    exposure: "sessions",
    inverse: false,
  },
];

// ---------- The test ----------

export type ArmStat = {
  key: string;
  num: number;
  den: number;
  // The metric as shown (cost per conversion for inverse metrics); null without data.
  value: number | null;
  // Its 95% interval as shown; high null means no upper bound.
  low: number | null;
  high: number | null;
};

// winner: the leader beats every other image. keep_testing: not yet, see
// more. too_close: confirming the gap would take over MAX_MORE_DAYS.
// not_enough: fewer than MIN_DAYS together, too few expected events, or an
// image without exposure. no_data: no events (or exposure) at all.
export type MetricStatus = "winner" | "keep_testing" | "too_close" | "not_enough" | "no_data";

export type MetricResult = {
  id: string;
  label: string;
  events: string;
  exposure: Exposure;
  inverse: boolean;
  arms: ArmStat[];
  status: MetricStatus;
  reason: "days" | "events" | "exposure" | null;
  // Images short of the minimum (reason events or exposure).
  lacking: string[];
  // The image with the best rate so far.
  leader: string | null;
  // The next best.
  runnerUp: string | null;
  // Images clearly behind the leader (all the others when it's the winner).
  behind: string[];
  // The leader against the next best, as shown: +0.31 is 31% higher, -0.2 is
  // 20% lower (cost per conversion). Null when the next best has none.
  lift: number | null;
  // How much longer at the current pace: days, and the exposure (impressions,
  // clicks, spend or sessions) all the images would add in them.
  more: { days: number; exposure: number } | null;
  // Day-to-day variation beyond chance (1: none). Widens intervals and tests.
  dispersion: number;
};

export type TestResult = {
  state: "ok" | "too_few" | "no_overlap";
  // The days every compared image ran.
  window: { start: string; end: string; days: number } | null;
  // Images with results in the range, in the given order.
  compared: string[];
  // Images without any, left out.
  idle: string[];
  metrics: MetricResult[];
};

// One image on one day: events (y) and exposure (e).
export type Cell = { y: number; e: number };

function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`), last = Date.parse(`${end}T00:00:00Z`); t <= last; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

// Compares the images over the days all of them ran in [start, end] (from the
// latest first day with volume to the earliest last day).
export function runImpactTest<D extends { date: string }>(
  arms: { key: string; days: D[] }[],
  metrics: TestMetric<D>[],
  opts: { start: string; end: string; volume: (d: D) => number }
): TestResult {
  const spans = arms.map((a) => {
    let first: string | null = null;
    let last: string | null = null;
    for (const d of a.days) {
      if (d.date < opts.start || d.date > opts.end || !(opts.volume(d) > 0)) continue;
      if (!first || d.date < first) first = d.date;
      if (!last || d.date > last) last = d.date;
    }
    return { arm: a, first, last };
  });
  const ran = spans.filter((s) => s.first !== null);
  const compared = ran.map((s) => s.arm.key);
  const idle = spans.filter((s) => s.first === null).map((s) => s.arm.key);
  if (ran.length < MIN_IMAGES) return { state: "too_few", window: null, compared, idle, metrics: [] };
  const start = ran.reduce((m, s) => (s.first! > m ? s.first! : m), ran[0].first!);
  const end = ran.reduce((m, s) => (s.last! < m ? s.last! : m), ran[0].last!);
  if (start > end) return { state: "no_overlap", window: null, compared, idle, metrics: [] };

  const dates = datesBetween(start, end);
  const index = new Map(dates.map((d, i) => [d, i]));
  const results = metrics.map((m) => {
    const cells = ran.map((s) => {
      const row: Cell[] = dates.map(() => ({ y: 0, e: 0 }));
      for (const d of s.arm.days) {
        const i = index.get(d.date);
        if (i === undefined) continue;
        row[i].y += Math.max(0, num(m.num(d)));
        row[i].e += Math.max(0, num(m.den(d)));
      }
      return row;
    });
    return evaluate(m, compared, cells, dates.length);
  });
  return { state: "ok", window: { start, end, days: dates.length }, compared, idle, metrics: results };
}

// Day-to-day variation beyond chance: the Pearson statistic of an image x day
// fit (each image's rate times each day's level, fitted by iterative
// proportional fitting) over its degrees of freedom, at least 1. Swings that
// every image shares (weekends, a budget change) are the day's level and
// don't count; swings of one image against the others do.
export function dispersion(model: "binomial" | "poisson", cells: Cell[][]): number {
  const days = cells[0]?.length ?? 0;
  const armY = cells.map((row) => sum(row.map((c) => c.y)));
  const dayY = Array.from({ length: days }, (_, d) => sum(cells.map((row) => row[d].y)));
  const arms = armY.flatMap((y, i) => (y > 0 ? [i] : []));
  const daysOn = dayY.flatMap((y, d) => (y > 0 ? [d] : []));
  if (arms.length < 2 || daysOn.length < 2) return 1;

  const a = cells.map((row, i) => {
    const e = sum(row.map((c) => c.e));
    return e > 0 ? armY[i] / e : 0;
  });
  const b = new Array<number>(days).fill(0);
  for (let it = 0; it < 500; it++) {
    for (const d of daysOn) {
      let den = 0;
      for (const i of arms) den += cells[i][d].e * a[i];
      b[d] = den > 0 ? dayY[d] / den : 0;
    }
    let change = 0;
    for (const i of arms) {
      let den = 0;
      for (const d of daysOn) den += cells[i][d].e * b[d];
      const next = den > 0 ? armY[i] / den : 0;
      change = Math.max(change, Math.abs(next - a[i]) / (next || 1));
      a[i] = next;
    }
    if (change < 1e-12) break;
  }

  let x2 = 0;
  let used = 0;
  for (const i of arms) {
    for (const d of daysOn) {
      const { y, e } = cells[i][d];
      if (!(e > 0)) continue;
      const mu = e * a[i] * b[d];
      const v = model === "binomial" ? mu * (1 - Math.min(1, mu / e)) : mu;
      if (!(v > 0)) continue;
      x2 += (y - mu) ** 2 / v;
      used++;
    }
  }
  const df = used - arms.length - daysOn.length + 1;
  return df > 0 ? Math.max(1, x2 / df) : 1;
}

const variance = (model: "binomial" | "poisson", rate: number) => (model === "binomial" ? clamp01(rate) * (1 - clamp01(rate)) : rate);

// z for "these two rates are equal", from the pooled rate.
function zStat(model: "binomial" | "poisson", y1: number, e1: number, y2: number, e2: number, phi: number): number {
  const se = Math.sqrt(phi * variance(model, (y1 + y2) / (e1 + e2)) * (1 / e1 + 1 / e2));
  return se > 0 ? (y1 / e1 - y2 / e2) / se : 0;
}

// How many times today's data a clear result needs, keeping the same mix: the
// variance of the gap now over the variance at which the gap seen would be
// clear with POWER (both images keep running at their pace).
function dataFactor(model: "binomial" | "poisson", yL: number, eL: number, yJ: number, eJ: number, phi: number, z: number): number {
  const delta = yL / eL - yJ / eJ;
  if (!(delta > 0)) return Infinity;
  const now = phi * (variance(model, yL / eL) / eL + variance(model, yJ / eJ) / eJ);
  return now / (delta / z) ** 2;
}

// Days and exposure to go from `days` to `days * factor` at the same pace.
function moreAt(factor: number, days: number, exposure: number): { days: number; exposure: number } {
  const more = Math.max(1, Math.ceil(days * factor - 1e-9) - days);
  return { days: more, exposure: (exposure * more) / days };
}

function armStat(m: { model: "binomial" | "poisson"; inverse: boolean }, key: string, y: number, e: number, phi: number): ArmStat {
  if (!(e > 0)) return { key, num: y, den: e, value: null, low: null, high: null };
  const z = normalQuantile(0.975);
  let low: number;
  let high: number;
  if (m.model === "binomial") {
    // Wilson, on the effective sample (the counts shrunk by the dispersion).
    const w = wilsonInterval(Math.min(y, e) / phi, e / phi, z);
    low = w.lower;
    high = w.upper;
  } else {
    // The score interval for a Poisson rate.
    const c = y / phi;
    const mid = c + (z * z) / 2;
    const half = z * Math.sqrt(c + (z * z) / 4);
    low = Math.max(0, (mid - half) / (e / phi));
    high = (mid + half) / (e / phi);
  }
  const rate = y / e;
  if (!m.inverse) return { key, num: y, den: e, value: rate, low, high };
  return { key, num: y, den: e, value: y > 0 ? 1 / rate : null, low: high > 0 ? 1 / high : null, high: low > 0 ? 1 / low : null };
}

function evaluate<D>(m: TestMetric<D>, keys: string[], cells: Cell[][], days: number): MetricResult {
  const y = cells.map((row) => sum(row.map((c) => c.y)));
  const e = cells.map((row) => sum(row.map((c) => c.e)));
  const totalY = sum(y);
  const totalE = sum(e);
  const phi = totalY > 0 && totalE > 0 ? dispersion(m.model, cells) : 1;
  const base = {
    id: m.id,
    label: m.label,
    events: m.events,
    exposure: m.exposure,
    inverse: m.inverse,
    arms: keys.map((key, i) => armStat(m, key, y[i], e[i], phi)),
    dispersion: phi,
  };
  if (!(totalY > 0) || !(totalE > 0)) {
    return { ...base, status: "no_data", reason: null, lacking: [], leader: null, runnerUp: null, behind: [], lift: null, more: null };
  }

  // Higher is better for every rate tested (cost per conversion is tested as
  // conversions per unit of spend).
  const rates = y.map((v, i) => (e[i] > 0 ? v / e[i] : null));
  let leader = -1;
  let runner = -1;
  rates.forEach((r, i) => {
    if (r === null) return;
    if (leader < 0 || r > rates[leader]!) {
      runner = leader;
      leader = i;
    } else if (runner < 0 || r > rates[runner]!) {
      runner = i;
    }
  });
  const rL = leader >= 0 ? rates[leader]! : 0;
  const rR = runner >= 0 ? rates[runner]! : 0;
  const lift = runner >= 0 && rR > 0 ? (m.inverse ? rR / rL - 1 : rL / rR - 1) : null;
  const named = { leader: leader >= 0 ? keys[leader] : null, runnerUp: runner >= 0 ? keys[runner] : null, lift };

  const noExposure = keys.filter((_, i) => !(e[i] > 0));
  if (noExposure.length) {
    return { ...base, ...named, status: "not_enough", reason: "exposure", lacking: noExposure, behind: [], more: null };
  }

  // Each image needs MIN_EXPECTED events at the average rate (and, for a
  // share, MIN_EXPECTED without), and the test needs MIN_DAYS.
  const pooled = totalY / totalE;
  const scarce = m.model === "binomial" ? Math.min(clamp01(pooled), 1 - clamp01(pooled)) : pooled;
  const short = keys.filter((_, i) => e[i] * scarce < MIN_EXPECTED);
  if (days < MIN_DAYS || short.length) {
    let factor = days < MIN_DAYS ? MIN_DAYS / days : 1;
    for (let i = 0; i < keys.length; i++) {
      if (e[i] * scarce < MIN_EXPECTED) factor = Math.max(factor, scarce > 0 ? MIN_EXPECTED / (e[i] * scarce) : Infinity);
    }
    return {
      ...base,
      ...named,
      status: "not_enough",
      reason: days < MIN_DAYS ? "days" : "events",
      lacking: short,
      behind: [],
      more: Number.isFinite(factor) ? moreAt(factor, days, totalE) : null,
    };
  }

  // Every pair of images, so picking the leader after the fact can't inflate
  // the confidence.
  const pairs: { i: number; j: number; p: number }[] = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) pairs.push({ i, j, p: twoSidedP(zStat(m.model, y[i], e[i], y[j], e[j], phi)) });
  }
  const rejected = holmRejects(pairs.map((p) => p.p));
  const clear = (j: number) => pairs.some((p, n) => rejected[n] && ((p.i === leader && p.j === j) || (p.j === leader && p.i === j)));
  const behind = keys.filter((_, j) => j !== leader && clear(j));
  if (behind.length === keys.length - 1) return { ...base, ...named, status: "winner", reason: null, lacking: [], behind, more: null };

  // How long until the leader is clear of the rest: the slowest open pair, at
  // the confidence a single pair needs among all pairs.
  const z = normalQuantile(1 - ALPHA / (2 * pairs.length)) + normalQuantile(POWER);
  let factor = 0;
  for (let j = 0; j < keys.length; j++) {
    if (j === leader || clear(j)) continue;
    factor = Math.max(factor, dataFactor(m.model, y[leader], e[leader], y[j], e[j], phi, z));
  }
  if (!Number.isFinite(factor) || days * (factor - 1) > MAX_MORE_DAYS) {
    return { ...base, ...named, status: "too_close", reason: null, lacking: [], behind, more: null };
  }
  return { ...base, ...named, status: "keep_testing", reason: null, lacking: [], behind, more: moreAt(factor, days, totalE) };
}

// Each image's metric from the window's first day to each day, as shown.
export function cumulativeSeries<D extends { date: string }>(
  arms: { key: string; days: D[] }[],
  metric: TestMetric<D>,
  window: { start: string; end: string }
): { date: string; values: (number | null)[] }[] {
  const dates = datesBetween(window.start, window.end);
  const index = new Map(dates.map((d, i) => [d, i]));
  const perArm = arms.map((a) => {
    const ys = dates.map(() => 0);
    const es = dates.map(() => 0);
    for (const d of a.days) {
      const i = index.get(d.date);
      if (i === undefined) continue;
      ys[i] += Math.max(0, num(metric.num(d)));
      es[i] += Math.max(0, num(metric.den(d)));
    }
    return { ys, es };
  });
  const totals = arms.map(() => ({ y: 0, e: 0 }));
  return dates.map((date, i) => ({
    date,
    values: perArm.map((s, k) => {
      totals[k].y += s.ys[i];
      totals[k].e += s.es[i];
      const { y, e } = totals[k];
      if (metric.inverse) return y > 0 ? e / y : null;
      return e > 0 ? y / e : null;
    }),
  }));
}

// ---------- Words ----------

export type Verdict = { tone: "win" | "mixed" | "wait" | "even" | "none"; title: string; detail: string };

export type Words = {
  nameOf: (key: string) => string;
  // What decides whether an image ran: "impressions" or "GA4 sessions".
  volume: string;
  money?: (n: number) => string;
};

const count = (n: number) => Math.round(n).toLocaleString("en-US");
const pctText = (x: number) => {
  const v = Math.abs(x) * 100;
  return `${v < 10 ? Number(v.toFixed(1)) : Math.round(v)}%`;
};
const dayText = (n: number) => `${count(n)} ${n === 1 ? "day" : "days"}`;
const moreDays = (n: number) => `${count(n)} more ${n === 1 ? "day" : "days"}`;
const isAre = (n: number) => (n === 1 ? "is" : "are");

// "A", "A and B", "A, B and C".
export function listText(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function exposureText(m: MetricResult, amount: number, money?: (n: number) => string): string {
  if (m.exposure === "spend") return `${money ? money(amount) : count(amount)} more spend`;
  return `${count(amount)} more ${m.exposure}`;
}

// The leader against the next best: "31% higher than B", "20% lower than B".
function gapText(m: MetricResult, w: Words): string | null {
  if (m.lift === null || !m.runnerUp) return null;
  if (Math.abs(m.lift) < 0.0005) return `the same as ${w.nameOf(m.runnerUp)}`;
  return `${pctText(m.lift)} ${m.lift > 0 ? "higher" : "lower"} than ${w.nameOf(m.runnerUp)}`;
}

// One metric's verdict in a sentence or two.
export function metricVerdict(m: MetricResult, w: Words): string {
  const name = w.nameOf;
  const total = m.arms.length;
  const behind = m.behind.length ? ` ${listText(m.behind.map(name))} ${isAre(m.behind.length)} clearly behind.` : "";
  switch (m.status) {
    case "no_data":
      return sum(m.arms.map((a) => a.den)) > 0
        ? `No ${m.events} in these dates, so there's nothing to compare yet.`
        : `No ${m.exposure} in these dates, so there's nothing to compare yet.`;
    case "not_enough":
      if (m.reason === "exposure") {
        return `${listText(m.lacking.map(name))} ${m.lacking.length === 1 ? "has" : "have"} no ${m.exposure} in these dates yet, so there's nothing to compare.`;
      }
      if (m.reason === "days") {
        return `Not enough data yet: a verdict needs the images to run together for at least ${MIN_DAYS} days.${m.more ? ` Keep them running at least ${moreDays(m.more.days)}.` : ""}`;
      }
      if (m.more && m.more.days > MAX_MORE_DAYS) {
        return `${listText(m.lacking.map(name))} ${m.lacking.length === 1 ? "gets" : "get"} too little traffic: it would take more than 6 months at this pace to have enough ${m.events} to compare.`;
      }
      return `Not enough ${m.events} yet for a fair comparison.${m.more ? ` Keep them running at least ${moreDays(m.more.days)} at this pace (about ${exposureText(m, m.more.exposure, w.money)}).` : ""}`;
    case "winner": {
      const gap = gapText(m, w);
      if (total === 2) return `${name(m.leader!)} is clearly better${gap ? `: ${gap}` : ""}, with 95% confidence.`;
      return `${name(m.leader!)} is clearly better than the other ${total - 1}${gap ? `: ${gap}, the next best` : ""}, with 95% confidence.`;
    }
    case "keep_testing": {
      const gap = gapText(m, w);
      return `${name(m.leader!)} is ahead${gap ? ` (${gap})` : ""}, but not clearly yet. Keep testing about ${moreDays(m.more!.days)} at this pace (about ${exposureText(m, m.more!.exposure, w.money)}).${behind}`;
    }
    case "too_close": {
      const tied = [m.leader!, ...m.arms.map((a) => a.key).filter((k) => k !== m.leader && !m.behind.includes(k))];
      const within =
        tied.length === 2 && m.lift !== null ? (Math.abs(m.lift) < 0.0005 ? " (the same so far)" : ` (within ${pctText(m.lift)} of each other)`) : "";
      return `${listText(tied.map(name))} are too close to tell apart${within}: it would take more than 6 months at this pace.${behind}`;
    }
  }
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// The test's headline.
export function summarize(result: TestResult, w: Words): Verdict {
  if (result.state === "too_few") {
    const idle = result.idle.map(w.nameOf);
    return {
      tone: "none",
      title: "Not enough images ran",
      detail: `${idle.length ? `${listText(idle)} had no ${w.volume} in these dates. ` : ""}A test needs at least 2 images that ran.`,
    };
  }
  if (result.state === "no_overlap") {
    return {
      tone: "none",
      title: "These images didn't run at the same time",
      detail: "A fair test compares the same days. Pick dates when all of them ran, or images that ran together.",
    };
  }
  const ms = result.metrics;
  const labels = (list: MetricResult[]) => listText(list.map((m) => lower(m.label)));
  const winners = ms.filter((m) => m.status === "winner");
  const leaders = new Set(winners.map((m) => m.leader));
  if (winners.length && leaders.size === 1) {
    const leader = w.nameOf(winners[0].leader!);
    const open = ms.filter((m) => m.status !== "winner" && m.status !== "no_data");
    if (!open.length) return { tone: "win", title: `${leader} is the winner`, detail: `Clearly better on ${labels(winners)}, with 95% confidence.` };
    return { tone: "win", title: `${leader} wins on ${labels(winners)}`, detail: `${upper(labels(open))} ${open.length === 1 ? "isn't" : "aren't"} clear yet.` };
  }
  if (winners.length) {
    const byLeader = new Map<string, MetricResult[]>();
    for (const m of winners) byLeader.set(m.leader!, [...(byLeader.get(m.leader!) ?? []), m]);
    return {
      tone: "mixed",
      title: "Mixed results",
      detail: `${[...byLeader].map(([key, list]) => `${w.nameOf(key)} wins on ${labels(list)}`).join("; ")}.`,
    };
  }
  const soonest = (list: MetricResult[]) =>
    list.filter((m) => m.more && m.more.days <= MAX_MORE_DAYS).sort((x, y) => x.more!.days - y.more!.days)[0] ?? null;
  const testing = soonest(ms.filter((m) => m.status === "keep_testing"));
  if (testing) {
    return {
      tone: "wait",
      title: "Keep testing",
      detail: `No clear winner yet. ${testing.label} could be clear in about ${dayText(testing.more!.days)} at this pace.`,
    };
  }
  const waiting = ms.filter((m) => m.status === "not_enough");
  if (waiting.length) {
    const first = soonest(waiting);
    return {
      tone: "wait",
      title: "Keep testing",
      detail: first ? `Not enough data for a verdict yet: at least ${moreDays(first.more!.days)} at this pace.` : "Not enough data for a verdict yet.",
    };
  }
  const even = ms.filter((m) => m.status === "too_close");
  if (even.length) {
    if (even.some((m) => m.behind.length)) {
      return {
        tone: "even",
        title: "No clear winner",
        detail: `The top images are too close to tell apart on ${labels(even)}: it would take more than 6 months at this pace.`,
      };
    }
    return {
      tone: "even",
      title: "No real difference",
      detail: `These images perform about the same on ${labels(even)}: telling them apart would take more than 6 months at this pace.`,
    };
  }
  return { tone: "none", title: "Nothing to compare yet", detail: "There are no results to compare in these dates." };
}

// Things that make a comparison less like for like.
export function googleWarnings(arms: { placements: Placement[]; role: "image" | "logo"; currency: string | null }[]): string[] {
  const out: string[] = [];
  const mains = new Set(arms.map((a) => a.placements[0]).filter((p): p is Placement => Boolean(p)));
  if (mains.size > 1) {
    out.push(
      `These images ran mostly in different places (${listText([...mains].map((p) => PLACEMENT_LABEL[p]))}), so part of any gap may come from where they ran.`
    );
  }
  if (new Set(arms.map((a) => a.role)).size > 1) out.push("This compares logos with images, which do different jobs in an ad.");
  if (new Set(arms.map((a) => a.currency ?? "")).size > 1) {
    out.push("These images are in accounts with different currencies, so cost per conversion isn't compared.");
  }
  return out;
}

export function uploadWarnings(arms: { channel: UploadChannel }[]): string[] {
  const channels = [...new Set(arms.map((a) => a.channel))];
  if (channels.length < 2) return [];
  return [`These uploads ran on different channels (${listText(channels.map((c) => CHANNEL_LABEL[c]))}), so part of any gap may come from the channel.`];
}

// ---------- Saved tests ----------

// Stored per client (client_data "impactTests"): only what to compare, so the
// results are always computed fresh.
export type SavedTest = {
  id: string;
  name: string;
  items: string[];
  // The image names when it was saved, for the list.
  labels: string[];
  start: string;
  // null: up to the latest day, so it keeps updating.
  end: string | null;
  createdAt: string;
};

export const MAX_SAVED_TESTS = 100;
export const MAX_TEST_NAME = 80;
// The most days a test loads (image results are kept 120 days; a year is plenty).
export const MAX_TEST_DAYS = 366;

// Whether a range is longer than a test can load.
export function rangeTooLong(start: string, end: string): boolean {
  return (Date.parse(end) - Date.parse(start)) / 86_400_000 >= MAX_TEST_DAYS;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// Saved tests from storage, dropping anything malformed.
export function cleanSavedTests(value: unknown): SavedTest[] {
  if (!Array.isArray(value)) return [];
  const out: SavedTest[] = [];
  const ids = new Set<string>();
  for (const v of value) {
    if (!v || typeof v !== "object") continue;
    const t = v as Record<string, unknown>;
    const items = Array.isArray(t.items) ? t.items.filter((k): k is string => typeof k === "string") : [];
    if (typeof t.id !== "string" || !t.id || ids.has(t.id)) continue;
    if (typeof t.name !== "string" || !t.name.trim()) continue;
    if (compareProblem(items) || typeof t.start !== "string" || !ISO_DAY.test(t.start)) continue;
    if (t.end !== null && (typeof t.end !== "string" || !ISO_DAY.test(t.end) || t.end < t.start)) continue;
    const labels = Array.isArray(t.labels) ? t.labels.map((l) => (typeof l === "string" ? l : "")) : [];
    ids.add(t.id);
    out.push({
      id: t.id,
      name: t.name.trim().slice(0, MAX_TEST_NAME),
      items,
      labels: items.map((_, i) => labels[i] ?? ""),
      start: t.start,
      end: t.end as string | null,
      createdAt: typeof t.createdAt === "string" ? t.createdAt : "",
    });
    if (out.length >= MAX_SAVED_TESTS) break;
  }
  return out;
}

// "Hero v1 vs Hero v2", or "Hero v1 vs 3 others" when that's too long.
export function suggestTestName(names: string[]): string {
  const clean = names.map((n) => n.replace(/\s+/g, " ").trim() || "Image");
  const all = clean.join(" vs ");
  if (all.length <= MAX_TEST_NAME) return all;
  const rest = ` vs ${clean.length - 1} ${clean.length === 2 ? "other" : "others"}`;
  return `${clean[0].slice(0, MAX_TEST_NAME - rest.length).trim()}${rest}`;
}

// The test page's query string (keys, dates and ids need no escaping).
export function testQuery(t: { items: string[]; start?: string; end?: string | null; test?: string }): string {
  const parts = [`items=${t.items.filter((k) => testKindOf(k)).join(",")}`];
  if (t.start && ISO_DAY.test(t.start)) parts.push(`start=${t.start}`);
  if (t.end && ISO_DAY.test(t.end)) parts.push(`end=${t.end}`);
  if (t.test && /^[A-Za-z0-9-]{1,64}$/.test(t.test)) parts.push(`test=${t.test}`);
  return parts.join("&");
}
