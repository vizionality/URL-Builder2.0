import { describe, expect, it } from "vitest";
import {
  adDays,
  adMetrics,
  adRows,
  cleanSavedTests,
  compareProblem,
  cumulativeSeries,
  dispersion,
  googleWarnings,
  holmRejects,
  listText,
  metricVerdict,
  normalQuantile,
  parseTestItems,
  placementsOf,
  rangeTooLong,
  runImpactTest,
  SESSION_METRICS,
  suggestTestName,
  summarize,
  testQuery,
  twoSidedP,
  uploadWarnings,
  type AdDay,
  type SessionDay,
  type TestResult,
} from "@/lib/impact-test";
import type { StoredImageDaily } from "@/lib/media-library";

const UUID_A = "u:3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const UUID_B = "u:9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

// Days from 2026-10-01: day(0) is Oct 1.
const day = (i: number) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
const RANGE = { start: "2026-10-01", end: "2026-10-31" };

// n days from Oct 1 with the same results every day.
function steady(n: number, d: Omit<AdDay, "date">, from = 0): AdDay[] {
  return Array.from({ length: n }, (_, i) => ({ date: day(from + i), ...d }));
}

const run = (arms: { key: string; days: AdDay[] }[], metrics = adMetrics(true), range = RANGE) =>
  runImpactTest(arms, metrics, { ...range, volume: (d) => d.impressions });

const metric = (r: TestResult, id: string) => r.metrics.find((m) => m.id === id)!;
const words = { nameOf: (k: string) => k, volume: "impressions", money: (n: number) => `$${n.toFixed(0)}` };

describe("normal distribution", () => {
  it("matches known quantiles and p-values", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    expect(normalQuantile(0.025)).toBeCloseTo(-1.959964, 5);
    expect(normalQuantile(0.8)).toBeCloseTo(0.841621, 5);
    expect(normalQuantile(0.001)).toBeCloseTo(-3.090232, 5);
    // Bonferroni for 15 pairs (6 images): 0.05 / 15, two-sided.
    expect(normalQuantile(1 - 0.05 / 30)).toBeCloseTo(2.935199, 4);
    expect(twoSidedP(1.959964)).toBeCloseTo(0.05, 6);
    expect(twoSidedP(-1.959964)).toBeCloseTo(0.05, 6);
    expect(twoSidedP(3.290527)).toBeCloseTo(0.001, 6);
    expect(twoSidedP(0)).toBe(1);
  });

  it("runs Holm's step-down", () => {
    // 0.01 <= 0.05/3, then 0.03 > 0.05/2 stops it.
    expect(holmRejects([0.01, 0.04, 0.03])).toEqual([true, false, false]);
    expect(holmRejects([0.01, 0.02, 0.04])).toEqual([true, true, true]);
    expect(holmRejects([0.02, 0.001])).toEqual([true, true]);
    expect(holmRejects([0.2, 0.001])).toEqual([false, true]);
  });
});

describe("which images", () => {
  it("takes 2 to 6 distinct images of one kind", () => {
    expect(parseTestItems("g:123:456, g:123:789")).toEqual({ kind: "google", keys: ["g:123:456", "g:123:789"] });
    expect(parseTestItems(`${UUID_A.toUpperCase().replace("U:", "u:")},${UUID_B}`)).toEqual({ kind: "upload", keys: [UUID_A, UUID_B] });
    expect(parseTestItems("g:1:2,g:1:2")).toEqual({ error: "Pick at least 2 images." });
    expect(parseTestItems(null)).toEqual({ error: "Pick at least 2 images." });
    expect(parseTestItems("g:1:1,g:1:2,g:1:3,g:1:4,g:1:5,g:1:6,g:1:7")).toEqual({ error: "Pick at most 6 images." });
    expect(parseTestItems(`g:1:2,${UUID_A}`)).toEqual({ error: "Compare Google Ads images with each other, or uploads with uploads." });
    expect(parseTestItems("g:1:2,x")).toEqual({ error: "Some of these images can't be found." });
    expect(compareProblem(["g:1:2", "g:1:3"])).toBeNull();
  });
});

describe("daily rows", () => {
  const stored = (date: string, source: string, channel: string | null, campaign: string, impressions: number, clicks: number, micros: number, conv: number): StoredImageDaily => ({
    customer_id: "1",
    date,
    asset_id: "9",
    source,
    campaign_id: campaign,
    field_type: "MARKETING_IMAGE",
    campaign_name: null,
    channel_type: channel,
    impressions: String(impressions),
    clicks,
    cost_micros: String(micros),
    conversions: conv,
    conversions_value: 0,
  });

  it("sums by day and placement, with cost in the currency", () => {
    const rows = adRows([
      stored("2026-10-02", "pmax", "PERFORMANCE_MAX", "1", 100, 4, 1_500_000, 1),
      stored("2026-10-02", "pmax", "PERFORMANCE_MAX", "2", 50, 1, 500_000, 0.5),
      stored("2026-10-01", "ads", "DEMAND_GEN", "3", 300, 3, 2_250_000, 0),
    ]);
    expect(rows).toEqual([
      { date: "2026-10-01", placement: "demand_gen", impressions: 300, clicks: 3, cost: 2.25, conversions: 0 },
      { date: "2026-10-02", placement: "pmax", impressions: 150, clicks: 5, cost: 2, conversions: 1.5 },
    ]);
    expect(adDays(rows)).toEqual([
      { date: "2026-10-01", impressions: 300, clicks: 3, cost: 2.25, conversions: 0 },
      { date: "2026-10-02", impressions: 150, clicks: 5, cost: 2, conversions: 1.5 },
    ]);
    expect(adDays(rows, "pmax")).toEqual([{ date: "2026-10-02", impressions: 150, clicks: 5, cost: 2, conversions: 1.5 }]);
    expect(placementsOf(rows, "2026-10-01", "2026-10-31")).toEqual(["demand_gen", "pmax"]);
    expect(placementsOf(rows, "2026-10-02", "2026-10-31")).toEqual(["pmax"]);
  });
});

describe("the comparison window", () => {
  const ran = (from: number, to: number) => steady(to - from + 1, { impressions: 1000, clicks: 20, cost: 10, conversions: 1 }, from);

  it("compares only the days every image ran, and leaves out images that didn't", () => {
    const r = run([
      { key: "A", days: ran(0, 19) },
      { key: "B", days: ran(4, 24) },
      { key: "C", days: steady(31, { impressions: 0, clicks: 0, cost: 0, conversions: 0 }) },
    ]);
    expect(r.state).toBe("ok");
    expect(r.window).toEqual({ start: "2026-10-05", end: "2026-10-20", days: 16 });
    expect(r.compared).toEqual(["A", "B"]);
    expect(r.idle).toEqual(["C"]);
    // Totals come from the window only: 16 days of 1,000 impressions each.
    expect(metric(r, "ctr").arms.map((a) => a.den)).toEqual([16000, 16000]);
  });

  it("clips to the range", () => {
    const r = run([{ key: "A", days: ran(0, 19) }, { key: "B", days: ran(4, 24) }], adMetrics(true), { start: "2026-10-08", end: "2026-10-31" });
    expect(r.window).toEqual({ start: "2026-10-08", end: "2026-10-20", days: 13 });
  });

  it("needs two images that ran at the same time", () => {
    expect(run([{ key: "A", days: ran(0, 4) }, { key: "B", days: ran(9, 14) }]).state).toBe("no_overlap");
    const one = run([{ key: "A", days: ran(0, 4) }, { key: "B", days: [] }]);
    expect(one).toMatchObject({ state: "too_few", compared: ["A"], idle: ["B"], metrics: [] });
    expect(summarize(one, words)).toEqual({
      tone: "none",
      title: "Not enough images ran",
      detail: "B had no impressions in these dates. A test needs at least 2 images that ran.",
    });
  });
});

describe("dispersion", () => {
  it("matches the closed form for equal exposure", () => {
    // Equal exposure: the fit is row total x column total / grand total, and
    // every residual is 30/7. Poisson: (900/49) x 7 x 98/2700 = 14/3 on 1 df.
    const cells = [
      [{ y: 10, e: 1000 }, { y: 30, e: 1000 }],
      [{ y: 15, e: 1000 }, { y: 15, e: 1000 }],
    ];
    expect(dispersion("poisson", cells)).toBeCloseTo(14 / 3, 6);
    // Binomial variance mu (1 - mu / e) makes each term a little larger.
    expect(dispersion("binomial", cells)).toBeCloseTo(4.7415, 3);
  });

  it("ignores swings every image shares and counts the ones they don't", () => {
    const shared = [
      Array.from({ length: 10 }, (_, i) => ({ y: i % 2 ? 30 : 10, e: 1000 })),
      Array.from({ length: 10 }, (_, i) => ({ y: i % 2 ? 45 : 15, e: 1000 })),
    ];
    expect(dispersion("poisson", shared)).toBe(1);
    // A swings 10 / 30 and B stays at 20: each day's fit is half the day's
    // total (15 or 25), every residual is 5, so 5 x (2 x 25/25 + 2 x 25/15)
    // = 80/3 on 20 - 2 - 10 + 1 = 9 df.
    const own = [shared[0], Array.from({ length: 10 }, () => ({ y: 20, e: 1000 }))];
    expect(dispersion("poisson", own)).toBeCloseTo(80 / 27, 9);
  });

  it("fits unequal exposures exactly when the data is image rate x day level", () => {
    const level = [1, 1.5, 0.5, 2];
    const e = [
      [1000, 2000, 500, 800],
      [800, 1000, 1200, 400],
    ];
    const cells = e.map((row, i) => row.map((x, d) => ({ y: x * (i ? 0.01 : 0.02) * level[d], e: x })));
    expect(dispersion("poisson", cells)).toBe(1);
  });
});

describe("click-through rate", () => {
  it("names a winner when the gap is clear", () => {
    // 200 / 10,000 vs 150 / 10,000: pooled 1.75%, z = 0.005 / 0.0018544 = 2.70, p = 0.007.
    const r = run([
      { key: "A", days: steady(10, { impressions: 1000, clicks: 20, cost: 10, conversions: 1 }) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 15, cost: 10, conversions: 1 }) },
    ]);
    const ctr = metric(r, "ctr");
    expect(ctr).toMatchObject({ status: "winner", leader: "A", runnerUp: "B", behind: ["B"], dispersion: 1, more: null });
    expect(ctr.lift).toBeCloseTo(1 / 3, 9);
    expect(ctr.arms[0].value).toBeCloseTo(0.02, 12);
    // Wilson, 200 of 10,000.
    expect(ctr.arms[0].low).toBeCloseTo(0.017435, 5);
    expect(ctr.arms[0].high).toBeCloseTo(0.022934, 5);
    expect(metricVerdict(ctr, words)).toBe("A is clearly better: 33% higher than B, with 95% confidence.");
  });

  it("says how much longer when it isn't clear yet", () => {
    // 1.2% vs 1.0% on 10,000 impressions each: z = 1.36. Clear with 80% power
    // needs (1.959964 + 0.841621)^2 x (0.011856 + 0.0099) / 0.002^2 per 10,000,
    // 4.269 times today's data: 43 days in all, 33 more.
    const r = run([
      { key: "A", days: steady(10, { impressions: 1000, clicks: 12, cost: 10, conversions: 0 }) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 10, cost: 10, conversions: 0 }) },
    ]);
    const ctr = metric(r, "ctr");
    expect(ctr).toMatchObject({ status: "keep_testing", leader: "A", behind: [], more: { days: 33, exposure: 66000 } });
    expect(ctr.lift).toBeCloseTo(0.2, 9);
    expect(metricVerdict(ctr, words)).toBe(
      "A is ahead (20% higher than B), but not clearly yet. Keep testing about 33 more days at this pace (about 66,000 more impressions)."
    );
    expect(metric(r, "conversionRate").status).toBe("no_data");
    expect(metricVerdict(metric(r, "conversionRate"), words)).toBe("No conversions in these dates, so there's nothing to compare yet.");
    expect(summarize(r, words)).toEqual({
      tone: "wait",
      title: "Keep testing",
      detail: "No clear winner yet. Click-through rate could be clear in about 33 days at this pace.",
    });
  });

  it("calls a tiny gap too close to matter", () => {
    // 2.00% vs 1.99%: confirming it would take about 300 times the data.
    const r = run([
      { key: "A", days: steady(10, { impressions: 10000, clicks: 200, cost: 10, conversions: 0 }) },
      { key: "B", days: steady(10, { impressions: 10000, clicks: 199, cost: 10, conversions: 0 }) },
    ]);
    const ctr = metric(r, "ctr");
    expect(ctr).toMatchObject({ status: "too_close", more: null, behind: [] });
    expect(metricVerdict(ctr, words)).toBe("A and B are too close to tell apart (within 0.5% of each other): it would take more than 6 months at this pace.");
    expect(summarize(r, words)).toMatchObject({ tone: "even", title: "No real difference" });

    const same = metric(run([
      { key: "A", days: steady(10, { impressions: 1000, clicks: 20, cost: 10, conversions: 0 }) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 20, cost: 10, conversions: 0 }) },
    ]), "ctr");
    expect(same.status).toBe("too_close");
    expect(metricVerdict(same, words)).toBe("A and B are too close to tell apart (the same so far): it would take more than 6 months at this pace.");
  });

  it("waits for a full week together", () => {
    const r = run([
      { key: "A", days: steady(5, { impressions: 1000, clicks: 20, cost: 10, conversions: 0 }) },
      { key: "B", days: steady(5, { impressions: 1000, clicks: 15, cost: 10, conversions: 0 }) },
    ]);
    const ctr = metric(r, "ctr");
    expect(ctr).toMatchObject({ status: "not_enough", reason: "days", behind: [], more: { days: 2, exposure: 4000 } });
    expect(metricVerdict(ctr, words)).toBe(
      "Not enough data yet: a verdict needs the images to run together for at least 7 days. Keep them running at least 2 more days."
    );
    expect(summarize(r, words).detail).toBe("Not enough data for a verdict yet: at least 2 more days at this pace.");
  });

  it("weighs day-to-day swings of one image against the other", () => {
    // Same totals as the clear winner above, but A swings 5 / 35 clicks a day
    // while B stays put: the swings are far beyond chance, so the gap isn't clear.
    const r = run([
      { key: "A", days: Array.from({ length: 10 }, (_, i) => ({ date: day(i), impressions: 1000, clicks: i % 2 ? 35 : 5, cost: 10, conversions: 0 })) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 15, cost: 10, conversions: 0 }) },
    ]);
    const ctr = metric(r, "ctr");
    expect(ctr.dispersion).toBeGreaterThan(5);
    expect(ctr.status).not.toBe("winner");
  });
});

describe("conversions", () => {
  it("tests conversion rate as conversions per click", () => {
    // 60 vs 30 conversions on 1,000 clicks each: pooled 0.045, z = 0.03 / sqrt(0.045 x 0.002) = 3.16.
    const r = run([
      { key: "A", days: steady(10, { impressions: 5000, clicks: 100, cost: 100, conversions: 6 }) },
      { key: "B", days: steady(10, { impressions: 5000, clicks: 100, cost: 100, conversions: 3 }) },
    ]);
    expect(metric(r, "conversionRate")).toMatchObject({ status: "winner", leader: "A", behind: ["B"] });
  });

  it("shows cost per conversion upside down: lower is better", () => {
    // Conversions per dollar 0.05 vs 0.02 on $1,000 each: z = 0.03 / sqrt(0.035 x 0.002) = 3.59.
    const r = run([
      { key: "A", days: steady(10, { impressions: 5000, clicks: 100, cost: 100, conversions: 5 }) },
      { key: "B", days: steady(10, { impressions: 5000, clicks: 100, cost: 100, conversions: 2 }) },
    ]);
    const cpa = metric(r, "costPerConversion");
    expect(cpa).toMatchObject({ status: "winner", leader: "A", inverse: true });
    expect(cpa.arms[0].value).toBeCloseTo(20, 9);
    expect(cpa.arms[1].value).toBeCloseTo(50, 9);
    // The Poisson score interval for 50 conversions on $1,000, upside down.
    expect(cpa.arms[0].low).toBeCloseTo(15.1716, 3);
    expect(cpa.arms[0].high).toBeCloseTo(26.3649, 3);
    expect(cpa.lift).toBeCloseTo(-0.6, 9);
    expect(metricVerdict(cpa, words)).toBe("A is clearly better: 60% lower than B, with 95% confidence.");
    expect(summarize(r, words)).toEqual({
      tone: "win",
      title: "A wins on conversion rate and cost per conversion",
      detail: "Click-through rate isn't clear yet.",
    });
  });

  it("waits for enough expected conversions", () => {
    // 3 conversions on 200 clicks: 1.5 expected per image, 5 needed: 3.33
    // times today's data, 34 days in all, 24 more.
    const conv = (on: number[]) => (i: number) => (on.includes(i) ? 1 : 0);
    const a = conv([0, 4]);
    const b = conv([2]);
    const r = run([
      { key: "A", days: Array.from({ length: 10 }, (_, i) => ({ date: day(i), impressions: 500, clicks: 10, cost: 5, conversions: a(i) })) },
      { key: "B", days: Array.from({ length: 10 }, (_, i) => ({ date: day(i), impressions: 500, clicks: 10, cost: 5, conversions: b(i) })) },
    ]);
    const cr = metric(r, "conversionRate");
    expect(cr).toMatchObject({ status: "not_enough", reason: "events", lacking: ["A", "B"], more: { days: 24, exposure: 480 } });
    expect(metricVerdict(cr, words)).toBe(
      "Not enough conversions yet for a fair comparison. Keep them running at least 24 more days at this pace (about 480 more clicks)."
    );
    const cpa = metric(r, "costPerConversion");
    expect(metricVerdict(cpa, words)).toBe(
      "Not enough conversions yet for a fair comparison. Keep them running at least 24 more days at this pace (about $240 more spend)."
    );
  });

  it("needs exposure for every image", () => {
    const r = run([
      { key: "A", days: steady(10, { impressions: 1000, clicks: 10, cost: 5, conversions: 1 }) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 0, cost: 0, conversions: 0 }) },
    ]);
    const cr = metric(r, "conversionRate");
    expect(cr).toMatchObject({ status: "not_enough", reason: "exposure", lacking: ["B"], more: null });
    expect(metricVerdict(cr, words)).toBe("B has no clicks in these dates yet, so there's nothing to compare.");
  });
});

describe("more than two images", () => {
  it("needs the leader clear of every other image", () => {
    // A 3% vs B 1.5% and C 1.4%: A beats both; B and C are within chance.
    const r = run([
      { key: "A", days: steady(10, { impressions: 1000, clicks: 30, cost: 10, conversions: 0 }) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 15, cost: 10, conversions: 0 }) },
      { key: "C", days: steady(10, { impressions: 1000, clicks: 14, cost: 10, conversions: 0 }) },
    ]);
    const ctr = metric(r, "ctr");
    expect(ctr).toMatchObject({ status: "winner", leader: "A", runnerUp: "B", behind: ["B", "C"] });
    expect(metricVerdict(ctr, words)).toBe("A is clearly better than the other 2: 100% higher than B, the next best, with 95% confidence.");
  });

  it("names the images clearly behind when the top two are close", () => {
    // A 2.0% and B 1.9% are close; C 1.0% is clearly behind both.
    const r = run([
      { key: "A", days: steady(10, { impressions: 1000, clicks: 20, cost: 10, conversions: 0 }) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 19, cost: 10, conversions: 0 }) },
      { key: "C", days: steady(10, { impressions: 1000, clicks: 10, cost: 10, conversions: 0 }) },
    ]);
    const ctr = metric(r, "ctr");
    expect(ctr).toMatchObject({ status: "too_close", leader: "A", behind: ["C"] });
    expect(metricVerdict(ctr, words)).toBe(
      "A and B are too close to tell apart (within 5.3% of each other): it would take more than 6 months at this pace. C is clearly behind."
    );
    expect(summarize(r, words)).toMatchObject({ tone: "even", title: "No clear winner" });
  });

  it("reports mixed winners", () => {
    // A wins on clicks, B on conversions per click.
    const r = run([
      { key: "A", days: steady(10, { impressions: 1000, clicks: 30, cost: 30, conversions: 1 }) },
      { key: "B", days: steady(10, { impressions: 1000, clicks: 15, cost: 15, conversions: 3 }) },
    ]);
    expect(summarize(r, words)).toEqual({
      tone: "mixed",
      title: "Mixed results",
      detail: "A wins on click-through rate; B wins on conversion rate and cost per conversion.",
    });
  });
});

describe("uploads", () => {
  it("compares engagement and key event rates per session", () => {
    const days = (sessions: number, engaged: number, keyEvents: number): SessionDay[] =>
      Array.from({ length: 14 }, (_, i) => ({ date: day(i), sessions, engagedSessions: engaged, keyEvents }));
    const r = runImpactTest(
      [
        { key: "A", days: days(50, 35, 3) },
        { key: "B", days: days(50, 25, 1) },
      ],
      SESSION_METRICS,
      { ...RANGE, volume: (d) => d.sessions }
    );
    expect(r.metrics.map((m) => [m.id, m.status, m.leader])).toEqual([
      ["engagementRate", "winner", "A"],
      ["keyEventRate", "winner", "A"],
    ]);
    expect(summarize(r, { ...words, volume: "GA4 sessions" })).toEqual({
      tone: "win",
      title: "A is the winner",
      detail: "Clearly better on engagement rate and key event rate, with 95% confidence.",
    });
  });
});

describe("cumulative series", () => {
  it("runs each image's rate from the first day of the window", () => {
    const ctr = adMetrics(false)[0];
    const series = cumulativeSeries(
      [
        { key: "A", days: [{ date: day(0), impressions: 100, clicks: 1, cost: 0, conversions: 0 }, { date: day(2), impressions: 100, clicks: 3, cost: 0, conversions: 0 }] },
        { key: "B", days: [{ date: day(1), impressions: 50, clicks: 1, cost: 0, conversions: 0 }] },
      ],
      ctr,
      { start: day(0), end: day(2) }
    );
    expect(series).toEqual([
      { date: day(0), values: [0.01, null] },
      { date: day(1), values: [0.01, 0.02] },
      { date: day(2), values: [0.02, 0.02] },
    ]);
    const cpa = adMetrics(true)[2];
    expect(cumulativeSeries([{ key: "A", days: [{ date: day(0), impressions: 10, clicks: 1, cost: 30, conversions: 0 }, { date: day(1), impressions: 10, clicks: 1, cost: 30, conversions: 2 }] }], cpa, { start: day(0), end: day(1) })).toEqual([
      { date: day(0), values: [null] },
      { date: day(1), values: [30] },
    ]);
  });
});

describe("warnings", () => {
  it("flags comparisons that aren't like for like", () => {
    expect(googleWarnings([{ placements: ["pmax"], role: "image", currency: "USD" }, { placements: ["pmax", "search"], role: "image", currency: "USD" }])).toEqual([]);
    expect(
      googleWarnings([
        { placements: ["pmax"], role: "image", currency: "USD" },
        { placements: ["demand_gen"], role: "logo", currency: "CAD" },
      ])
    ).toEqual([
      "These images ran mostly in different places (Performance Max and Demand Gen), so part of any gap may come from where they ran.",
      "This compares logos with images, which do different jobs in an ad.",
      "These images are in accounts with different currencies, so cost per conversion isn't compared.",
    ]);
    expect(uploadWarnings([{ channel: "linkedin" }, { channel: "linkedin" }])).toEqual([]);
    expect(uploadWarnings([{ channel: "linkedin" }, { channel: "meta" }])).toEqual([
      "These uploads ran on different channels (LinkedIn and Meta), so part of any gap may come from the channel.",
    ]);
  });
});

describe("saved tests", () => {
  const good = { id: "t1", name: " Hero test ", items: ["g:1:2", "g:1:3"], labels: ["Hero v1"], start: "2026-10-01", end: null, createdAt: "2026-10-02T00:00:00Z" };

  it("keeps well-formed tests only", () => {
    expect(cleanSavedTests("nope")).toEqual([]);
    expect(
      cleanSavedTests([
        good,
        { ...good }, // same id
        { ...good, id: "t2", items: ["g:1:2", UUID_A] },
        { ...good, id: "t3", end: "2026-09-30" },
        { ...good, id: "t4", start: "Oct 1" },
        { ...good, id: "t5", name: "  " },
        { ...good, id: "t6", end: "2026-10-31" },
      ])
    ).toEqual([
      { ...good, name: "Hero test", labels: ["Hero v1", ""] },
      { ...good, id: "t6", name: "Hero test", labels: ["Hero v1", ""], end: "2026-10-31" },
    ]);
  });

  it("suggests a name and builds the link", () => {
    expect(suggestTestName(["Hero v1", "Hero  v2"])).toBe("Hero v1 vs Hero v2");
    const long = "A very long image name that goes on and on";
    expect(suggestTestName([long, long, long])).toBe(`${long} vs 2 others`);
    expect(suggestTestName(["x".repeat(100), "y"])).toBe(`${"x".repeat(69)} vs 1 other`);
    expect(testQuery({ items: ["g:1:2", "g:1:3"], start: "2026-10-01", end: null, test: "t1" })).toBe("items=g:1:2,g:1:3&start=2026-10-01&test=t1");
    expect(testQuery({ items: ["g:1:2", "bad,key"], end: "2026-10-31" })).toBe("items=g:1:2&end=2026-10-31");
    expect(listText(["A", "B", "C"])).toBe("A, B and C");
  });

  it("loads up to a year of dates", () => {
    expect(rangeTooLong("2025-12-11", "2026-12-11")).toBe(false);
    expect(rangeTooLong("2025-12-10", "2026-12-11")).toBe(true);
    expect(rangeTooLong("2023-12-12", "2024-12-12")).toBe(true);
  });
});
