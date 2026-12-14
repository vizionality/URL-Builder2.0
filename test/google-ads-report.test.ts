import { describe, expect, it } from "vitest";
import { syncWindow } from "@/lib/google-ads-core";
import {
  ADS_METRICS,
  ADS_SCORECARDS,
  EMPTY_BASE,
  adsDataEnd,
  adsDataStart,
  bucketAdsDays,
  buildAdsReport,
  campaignCsvRows,
  channelLabel,
  currencyGroups,
  deltaTone,
  deriveMetrics,
  formatMetric,
  formatMoney,
  metricDeltas,
  parseAdsMetric,
  pickScope,
  scopeCoverage,
  sortCampaigns,
  statusLabel,
  trendPoints,
  type AdsCampaign,
  type AdsDay,
  type AdsStoredRow,
} from "@/lib/google-ads-report";

function row(over: Partial<AdsStoredRow>): AdsStoredRow {
  return {
    customer_id: "1111111111",
    date: "2026-12-01",
    campaign_id: "1",
    campaign_name: "Brand",
    campaign_status: "ENABLED",
    channel_type: "SEARCH",
    cost_micros: 0,
    impressions: 0,
    clicks: 0,
    conversions: 0,
    conversions_value: 0,
    ...over,
  };
}

function campaign(over: Partial<AdsCampaign>): AdsCampaign {
  return { ...EMPTY_BASE, customerId: "1111111111", campaignId: "1", name: "A", status: "ENABLED", channelType: "SEARCH", ...over };
}

const RANGE = { start: "2026-12-01", end: "2026-12-03", prevStart: "2026-11-28", prevEnd: "2026-11-30" };

describe("buildAdsReport", () => {
  it("sums the range and the previous period, keeping cost in micros", () => {
    const r = buildAdsReport(
      [
        row({ date: "2026-12-01", cost_micros: 1_234_567, impressions: 100, clicks: 10, conversions: 1.5, conversions_value: 30 }),
        row({ date: "2026-12-03", cost_micros: 2_000_000, impressions: 50, clicks: 5, conversions: 0.5, conversions_value: 10 }),
        row({ date: "2026-11-29", cost_micros: 500_000, impressions: 20, clicks: 2, conversions: 1, conversions_value: 4 }),
        row({ date: "2026-11-01", cost_micros: 9_000_000, clicks: 99 }),
        row({ date: "2026-12-04", cost_micros: 9_000_000, clicks: 99 }),
      ],
      RANGE
    );
    expect(r.totals).toEqual({ costMicros: 3_234_567, impressions: 150, clicks: 15, conversions: 2, conversionsValue: 40 });
    expect(r.previous).toEqual({ costMicros: 500_000, impressions: 20, clicks: 2, conversions: 1, conversionsValue: 4 });
  });

  it("zero-fills every day of the range in order", () => {
    const r = buildAdsReport([row({ date: "2026-12-02", clicks: 3 }), row({ date: "2026-12-02", campaign_id: "2", clicks: 4 })], RANGE);
    expect(r.daily.map((d) => [d.date, d.clicks])).toEqual([
      ["2026-12-01", 0],
      ["2026-12-02", 7],
      ["2026-12-03", 0],
    ]);
  });

  it("merges a campaign's days, naming it from its latest day, biggest spend first", () => {
    const r = buildAdsReport(
      [
        row({ date: "2026-12-03", campaign_id: "1", campaign_name: "Brand (new)", campaign_status: "PAUSED", cost_micros: 1_000_000 }),
        row({ date: "2026-12-01", campaign_id: "1", campaign_name: "Brand (old)", campaign_status: "ENABLED", cost_micros: 1_000_000 }),
        row({ date: "2026-12-02", campaign_id: "2", campaign_name: "Generic", cost_micros: 5_000_000 }),
        // The same campaign ID in another account is another campaign.
        row({ date: "2026-12-02", customer_id: "2222222222", campaign_id: "1", campaign_name: "Other", cost_micros: 1_000 }),
      ],
      RANGE
    );
    expect(r.campaigns.map((c) => [c.customerId, c.name, c.status, c.costMicros])).toEqual([
      ["1111111111", "Generic", "ENABLED", 5_000_000],
      ["1111111111", "Brand (new)", "PAUSED", 2_000_000],
      ["2222222222", "Other", "ENABLED", 1_000],
    ]);
  });

  it("reads bigint and numeric columns sent as strings, and treats junk as zero", () => {
    const r = buildAdsReport(
      [row({ cost_micros: "9007199254", impressions: "12", clicks: "3", conversions: "1.25", conversions_value: "abc" })],
      RANGE
    );
    expect(r.totals).toEqual({ costMicros: 9_007_199_254, impressions: 12, clicks: 3, conversions: 1.25, conversionsValue: 0 });
    expect(r.campaigns[0].name).toBe("Brand");
    expect(buildAdsReport([row({ campaign_name: null, campaign_id: "77" })], RANGE).campaigns[0].name).toBe("77");
  });

  it("leaves out days before the synced data starts and drops a comparison it can't make", () => {
    const rows = [
      row({ date: "2026-11-29", clicks: 1 }),
      row({ date: "2026-12-01", clicks: 2 }),
      row({ date: "2026-12-02", clicks: 4 }),
    ];
    const partial = buildAdsReport(rows, { ...RANGE, dataStart: "2026-12-02" });
    expect(partial.totals.clicks).toBe(4);
    expect(partial.daily.map((d) => d.date)).toEqual(["2026-12-02", "2026-12-03"]);
    expect(partial.previous).toBeNull();

    // Data from the 29th covers only part of the previous period: no comparison.
    expect(buildAdsReport(rows, { ...RANGE, dataStart: "2026-11-29" }).previous).toBeNull();
    // Data from its first day: compared.
    const full = buildAdsReport(rows, { ...RANGE, dataStart: "2026-11-28" });
    expect(full.previous?.clicks).toBe(1);
    expect(full.totals.clicks).toBe(6);

    // A range entirely before the data: nothing, and no days.
    const none = buildAdsReport(rows, { ...RANGE, dataStart: "2026-12-10" });
    expect(none.daily).toEqual([]);
    expect(none.totals).toEqual(EMPTY_BASE);
  });
});

describe("synced data coverage", () => {
  it("starts where the first sync's window started, in the account's time zone", () => {
    const now = new Date("2026-12-11T03:00:00Z");
    for (const tz of ["America/Los_Angeles", "Europe/London", "Australia/Sydney", null]) {
      const win = syncWindow({ timeZone: tz, backfilledAt: null, deepSyncedAt: null }, now);
      expect(adsDataStart(tz, now.toISOString())).toBe(win.start);
    }
    // 03:00 UTC is still Dec 10 in Los Angeles.
    expect(adsDataStart("America/Los_Angeles", now.toISOString())).toBe("2026-09-11");
    expect(adsDataStart("UTC", now.toISOString())).toBe("2026-09-12");
    expect(adsDataStart("UTC", null)).toBeNull();
    expect(adsDataStart("UTC", "not a date")).toBeNull();
  });

  it("is complete through the day before the last sync, in the account's time zone", () => {
    // 03:00 UTC is still Dec 10 in Los Angeles, so Dec 10 was still running there.
    expect(adsDataEnd("America/Los_Angeles", "2026-12-11T03:00:00Z")).toBe("2026-12-09");
    expect(adsDataEnd("UTC", "2026-12-11T03:00:00Z")).toBe("2026-12-10");
    // 10:00 UTC is 19:00 in Tokyo: Dec 11 isn't over there until the next sync.
    expect(adsDataEnd("Asia/Tokyo", "2026-12-11T10:00:00Z")).toBe("2026-12-10");
    expect(adsDataEnd("UTC", null)).toBeNull();
    expect(adsDataEnd("UTC", "not a date")).toBeNull();
  });

  it("takes the latest start, the earliest complete day and the oldest sync among synced accounts", () => {
    expect(
      scopeCoverage([
        { timeZone: "UTC", backfilledAt: "2026-12-01T10:00:00Z", lastSyncedAt: "2026-12-11T10:00:00Z" },
        { timeZone: "UTC", backfilledAt: "2026-10-01T10:00:00Z", lastSyncedAt: "2026-12-10T10:00:00Z" },
        { timeZone: "UTC", backfilledAt: null, lastSyncedAt: null },
      ])
    ).toEqual({ dataStart: "2026-09-02", dataEnd: "2026-12-09", updatedAt: "2026-12-10T10:00:00Z" });
    expect(scopeCoverage([])).toEqual({ dataStart: null, dataEnd: null, updatedAt: null });
  });
});

describe("which accounts a report covers", () => {
  const accounts = [
    { customerId: "1", currencyCode: "EUR" },
    { customerId: "2", currencyCode: "USD" },
    { customerId: "3", currencyCode: "USD" },
    { customerId: "4", currencyCode: null },
  ];

  it("groups currencies, most accounts first", () => {
    expect(currencyGroups(accounts)).toEqual([
      { currency: "USD", count: 2 },
      { currency: "", count: 1 },
      { currency: "EUR", count: 1 },
    ]);
  });

  it("never mixes currencies", () => {
    expect(pickScope(accounts, {})).toEqual({ account: null, currency: "USD", customerIds: ["2", "3"] });
    expect(pickScope(accounts, { currency: "EUR" })).toEqual({ account: null, currency: "EUR", customerIds: ["1"] });
    expect(pickScope(accounts, { currency: "" })).toEqual({ account: null, currency: "", customerIds: ["4"] });
    expect(pickScope(accounts, { currency: "GBP" }).currency).toBe("USD");
    expect(pickScope(accounts, { account: "1" })).toEqual({ account: "1", currency: "EUR", customerIds: ["1"] });
    // An account that isn't linked falls back to the default.
    expect(pickScope(accounts, { account: "9", currency: "EUR" })).toEqual({ account: null, currency: "EUR", customerIds: ["1"] });
    expect(pickScope([], {})).toEqual({ account: null, currency: "", customerIds: [] });
  });
});

describe("metrics", () => {
  it("derives ratios from the sums", () => {
    const m = deriveMetrics({ costMicros: 50_000_000, impressions: 1000, clicks: 40, conversions: 4, conversionsValue: 200 });
    expect(m.spend).toBe(50);
    expect(m.ctr).toBeCloseTo(0.04, 10);
    expect(m.cpc).toBeCloseTo(1.25, 10);
    expect(m.costPerConversion).toBeCloseTo(12.5, 10);
    expect(m.roas).toBeCloseTo(4, 10);
  });

  it("has no ratio without a base", () => {
    const m = deriveMetrics({ ...EMPTY_BASE, conversionsValue: 10 });
    expect([m.ctr, m.cpc, m.costPerConversion, m.roas]).toEqual([null, null, null, null]);
    expect(m.spend).toBe(0);
  });

  it("compares with the previous period as a percentage", () => {
    const cur = { costMicros: 20_000_000, impressions: 200, clicks: 20, conversions: 2, conversionsValue: 0 };
    const prev = { costMicros: 10_000_000, impressions: 100, clicks: 0, conversions: 2, conversionsValue: 0 };
    const d = metricDeltas(cur, prev);
    expect(d.spend).toBeCloseTo(100, 10);
    expect(d.costPerConversion).toBeCloseTo(100, 10);
    expect(d.clicks).toBeNull(); // from zero
    expect(d.cpc).toBeNull(); // no clicks before, so no cost per click
    expect(d.conversionsValue).toBe(0);
    expect(d.roas).toBe(0); // 0x both times
    expect(metricDeltas({ ...EMPTY_BASE, conversionsValue: 5 }, { ...EMPTY_BASE, conversionsValue: 5 }).roas).toBeNull(); // no spend
    expect(Object.values(metricDeltas(cur, null)).every((v) => v === null)).toBe(true);
  });

  it("reads lower costs as good and spend as neutral", () => {
    expect(deltaTone("clicks", 5)).toBe("good");
    expect(deltaTone("clicks", -5)).toBe("bad");
    expect(deltaTone("cpc", -5)).toBe("good");
    expect(deltaTone("costPerConversion", 5)).toBe("bad");
    expect(deltaTone("spend", 50)).toBe("neutral");
    expect(deltaTone("roas", null)).toBe("neutral");
    expect(deltaTone("roas", 0)).toBe("neutral");
  });

  it("lists eight scorecards from the known metrics", () => {
    expect(ADS_SCORECARDS).toHaveLength(8);
    for (const id of ADS_SCORECARDS) expect(ADS_METRICS.some((m) => m.id === id)).toBe(true);
    expect(parseAdsMetric("roas", "spend")).toBe("roas");
    expect(parseAdsMetric("bogus", "spend")).toBe("spend");
  });
});

describe("trend", () => {
  const days: AdsDay[] = [
    { date: "2026-12-06", ...EMPTY_BASE, impressions: 10, clicks: 1 }, // Sunday
    { date: "2026-12-07", ...EMPTY_BASE, impressions: 990, clicks: 9 },
    { date: "2026-12-13", ...EMPTY_BASE }, // next Sunday, no impressions
  ];

  it("sums counts per bucket and derives ratios from the sums", () => {
    const weeks = trendPoints(days, "week", "ctr");
    expect(weeks).toEqual([
      { date: "2026-12-06", value: 0.01 },
      { date: "2026-12-13", value: null },
    ]);
    expect(bucketAdsDays(days, "month")).toEqual([{ date: "2026-12-01", ...EMPTY_BASE, impressions: 1000, clicks: 10 }]);
    expect(bucketAdsDays(days, "day")).toBe(days);
    expect(trendPoints(days, "day", "clicks").map((p) => p.value)).toEqual([1, 9, 0]);
  });
});

describe("campaigns", () => {
  const rows = [
    campaign({ campaignId: "1", name: "Beta", costMicros: 3_000_000, clicks: 3, channelType: "SEARCH" }),
    campaign({ campaignId: "2", name: "alpha", costMicros: 1_000_000, clicks: 0, channelType: "PERFORMANCE_MAX" }),
    campaign({ campaignId: "3", name: "Gamma", costMicros: 2_000_000, clicks: 1, channelType: "DISPLAY" }),
  ];

  it("sorts by any column, with missing ratios last either way", () => {
    expect(sortCampaigns(rows, "spend", "desc").map((c) => c.name)).toEqual(["Beta", "Gamma", "alpha"]);
    expect(sortCampaigns(rows, "spend", "asc").map((c) => c.name)).toEqual(["alpha", "Gamma", "Beta"]);
    expect(sortCampaigns(rows, "name", "asc").map((c) => c.name)).toEqual(["alpha", "Beta", "Gamma"]);
    expect(sortCampaigns(rows, "channel", "asc").map((c) => c.name)).toEqual(["Gamma", "alpha", "Beta"]);
    // CPC: Beta $1.00, Gamma $2.00, alpha has no clicks.
    expect(sortCampaigns(rows, "cpc", "desc").map((c) => c.name)).toEqual(["Gamma", "Beta", "alpha"]);
    expect(sortCampaigns(rows, "cpc", "asc").map((c) => c.name)).toEqual(["Beta", "Gamma", "alpha"]);
    expect(rows.map((c) => c.name)).toEqual(["Beta", "alpha", "Gamma"]); // not sorted in place
  });

  it("labels channel types and statuses", () => {
    expect(channelLabel("PERFORMANCE_MAX")).toBe("Performance Max");
    expect(channelLabel("MULTI_CHANNEL")).toBe("App");
    expect(channelLabel("SOMETHING_NEW")).toBe("Something new");
    expect(channelLabel(null)).toBe("Other");
    expect(statusLabel("PAUSED")).toBe("Paused");
    expect(statusLabel("REMOVED")).toBe("Removed");
    expect(statusLabel("ENABLED")).toBeNull();
    expect(statusLabel(null)).toBeNull();
  });

  it("exports plain numbers for spreadsheets", () => {
    const [r] = campaignCsvRows(
      [campaign({ campaignId: "42", name: "Brand", status: "PAUSED", costMicros: 12_345_678, impressions: 1000, clicks: 50, conversions: 2 })],
      () => "Main account",
      "USD"
    );
    expect(r).toEqual({
      Account: "Main account",
      "Account ID": "111-111-1111",
      Campaign: "Brand",
      "Campaign ID": "42",
      Type: "Search",
      Status: "Paused",
      Currency: "USD",
      Cost: "12.35",
      Impressions: "1000",
      Clicks: "50",
      CTR: "5.00%",
      "Avg. CPC": "0.25",
      Conversions: "2.00",
      "Cost per conversion": "6.17",
      "Conversion value": "0.00",
      ROAS: "0.00",
    });
    expect(campaignCsvRows([campaign({})], () => "", null)[0]).toMatchObject({ CTR: "", "Avg. CPC": "", "Cost per conversion": "", ROAS: "" });
  });
});

describe("display formats", () => {
  it("formats money in the account's currency", () => {
    // Tables keep the cents so a column lines up.
    expect(formatMoney(1234.5, "USD")).toBe("$1,234.50");
    expect(formatMoney(54_115, "USD")).toBe("$54,115.00");
    // Scorecards drop them from 10,000.
    expect(formatMoney(9_999.5, "USD", "card")).toBe("$9,999.50");
    expect(formatMoney(12_345.67, "USD", "card")).toBe("$12,346");
    // Axes are short.
    expect(formatMoney(12_345.67, "USD", "axis")).toBe("$12.3K");
    expect(formatMoney(450, "USD", "axis")).toBe("$450");
    expect(formatMoney(0.5, "USD", "axis")).toBe("$0.50");
    expect(formatMoney(0, "USD", "axis")).toBe("$0");
    expect(formatMoney(1234.5, "EUR")).toBe("€1,234.50");
    expect(formatMoney(1234.5, "JPY")).toBe("¥1,235");
    expect(formatMoney(1234.5, null)).toBe("1,234.50");
    expect(formatMoney(12_345.6, null, "card")).toBe("12,346");
    expect(formatMoney(12_345.6, null, "axis")).toBe("12.3K");
    expect(formatMoney(1234.5, "not a code")).toBe("1,234.50");
  });

  it("formats each metric", () => {
    expect(formatMetric("impressions", 12_345.4, "USD")).toBe("12,345");
    expect(formatMetric("impressions", 12_345, "USD", "axis")).toBe("12.3K");
    expect(formatMetric("ctr", 0.0321, "USD")).toBe("3.21%");
    expect(formatMetric("roas", 3.254, "USD")).toBe("3.25x");
    expect(formatMetric("conversions", 12.5, "USD")).toBe("12.50");
    expect(formatMetric("conversions", 0, "USD")).toBe("0.00");
    expect(formatMetric("conversions", 12.5, "USD", "card")).toBe("12.5");
    expect(formatMetric("conversions", 1234.56, "USD", "card")).toBe("1,235");
    expect(formatMetric("conversions", 2.5, "USD", "axis")).toBe("2.5");
    expect(formatMetric("cpc", 1.234, "USD")).toBe("$1.23");
    expect(formatMetric("cpc", null, "USD")).toBe("n/a");
    for (const m of ADS_METRICS) {
      for (const style of ["table", "card", "axis"] as const) {
        expect(formatMetric(m.id, -1234.5, "USD", style)).not.toMatch(/[\u2014\u2013]/);
      }
    }
  });
});
