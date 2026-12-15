import { describe, expect, it } from "vitest";
import { GRANT_DAILY_USD, grantCheck, grantFrom, monthDays, type GrantRow } from "@/lib/ad-grants";
import { addDays } from "@/lib/dates";

// One row a day from start to end with the given numbers.
function days(start: string, end: string, r: { impressions: number; clicks: number; conversions?: number; cost?: number; smart?: boolean }): GrantRow[] {
  const rows: GrantRow[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    rows.push({
      date: d,
      channel_type: r.smart ? "SMART" : "SEARCH",
      impressions: r.impressions,
      clicks: r.clicks,
      conversions: r.conversions ?? 0,
      cost_micros: String((r.cost ?? 0) * 1_000_000),
    });
  }
  return rows;
}

describe("monthDays", () => {
  it("knows month lengths, leap years included", () => {
    expect(monthDays("2026-02")).toEqual({ first: "2026-02-01", last: "2026-02-28", days: 28 });
    expect(monthDays("2028-02").days).toBe(29);
    expect(monthDays("2026-12").last).toBe("2026-12-31");
  });
  it("starts the check 12 months before this one", () => {
    expect(grantFrom("2026-12-15")).toBe("2025-12-01");
    expect(grantFrom("2026-01-31")).toBe("2025-01-01");
  });
});

describe("grantCheck", () => {
  const base = { today: "2026-12-15", dataStart: "2026-01-01", dataEnd: "2026-12-14" };

  it("lists 13 months newest first, the current one counted through the last complete day", () => {
    const c = grantCheck([], base);
    expect(c.months).toHaveLength(13);
    expect(c.months[0]).toMatchObject({ month: "2026-12", current: true, from: "2026-12-01", through: "2026-12-14", daysCounted: 14, coverage: "partial" });
    expect(c.months[1]).toMatchObject({ month: "2026-11", coverage: "full", daysCounted: 30 });
    expect(c.months[12]).toMatchObject({ month: "2025-12", coverage: "none", from: null, daysCounted: 0, ctr: null, unused: null });
  });

  it("leaves days outside the counted range out, and months before the data start unknown", () => {
    const rows = [...days("2026-03-01", "2026-03-31", { impressions: 100, clicks: 10 }), ...days("2026-12-15", "2026-12-15", { impressions: 100, clicks: 0 })];
    const c = grantCheck(rows, { ...base, dataStart: "2026-03-10" });
    const march = c.months.find((m) => m.month === "2026-03")!;
    expect(march).toMatchObject({ coverage: "partial", from: "2026-03-10", daysCounted: 22, impressions: 2200, clicks: 220, unused: null });
    expect(c.months.find((m) => m.month === "2026-02")!.coverage).toBe("none");
    expect(c.months[0].impressions).toBe(0);
  });

  it("is on target at 5% or more", () => {
    const rows = [...days("2026-10-01", "2026-12-14", { impressions: 100, clicks: 5 })];
    const c = grantCheck(rows, base);
    expect(c.months[1].ctr).toBeCloseTo(0.05);
    expect(c.ctrStatus).toBe("on_target");
  });

  it("is at risk when this month is under 5% so far", () => {
    const rows = [...days("2026-10-01", "2026-11-30", { impressions: 100, clicks: 6 }), ...days("2026-12-01", "2026-12-14", { impressions: 100, clicks: 4 })];
    expect(grantCheck(rows, base).ctrStatus).toBe("at_risk");
  });

  it("flags last month under 5%, then two months in a row", () => {
    const ok = days("2026-10-01", "2026-10-31", { impressions: 100, clicks: 6 });
    const low = days("2026-11-01", "2026-12-14", { impressions: 100, clicks: 3 });
    expect(grantCheck([...ok, ...low], base).ctrStatus).toBe("under_last_month");
    const lowOct = days("2026-10-01", "2026-10-31", { impressions: 100, clicks: 3 });
    expect(grantCheck([...lowOct, ...low], base).ctrStatus).toBe("two_months");
  });

  it("leaves Smart campaigns out of the click-through rate, not out of spend", () => {
    const rows = [
      ...days("2026-11-01", "2026-11-30", { impressions: 100, clicks: 6, cost: 100 }),
      ...days("2026-11-01", "2026-11-30", { impressions: 1000, clicks: 1, cost: 50, smart: true }),
    ];
    const nov = grantCheck(rows, base).months[1];
    expect(nov.ctr).toBeCloseTo(0.06);
    expect(nov.impressions).toBe(33000);
    expect(nov.spend).toBeCloseTo(4500);
  });

  it("is unknown without data, and before the first sync", () => {
    expect(grantCheck([], base).ctrStatus).toBe("unknown");
    const c = grantCheck([], { today: "2026-12-15", dataStart: null, dataEnd: null });
    expect(c.months.every((m) => m.coverage === "none")).toBe(true);
    expect(c.ctrStatus).toBe("unknown");
    expect(c.conversionStatus).toBe("unknown");
  });

  it("warns about a month without conversions", () => {
    const nov = days("2026-11-01", "2026-11-30", { impressions: 100, clicks: 6 });
    expect(grantCheck(nov, base).conversionStatus).toBe("none_last_month");
    const novConv = days("2026-11-01", "2026-11-30", { impressions: 100, clicks: 6, conversions: 1 });
    expect(grantCheck(novConv, base).conversionStatus).toBe("none_yet");
    const dec = days("2026-12-01", "2026-12-14", { impressions: 100, clicks: 6, conversions: 1 });
    expect(grantCheck([...novConv, ...dec], base).conversionStatus).toBe("ok");
  });

  it("works out the grant used, unused and where this month is heading", () => {
    const rows = [...days("2026-11-01", "2026-11-30", { impressions: 100, clicks: 6, cost: 200 }), ...days("2026-12-01", "2026-12-14", { impressions: 100, clicks: 6, cost: 300 })];
    const [dec, nov] = grantCheck(rows, base).months;
    expect(nov.budget).toBe(GRANT_DAILY_USD * 30);
    expect(nov.spend).toBeCloseTo(6000);
    expect(nov.unused).toBeCloseTo(GRANT_DAILY_USD * 30 - 6000);
    expect(nov.projected).toBeNull();
    expect(dec.projected).toBeCloseTo(300 * 31);
    expect(dec.unused).toBeCloseTo(GRANT_DAILY_USD * 31 - 9300);
  });

  it("treats a last month the sync hasn't finished as partial", () => {
    const c = grantCheck([], { today: "2026-12-01", dataStart: "2026-01-01", dataEnd: "2026-11-29" });
    expect(c.months[0]).toMatchObject({ current: true, coverage: "none", daysCounted: 0 });
    expect(c.months[1]).toMatchObject({ coverage: "partial", through: "2026-11-29", unused: null });
  });
});
