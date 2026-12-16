import { describe, expect, it } from "vitest";
import { EXTRA_SPECS, parseFunnel } from "@/lib/extra-widgets";
import { defaultLayoutFor } from "@/lib/dashboard-pages";
import { DEFAULT_LAYOUT, EXTRA_WIDGET_IDS, WIDGET_BY_ID } from "@/lib/dashboard-widgets";

const row = (range: string, values: number[]) => ({
  dimensionValues: [{ value: range }],
  metricValues: values.map((v) => ({ value: String(v) })),
});

describe("Ecommerce summary", () => {
  it("asks GA4 for the four ecommerce steps and sessions, with the previous period", () => {
    const body = EXTRA_SPECS.ecommerce.body({ current: [], withPrev: [{ startDate: "a", endDate: "b" }], keyMetric: "keyEvents", filter: {} }) as { metrics: { name: string }[] };
    expect(body.metrics.map((m) => m.name)).toEqual(["itemViewEvents", "addToCarts", "checkouts", "ecommercePurchases", "sessions"]);
  });

  it("reads each step and purchases per session", () => {
    const d = parseFunnel([row("date_range_0", [1200, 300, 120, 30, 6000]), row("date_range_1", [1000, 250, 100, 20, 5000])]);
    expect(d.steps).toEqual([
      { label: "View item", value: 1200, prev: 1000 },
      { label: "Add to cart", value: 300, prev: 250 },
      { label: "Begin checkout", value: 120, prev: 100 },
      { label: "Purchase", value: 30, prev: 20 },
    ]);
    expect(d.rate).toEqual({ value: 0.005, prev: 0.004 });
    expect(parseFunnel([]).rate).toEqual({ value: null, prev: null });
  });

  it("is a catalog card served with the other extra widgets", () => {
    expect(WIDGET_BY_ID.get("ecommerce")?.size).toBe("full");
    expect(EXTRA_WIDGET_IDS).toContain("ecommerce");
    expect(DEFAULT_LAYOUT).not.toContain("ecommerce");
  });

  it("sits under the Summary in an e-commerce client's default dashboard", () => {
    const main = defaultLayoutFor({ kind: "main" }, { ecommerce: true });
    const first = main.findIndex((id) => !id.startsWith("sc."));
    expect(main[first]).toBe("ecommerce");
    expect(main[first + 1]).toBe("goals");
    expect(main).not.toContain("sc.generateLead");
    expect(defaultLayoutFor({ kind: "main" })).toContain("sc.generateLead");
    expect(defaultLayoutFor({ kind: "ai" }, { ecommerce: true })).toContain("ecommerce");
    expect(defaultLayoutFor({ kind: "main" })).toEqual(DEFAULT_LAYOUT);
    expect(defaultLayoutFor({ kind: "custom", id: "abc12345" }, { ecommerce: true })).toEqual([]);
  });
});
