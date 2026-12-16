import { describe, expect, it } from "vitest";
import { CHART_SYSTEM, chartAnswer, chartPrompt, firstJsonObject, pickFrom } from "@/lib/ai-chart";
import { CHART_WIDGET_BY_ID, METRIC_BY_ID } from "@/lib/chart-widgets";

describe("the menu", () => {
  it("offers conversion rate, revenue and purchases as metrics", () => {
    expect(METRIC_BY_ID.get("keyEventRate")?.ga).toBe("sessionKeyEventRate");
    expect(METRIC_BY_ID.get("revenue")?.ga).toBe("totalRevenue");
    expect(METRIC_BY_ID.get("purchases")?.ga).toBe("ecommercePurchases");
    expect(CHART_WIDGET_BY_ID.has("c.line.keyEventRate")).toBe(true);
  });

  it("tells Claude the ids and keeps the request as data", () => {
    expect(CHART_SYSTEM).toContain("keyEventRate (Key event rate (conversion rate))");
    expect(CHART_SYSTEM).toContain("device (Device)");
    expect(chartPrompt("  conversion rate as a line  ")).toBe("<request>\nconversion rate as a line\n</request>");
    expect(chartPrompt("x".repeat(500)).length).toBeLessThan(330);
  });
});

describe("reading Claude's answer", () => {
  it("finds the first JSON object, braces in strings included", () => {
    expect(firstJsonObject('Sure: {"chart":"line","metric":"sessions"} done')).toEqual({ chart: "line", metric: "sessions" });
    expect(firstJsonObject('{"cannot":"a {b} c"}')).toEqual({ cannot: "a {b} c" });
    expect(firstJsonObject("no json here")).toBeNull();
    expect(firstJsonObject("{broken")).toBeNull();
  });

  it("reads a long run of braces in one pass", () => {
    const t0 = Date.now();
    firstJsonObject("{".repeat(50_000));
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("turns conversion rate on a line chart into the card", () => {
    expect(chartAnswer('{"chart":"line","metric":"keyEventRate"}')).toEqual({
      ok: true,
      pick: { id: "c.line.keyEventRate", title: "Key event rate (conversion rate) over time", metric: null, grain: null, note: null },
    });
  });

  it("keeps a grain for time charts only", () => {
    expect(pickFrom({ chart: "bar", metric: "sessions", grain: "week" }, null)?.grain).toBe("week");
    expect(pickFrom({ chart: "number", metric: "sessions", grain: "week" }, null)?.grain).toBeNull();
    expect(pickFrom({ chart: "line", metric: "sessions", grain: "hour" }, null)?.grain).toBeNull();
  });

  it("sets the card's metric for breakdowns and maps", () => {
    expect(pickFrom({ chart: "pie", dimension: "device", metric: "keyEvents" }, null)).toMatchObject({
      id: "c.pie.device",
      metric: "keyEvents",
      title: "Device (Key events)",
    });
    expect(pickFrom({ chart: "hbar", dimension: "source" }, null)?.metric).toBe("sessions");
    expect(pickFrom({ chart: "table", dimension: "campaign", metric: "sessions" }, null)).toMatchObject({ id: "c.table.campaign", metric: null });
    expect(pickFrom({ chart: "map", metric: "newUsers" }, null)).toMatchObject({ id: "c.map.world", metric: "newUsers" });
  });

  it("refuses anything off the menu", () => {
    expect(pickFrom({ chart: "line", metric: "adSpend" }, null)).toBeNull();
    expect(pickFrom({ chart: "pie", dimension: "weather" }, null)).toBeNull();
    expect(pickFrom({ chart: "radar", metric: "sessions" }, null)).toBeNull();
    expect(chartAnswer('{"chart":"line","metric":"adSpend"}')).toMatchObject({ ok: false });
  });

  it("says why it can't, or offers the closest chart with the reason", () => {
    expect(chartAnswer('{"cannot":"Google Ads spend isn\'t in GA4."}')).toEqual({ ok: false, message: "Google Ads spend isn't in GA4." });
    const close = chartAnswer('{"cannot":"There is no hourly view; here it is by day.","chart":"line","metric":"sessions"}');
    expect(close).toMatchObject({ ok: true, pick: { id: "c.line.sessions", note: "There is no hourly view; here it is by day." } });
    expect(chartAnswer("I can't help")).toMatchObject({ ok: false });
  });
});
