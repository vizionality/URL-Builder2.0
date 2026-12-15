import { describe, expect, it } from "vitest";
import { audiencesCsv, change, hasDemographics, previousRange, rowsByName, totalsOf, type AudiencesResponse } from "@/lib/audiences";

const row = (name: string, range: 0 | 1, m: [number, number, number, number, number]) => ({
  dimensionValues: [{ value: name }, { value: `date_range_${range}` }],
  metricValues: m.map((v) => ({ value: String(v) })),
});

describe("previousRange", () => {
  it("is the same number of days just before", () => {
    expect(previousRange("2026-12-01", "2026-12-28")).toEqual({ prevStart: "2026-11-03", prevEnd: "2026-11-30" });
    expect(previousRange("2026-03-01", "2026-03-01")).toEqual({ prevStart: "2026-02-28", prevEnd: "2026-02-28" });
  });
});

describe("rowsByName", () => {
  it("joins both ranges by name, most sessions first, placeholders last", () => {
    const rows = rowsByName([
      row("Past donors", 0, [40, 50, 40, 10, 500]),
      row("Past donors", 1, [30, 40, 30, 8, 400]),
      row("(other)", 0, [900, 1000, 500, 20, 0]),
      row("Newsletter", 0, [80, 90, 60, 5, 0]),
      row("Gone", 1, [1, 2, 1, 0, 0]),
      row("Empty", 0, [0, 0, 0, 0, 0]),
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Newsletter", "Past donors", "Gone", "(other)"]);
    expect(rows[1]).toMatchObject({ cur: { sessions: 50, keyEvents: 10, revenue: 500 }, prev: { sessions: 40 }, placeholder: false });
    expect(rows[3].placeholder).toBe(true);
  });
});

describe("totalsOf and change", () => {
  it("reads the totals per range and the change", () => {
    const t = totalsOf([
      { dimensionValues: [{ value: "date_range_0" }], metricValues: ["10", "20", "10", "2", "0"].map((value) => ({ value })) },
      { dimensionValues: [{ value: "date_range_1" }], metricValues: ["5", "10", "5", "1", "0"].map((value) => ({ value })) },
    ]);
    expect(t.cur.sessions).toBe(20);
    expect(t.prev.sessions).toBe(10);
    expect(change(20, 10)).toBe(1);
    expect(change(5, 0)).toBeNull();
  });
});

describe("hasDemographics", () => {
  it("is false when GA4 has only placeholders", () => {
    expect(hasDemographics(rowsByName([row("unknown", 0, [5, 5, 1, 0, 0])]))).toBe(false);
    expect(hasDemographics(rowsByName([row("25-34", 0, [5, 5, 1, 0, 0])]))).toBe(true);
  });
});

describe("audiencesCsv", () => {
  it("writes every breakdown with its label", () => {
    const d: AudiencesResponse = {
      startDate: "2026-12-01",
      endDate: "2026-12-28",
      prevStart: "2026-11-03",
      prevEnd: "2026-11-30",
      ga4: { state: "ok" },
      currency: "USD",
      total: null,
      audiences: rowsByName([row("Past donors", 0, [40, 50, 40, 10, 500])]),
      age: rowsByName([row("25-34", 0, [5, 8, 4, 1, 0])]),
      gender: [],
      interests: [],
      ads: { state: "none" },
    };
    const csv = audiencesCsv(d);
    expect(csv.map((r) => [r.Breakdown, r.Name])).toEqual([
      ["Audience", "Past donors"],
      ["Age", "25-34"],
    ]);
    expect(csv[0]).toMatchObject({ "Key event rate %": "20.00", "Revenue (USD)": "500.00", "Engagement rate %": "80.00" });
  });
});
