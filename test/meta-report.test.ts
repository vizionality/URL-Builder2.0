import { describe, expect, it } from "vitest";
import {
  buildMetaReport,
  deriveMeta,
  formatMeta,
  metaCsvRows,
  metaDataEnd,
  metaDeltaTone,
  metaDeltas,
  metaScorecards,
  metaTrend,
  objectiveLabel,
  sortMetaCampaigns,
  EMPTY_META,
  type MetaStoredRow,
} from "@/lib/meta-report";

const row = (o: Partial<MetaStoredRow> & { date: string; campaign_id: string }): MetaStoredRow => ({
  ad_account_id: "111",
  campaign_name: `C${o.campaign_id}`,
  objective: "OUTCOME_LEADS",
  spend: 0,
  impressions: 0,
  clicks: 0,
  link_clicks: 0,
  leads: 0,
  purchases: 0,
  purchase_value: 0,
  ...o,
});

const RANGE = { start: "2026-12-08", end: "2026-12-14", prevStart: "2026-12-01", prevEnd: "2026-12-07" };

describe("buildMetaReport", () => {
  it("sums the range and the previous period, zero-filling days", () => {
    const r = buildMetaReport(
      [
        row({ date: "2026-12-02", campaign_id: "1", spend: "10", leads: "1" }),
        row({ date: "2026-12-08", campaign_id: "1", spend: "20.5", impressions: "1000", link_clicks: "10", leads: "2" }),
        row({ date: "2026-12-10", campaign_id: "2", spend: 5, impressions: 500, link_clicks: 5, purchases: 1, purchase_value: 40 }),
      ],
      { ...RANGE, dataStart: "2026-12-01" }
    );
    expect(r.totals).toEqual({ spend: 25.5, impressions: 1500, clicks: 0, linkClicks: 15, leads: 2, purchases: 1, purchaseValue: 40 });
    expect(r.previous?.spend).toBe(10);
    expect(r.daily).toHaveLength(7);
    expect(r.daily[2]).toMatchObject({ date: "2026-12-10", spend: 5 });
    expect(r.campaigns.map((c) => c.campaignId)).toEqual(["1", "2"]);
  });

  it("doesn't compare a previous period the data doesn't reach", () => {
    const r = buildMetaReport([row({ date: "2026-12-09", campaign_id: "1", spend: 3 })], { ...RANGE, dataStart: "2026-12-05" });
    expect(r.previous).toBeNull();
    const later = buildMetaReport([row({ date: "2026-12-12", campaign_id: "1", spend: 3 })], { ...RANGE, dataStart: "2026-12-11" });
    expect(later.daily[0].date).toBe("2026-12-11");
  });

  it("keeps the latest name for a renamed campaign", () => {
    const r = buildMetaReport(
      [row({ date: "2026-12-09", campaign_id: "1", campaign_name: "Old" }), row({ date: "2026-12-11", campaign_id: "1", campaign_name: "New" })],
      { ...RANGE, dataStart: "2026-12-01" }
    );
    expect(r.campaigns[0].name).toBe("New");
  });
});

describe("metrics", () => {
  it("derives ratios from sums, null without a base", () => {
    const m = deriveMeta({ spend: 50, impressions: 10000, clicks: 300, linkClicks: 200, leads: 5, purchases: 2, purchaseValue: 150 });
    expect(m.ctr).toBeCloseTo(0.02);
    expect(m.cpc).toBeCloseTo(0.25);
    expect(m.cpm).toBeCloseTo(5);
    expect(m.costPerLead).toBe(10);
    expect(m.roas).toBe(3);
    expect(deriveMeta(EMPTY_META)).toMatchObject({ ctr: null, cpc: null, cpm: null, costPerLead: null, roas: null });
  });

  it("shows sales cards only when there are purchases", () => {
    expect(metaScorecards({ ...EMPTY_META, leads: 3 }, null)).toContain("costPerLead");
    expect(metaScorecards({ ...EMPTY_META, purchases: 1 }, null)).toContain("roas");
    expect(metaScorecards(EMPTY_META, { ...EMPTY_META, purchases: 2 })).toContain("purchases");
  });

  it("reads changes the right way round", () => {
    const d = metaDeltas({ ...EMPTY_META, spend: 20, leads: 4 }, { ...EMPTY_META, spend: 10, leads: 4 });
    expect(d.spend).toBe(100);
    expect(metaDeltaTone("spend", d.spend)).toBe("neutral");
    expect(metaDeltaTone("costPerLead", d.costPerLead)).toBe("bad");
    expect(metaDeltaTone("leads", 10)).toBe("good");
    expect(metaDeltas(EMPTY_META, null).spend).toBeNull();
  });

  it("rolls days up to weeks before deriving ratios", () => {
    const days = [
      { date: "2026-12-07", ...EMPTY_META, spend: 10, linkClicks: 10 },
      { date: "2026-12-08", ...EMPTY_META, spend: 30, linkClicks: 10 },
    ];
    expect(metaTrend(days, "day", "cpc").map((p) => p.value)).toEqual([1, 3]);
    expect(metaTrend(days, "week", "cpc")).toEqual([{ date: "2026-12-06", value: 2 }]);
  });
});

describe("campaigns and display", () => {
  it("sorts with missing values last and labels objectives", () => {
    const a = { adAccountId: "1", campaignId: "a", name: "A", objective: "OUTCOME_SALES", ...EMPTY_META, spend: 10, leads: 2 };
    const b = { adAccountId: "1", campaignId: "b", name: "B", objective: null, ...EMPTY_META, spend: 5 };
    expect(sortMetaCampaigns([a, b], "costPerLead", "asc").map((c) => c.campaignId)).toEqual(["a", "b"]);
    expect(sortMetaCampaigns([a, b], "spend", "asc").map((c) => c.campaignId)).toEqual(["b", "a"]);
    expect(objectiveLabel("OUTCOME_SALES")).toBe("Sales");
    expect(objectiveLabel(null)).toBe("Other");
    expect(objectiveLabel("OUTCOME_SOMETHING_NEW")).toBe("Something new");
  });

  it("formats and exports", () => {
    expect(formatMeta("spend", 1234.5, "USD")).toBe("$1,234.50");
    expect(formatMeta("ctr", 0.0123, null)).toBe("1.23%");
    expect(formatMeta("roas", 2.5, null)).toBe("2.50x");
    expect(formatMeta("leads", 3, null)).toBe("3");
    expect(formatMeta("cpc", null, "USD")).toBe("n/a");
    const csv = metaCsvRows([{ adAccountId: "9", campaignId: "c", name: "N", objective: "OUTCOME_LEADS", ...EMPTY_META, spend: 10, leads: 2 }], () => "Acct", "USD");
    expect(csv[0]).toMatchObject({ "Ad account": "Acct", Campaign: "N", Objective: "Leads", Spend: "10.00", "Cost per lead": "5.00", ROAS: "0.00", "Link CTR": "" });
  });

  it("finds the last complete day in the account's time zone", () => {
    expect(metaDataEnd("America/New_York", "2026-12-16T10:30:00Z")).toBe("2026-12-15");
    expect(metaDataEnd(null, null)).toBeNull();
  });
});
