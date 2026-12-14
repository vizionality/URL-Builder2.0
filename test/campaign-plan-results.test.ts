import { describe, expect, it } from "vitest";
import { cleanPlan } from "@/lib/campaign-plans";
import {
  adsDays,
  ga4Days,
  ga4Names,
  lastCompleteDay,
  paceLevel,
  planResults,
  plannedBetween,
  plannedThrough,
  resultsCsv,
  resultsWindow,
  type PlanResultsResponse,
} from "@/lib/campaign-plan-results";
import type { AdsStoredRow } from "@/lib/google-ads-report";

const plan = cleanPlan({
  title: "Tax Free Week 2026",
  startDate: "2026-07-20",
  endDate: "2026-08-10",
  currency: "USD",
  campaigns: [
    { id: "g1", platform: "google", type: "search", name: "Garage_TaxFreeWeek_MA_Search", budget: 50, budgetPeriod: "daily" },
    { id: "m1", platform: "meta", type: "leads", name: "Holiday_ItsTime_2026", budget: 1100, budgetPeriod: "total", endDate: "2026-07-30" },
    { id: "p1", platform: "google", type: "pmax", name: "PMax_Doors", budget: 760, budgetPeriod: "monthly", startDate: "2026-08-01" },
    { id: "x1", platform: "google", type: "search", name: "Not_In_Ads" },
  ],
});

describe("the dates read", () => {
  it("runs from the first start to the last end, up to the last complete day", () => {
    expect(resultsWindow(plan, "2026-07-25")).toEqual({ state: "ok", start: "2026-07-20", end: "2026-07-25" });
    expect(resultsWindow(plan, "2026-09-01")).toEqual({ state: "ok", start: "2026-07-20", end: "2026-08-10" });
    expect(resultsWindow(plan, "2026-07-19")).toEqual({ state: "not_started", start: "2026-07-20" });
    expect(resultsWindow(cleanPlan({ ...plan, startDate: null }), "2026-07-25")).toEqual({ state: "no_dates" });
    expect(resultsWindow(cleanPlan({ ...plan, endDate: null }), "2026-09-01")).toEqual({ state: "ok", start: "2026-07-20", end: "2026-09-01" });
    expect(resultsWindow(cleanPlan({ ...plan, startDate: "2020-01-01", campaigns: [] }), "2026-09-01").state).toBe("too_long");
    expect(lastCompleteDay("2026-07-26")).toBe("2026-07-25");
  });
});

describe("planned spend to date", () => {
  const [g1, m1, p1, x1] = plan.campaigns;

  it("counts a day's budget for each day so far", () => {
    expect(plannedThrough(g1, plan, "2026-07-24")).toBe(250);
    expect(plannedThrough(g1, plan, "2026-09-01")).toBe(1100);
    expect(plannedThrough(g1, plan, "2026-07-19")).toBe(0);
  });

  it("spreads a budget for the dates over them", () => {
    expect(plannedThrough(m1, plan, "2026-07-24")).toBe(500);
    expect(plannedThrough(m1, plan, "2026-08-05")).toBe(1100);
    expect(plannedThrough({ ...m1, endDate: null }, { startDate: "2026-07-20", endDate: null }, "2026-07-24")).toBeNull();
  });

  it("counts a month's budget by the share of each month so far", () => {
    expect(plannedThrough(p1, plan, "2026-08-31")).toBeCloseTo(760 * (10 / 31));
    expect(plannedThrough(p1, plan, "2026-07-31")).toBe(0);
  });

  it("has nothing to count without a budget or a start", () => {
    expect(plannedThrough(x1, plan, "2026-07-24")).toBeNull();
    expect(plannedThrough(g1, { startDate: null, endDate: null }, "2026-07-24")).toBeNull();
  });

  it("counts the plan between two days, both included", () => {
    expect(plannedBetween(g1, plan, "2026-07-21", "2026-07-24")).toBe(200);
    expect(plannedBetween(g1, plan, null, "2026-07-24")).toBe(250);
    expect(plannedBetween(g1, plan, "2026-07-01", "2026-07-24")).toBe(250);
    expect(plannedBetween(g1, plan, "2026-07-24", "2026-07-21")).toBe(0);
    // 1,100 over the 11 days of Jul 20 to 30.
    expect(plannedBetween(m1, plan, "2026-07-21", "2026-07-22")).toBeCloseTo(200);
    expect(plannedBetween(p1, plan, "2026-08-05", "2026-08-10")).toBeCloseTo(760 * (6 / 31));
    expect(plannedBetween(x1, plan, "2026-07-21", "2026-07-24")).toBeNull();
  });
});

const ga4Rows = [
  { date: "2026-07-20", name: "Garage_TaxFreeWeek_MA_Search", sessions: 40, engagedSessions: 30, keyEvents: 3, revenue: 0 },
  { date: "2026-07-21", name: "garage_taxfreeweek_ma_search ", sessions: 10, engagedSessions: 5, keyEvents: 1, revenue: 0 },
  { date: "2026-07-19", name: "Garage_TaxFreeWeek_MA_Search", sessions: 99, engagedSessions: 99, keyEvents: 9, revenue: 0 },
  { date: "2026-07-31", name: "Holiday_ItsTime_2026", sessions: 7, engagedSessions: 2, keyEvents: 0, revenue: 0 },
  { date: "2026-07-22", name: "Holiday_ItsTime_2026", sessions: 20, engagedSessions: 12, keyEvents: 2, revenue: 0 },
];

const adsRow = (date: string, campaign: string, name: string, cost: number, conv: number, customer = "111"): AdsStoredRow => ({
  customer_id: customer,
  date,
  campaign_id: campaign,
  campaign_name: name,
  campaign_status: "ENABLED",
  channel_type: "SEARCH",
  cost_micros: String(cost * 1_000_000),
  impressions: 100,
  clicks: "10",
  conversions: conv,
  conversions_value: null,
});

const adsRows = [
  adsRow("2026-07-20", "1", "Garage_TaxFreeWeek_MA_Search", 45, 2),
  adsRow("2026-07-21", "1", "Garage_TaxFreeWeek_MA_Search", 60, 1),
  adsRow("2026-07-19", "1", "Old name", 30, 0),
  adsRow("2026-07-21", "9", "garage_taxfreeweek_ma_search", 5, 0, "222"),
  adsRow("2026-07-21", "2", "Something else", 80, 4),
];

describe("reading the rows", () => {
  it("adds up GA4's spellings of a name by day", () => {
    const days = ga4Days(ga4Rows);
    expect(days.get("garage_taxfreeweek_ma_search")?.get("2026-07-21")?.sessions).toBe(10);
    expect(days.get("garage_taxfreeweek_ma_search")?.size).toBe(3);
  });

  it("names each Google Ads campaign by its latest day", () => {
    const ads = adsDays(adsRows);
    const garage = ads.get("garage_taxfreeweek_ma_search");
    expect(garage?.campaigns.size).toBe(2);
    expect(garage?.days.get("2026-07-19")?.costMicros).toBe(30_000_000);
    expect(garage?.days.get("2026-07-21")?.costMicros).toBe(65_000_000);
    expect(ads.has("old name")).toBe(false);
  });

  it("asks GA4 about each name once", () => {
    expect(ga4Names(cleanPlan({ campaigns: [{ name: "A" }, { name: " a " }, { name: "" }, { name: "B" }] }))).toEqual(["A", "B"]);
  });
});

describe("plan vs actual", () => {
  const through = "2026-07-24";
  const input = { plan, through, ga4: ga4Days(ga4Rows), ads: adsDays(adsRows), adsCurrency: "USD", adsStart: null, adsEnd: null };
  const { rows, totals } = planResults(input);
  const row = (id: string) => rows.find((r) => r.campaignId === id);

  it("compares a Google Ads campaign's spend in its dates with its plan to date", () => {
    expect(row("g1")).toMatchObject({ run: "running", planned: 1100, plannedToDate: 250, spend: 110, spendNote: null });
    expect(row("g1")?.ads).toMatchObject({ conversions: 3, clicks: 30, campaigns: 2 });
    expect(row("g1")?.pace).toBeCloseTo(0.44);
    expect(row("g1")?.costPerConversion).toBeCloseTo(110 / 3);
    expect(row("g1")?.ga4).toEqual({ sessions: 50, engagedSessions: 35, keyEvents: 4, revenue: 0 });
  });

  it("shows GA4 only for Meta, and only in its dates", () => {
    expect(row("m1")).toMatchObject({ spend: null, pace: null, spendNote: "not_google", plannedToDate: 500 });
    expect(row("m1")?.ga4?.sessions).toBe(20);
  });

  it("says why a campaign has no spend to compare", () => {
    expect(row("p1")).toMatchObject({ run: "not_started", plannedToDate: 0, spendNote: "no_match", ga4: { sessions: 0 } });
    expect(row("x1")).toMatchObject({ spendNote: "no_match", plannedToDate: null });
    const noAds = planResults({ ...input, ga4: null, ads: null, adsCurrency: null });
    expect(noAds.rows[0]).toMatchObject({ spendNote: "unavailable", ga4: null });
    expect(noAds.totals).toMatchObject({ ga4: null, spend: null, pace: null, plannedToDateAll: 750 });
    const cad = planResults({ ...input, ga4: null, adsCurrency: "CAD" });
    expect(cad.rows[0]).toMatchObject({ spend: 110, pace: null, spendNote: "currency" });
    expect(cad.totals.spend).toBeNull();
  });

  it("totals what can be compared", () => {
    expect(totals.ga4?.sessions).toBe(70);
    expect(totals).toMatchObject({ spend: 110, paceSpend: 110, plannedToDate: 250, planned: 1100, conversions: 3, plannedToDateAll: 750 });
    expect(totals.pace).toBeCloseTo(0.44);
    expect(paceLevel(totals.pace)).toBe("under");
    expect(paceLevel(1.05)).toBe("on_plan");
    expect(paceLevel(1.2)).toBe("over");
    expect(paceLevel(null)).toBeNull();
  });

  it("exports a row per campaign", () => {
    const response: PlanResultsResponse = {
      window: { state: "ok", start: "2026-07-20", end: through },
      through,
      ga4: { state: "ok" },
      ga4Cut: false,
      ads: { state: "ok", currency: "USD", dataStart: null, dataEnd: null, updatedAt: null, accounts: [], waiting: 0, otherCurrency: 0 },
      rows,
      totals,
      currency: "USD",
    };
    const csv = resultsCsv(response);
    expect(csv[0]).toMatchObject({
      Campaign: "Garage_TaxFreeWeek_MA_Search",
      "Planned to date (USD)": "250.00",
      "Google Ads spend (USD)": "110.00",
      "Spend vs plan to date": "44%",
      "GA4 sessions": "50",
    });
    expect(csv[1]["Google Ads spend (USD)"]).toBe("");
    expect(csv[0]["Shared name"]).toBe("");
  });

  it("leaves campaigns without a budget out of the total's pace, not out of its spend", () => {
    // Not_In_Ads has no budget; before, its spend was divided by the others' plan.
    const withUnbudgeted = planResults({ ...input, ads: adsDays([...adsRows, adsRow("2026-07-22", "5", "Not_In_Ads", 40, 1)]) });
    expect(withUnbudgeted.rows.find((r) => r.campaignId === "x1")).toMatchObject({ spend: 40, pace: null, plannedToDate: null });
    expect(withUnbudgeted.totals).toMatchObject({ spend: 150, paceSpend: 110, plannedToDate: 250, conversions: 4 });
    expect(withUnbudgeted.totals.pace).toBeCloseTo(0.44);
  });

  it("compares spend with the plan for the days the synced data covers", () => {
    // Jul 22 is in the data, but the last sync left it partial: complete through Jul 21.
    const rowsTo22 = [...adsRows, adsRow("2026-07-22", "1", "Garage_TaxFreeWeek_MA_Search", 12, 0)];
    const ended = planResults({ ...input, ads: adsDays(rowsTo22), adsEnd: "2026-07-21" });
    const g1 = ended.rows.find((r) => r.campaignId === "g1");
    expect(g1).toMatchObject({ spend: 110, plannedToDate: 250 });
    // 110 against Jul 20 and 21's 100, not the 250 through Jul 24.
    expect(g1?.pace).toBeCloseTo(1.1);
    expect(ended.totals).toMatchObject({ spend: 110, plannedToDate: 100 });
    // Without the limit the partial day counts.
    expect(planResults({ ...input, ads: adsDays(rowsTo22) }).totals.spend).toBe(122);
    // A day later than `through` changes nothing.
    expect(planResults({ ...input, adsEnd: "2026-08-01" }).totals).toMatchObject({ spend: 110, plannedToDate: 250 });

    // The data starts Jul 21: Jul 21's 65 against Jul 21 to 24's 200.
    const late = planResults({ ...input, adsStart: "2026-07-21" });
    expect(late.rows[0].spend).toBe(65);
    expect(late.rows[0].pace).toBeCloseTo(0.325);
    expect(late.totals).toMatchObject({ spend: 65, plannedToDate: 200 });

    // No complete day yet: nothing to compare.
    const none = planResults({ ...input, adsEnd: "2026-07-19" });
    expect(none.rows[0]).toMatchObject({ spend: 0, pace: null });
    expect(none.totals).toMatchObject({ spend: 0, plannedToDate: 0, pace: null });
  });
});

describe("campaigns that share a name", () => {
  const shared = cleanPlan({
    title: "Brand",
    startDate: "2026-07-01",
    endDate: "2026-07-31",
    currency: "USD",
    campaigns: [
      { id: "a", platform: "google", type: "search", name: "Brand", budget: 10, budgetPeriod: "daily", startDate: "2026-07-01", endDate: "2026-07-10" },
      { id: "b", platform: "google", type: "search", name: " brand", budget: 20, budgetPeriod: "daily", startDate: "2026-07-06", endDate: "2026-07-20" },
      { id: "c", platform: "meta", type: "leads", name: "BRAND", budget: 300, budgetPeriod: "total", startDate: "2026-07-01", endDate: "2026-07-30" },
      { id: "d", platform: "google", type: "search", name: "Other", budget: 5, budgetPeriod: "daily", startDate: "2026-07-01", endDate: "2026-07-30" },
    ],
  });
  const day = (date: string) => ({ date, name: "Brand", sessions: 10, engagedSessions: 5, keyEvents: 1, revenue: 0 });
  const ga4 = ga4Days(["2026-07-01", "2026-07-08", "2026-07-15", "2026-07-25"].map(day));
  const ads = adsDays([
    adsRow("2026-07-02", "1", "Brand", 10, 1),
    adsRow("2026-07-08", "1", "Brand", 30, 1),
    adsRow("2026-07-15", "1", "Brand", 20, 0),
    adsRow("2026-07-22", "1", "Brand", 5, 0),
  ]);
  const { rows, totals } = planResults({ plan: shared, through: "2026-07-24", ga4, ads, adsCurrency: "USD", adsStart: null, adsEnd: null });
  const row = (id: string) => rows.find((r) => r.campaignId === id);

  it("shows each campaign the name's numbers in its own dates, flagged", () => {
    expect(row("a")).toMatchObject({ sharedName: true, spend: 40, ga4: { sessions: 20 } });
    expect(row("b")).toMatchObject({ sharedName: true, spend: 50, ga4: { sessions: 20 } });
    expect(row("c")).toMatchObject({ sharedName: true, spendNote: "not_google", ga4: { sessions: 30 } });
    expect(row("d")).toMatchObject({ sharedName: false });
  });

  it("doesn't compare spend another Google Ads campaign of the plan shares", () => {
    expect(row("a")?.pace).toBeNull();
    expect(row("b")?.pace).toBeNull();
  });

  it("counts each name once in the totals, over the days any of them ran", () => {
    // Before: 20 + 20 + 30 sessions and 40 + 50 spend.
    expect(totals.ga4).toMatchObject({ sessions: 30, keyEvents: 3 });
    expect(totals).toMatchObject({ spend: 60, conversions: 2, paceSpend: 60 });
    // Both budgets for their days: 10 days at 10 and 15 at 20.
    expect(totals.plannedToDate).toBe(400);
    expect(totals.pace).toBeCloseTo(0.15);
  });
});
