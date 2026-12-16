import { describe, expect, it } from "vitest";
import { EXTRA_SPECS } from "@/lib/extra-widgets";
import { defaultLayoutFor } from "@/lib/dashboard-pages";
import { DEFAULT_LAYOUT, ECOMMERCE_SCORECARDS, EXTRA_WIDGET_IDS, layoutBlocks, normalizeLayout } from "@/lib/dashboard-widgets";
import { askMetricFor, partsOf, valueOf } from "@/lib/explain";
import { metricInQuestion } from "@/lib/ask-question";

const row = (range: string, values: number[]) => ({
  dimensionValues: [{ value: range }],
  metricValues: values.map((v) => ({ value: String(v) })),
});
const ctx = { current: [], withPrev: [{ startDate: "a", endDate: "b" }], keyMetric: "keyEvents", filter: {} };

describe("Ecommerce summary", () => {
  it("is five scorecards served with the other extra widgets", () => {
    expect(ECOMMERCE_SCORECARDS).toEqual(["sc.itemViews", "sc.addToCarts", "sc.checkouts", "sc.purchases", "sc.purchaseRate", "sc.addToCartRate"]);
    for (const id of ECOMMERCE_SCORECARDS) expect(EXTRA_WIDGET_IDS).toContain(id);
    const metric = (id: string) => (EXTRA_SPECS[id].body(ctx) as { metrics: { name: string }[] }).metrics.map((m) => m.name);
    expect(metric("sc.itemViews")).toEqual(["itemViewEvents"]);
    expect(metric("sc.purchaseRate")).toEqual(["ecommercePurchases", "sessions"]);
    expect(metric("sc.addToCartRate")).toEqual(["addToCarts", "sessions"]);
  });

  it("works out purchases per session as a percent", () => {
    const d = EXTRA_SPECS["sc.purchaseRate"].parse([row("date_range_0", [30, 6000]), row("date_range_1", [20, 5000])]);
    expect(d).toEqual({ kind: "score", value: 0.5, prev: 0.4, format: "percent" });
  });

  it("keeps its own row, apart from the Summary", () => {
    const layout = ["sc.views", "sc.sessions", ...ECOMMERCE_SCORECARDS, "goals"];
    const blocks = layoutBlocks(layout);
    expect(blocks.map((b) => (b.kind === "scorecards" ? `${b.group}:${b.ids.length}` : b.kind))).toEqual(["summary:2", "ecommerce:6", "widget"]);
    expect(normalizeLayout(layout, {}).ids).toEqual(layout);
    // A summary scorecard added later still joins the Summary row.
    expect(layoutBlocks([...layout, "sc.newUsers"])[0]).toEqual({ kind: "scorecards", group: "summary", ids: ["sc.views", "sc.sessions", "sc.newUsers"] });
  });

  it("sits under the Summary in an e-commerce client's default dashboard, without Generate Lead", () => {
    const main = defaultLayoutFor({ kind: "main" }, { ecommerce: true });
    const first = main.indexOf("sc.itemViews");
    expect(main.slice(first, first + 6)).toEqual(ECOMMERCE_SCORECARDS);
    expect(main[first + 6]).toBe("goals");
    expect(main).not.toContain("sc.generateLead");
    expect(defaultLayoutFor({ kind: "main" })).toEqual(DEFAULT_LAYOUT);
    expect(defaultLayoutFor({ kind: "ai" }, { ecommerce: true })).toContain("sc.purchaseRate");
    expect(defaultLayoutFor({ kind: "custom", id: "abc12345" }, { ecommerce: true })).toEqual([]);
  });

  it("has Ask AI on each card", () => {
    expect(askMetricFor("sc.addToCarts")).toBe("addToCarts");
    expect(askMetricFor("sc.purchaseRate")).toBe("purchaseRate");
    expect(valueOf("purchaseRate", partsOf("purchaseRate", { ecommercePurchases: 30, sessions: 6000 }))).toBe(0.005);
    expect(metricInQuestion("why did purchases drop in october")).toBe("purchases");
    expect(metricInQuestion("what happened to add to carts last week")).toBe("addToCarts");
    expect(metricInQuestion("purchase conversion rate in Q3")).toBe("purchaseRate");
    expect(metricInQuestion("why is the add to cart rate down")).toBe("addToCartRate");
    expect(askMetricFor("sc.addToCartRate")).toBe("addToCartRate");
  });
});
