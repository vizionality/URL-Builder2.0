import { describe, it, expect } from "vitest";
import { isNavActive, NAV_ITEMS, UTM_TABS } from "@/lib/nav";

// The labels of the sidebar items highlighted on a (client-relative) page.
const active = (path: string) => NAV_ITEMS.filter((item) => isNavActive(item, path)).map((item) => item.label);

describe("sidebar items", () => {
  it("lists the UTM Builder once, its tabs folded into it", () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      "Dashboard",
      "UTM Builder",
      "Campaigns",
      "Ad Grants Health",
      "Media Library",
      "Impact Test",
      "Campaign Plans",
      "Content",
      "Campaign Performance",
      "Audiences",
      "Reports",
      "Clients",
      "Signals",
      "Screener",
      "Onboarding",
      "Integrations",
      "Team",
      "Activity",
    ]);
    for (const tab of UTM_TABS.slice(1)) expect(NAV_ITEMS.some((item) => item.href === tab.href)).toBe(false);
  });

  it("starts the tabs on the UTM Builder's own page, for analysts and up", () => {
    const item = NAV_ITEMS.find((i) => i.label === "UTM Builder");
    expect(UTM_TABS.map((t) => t.label)).toEqual(["Single URL", "Bulk Builder", "Campaign Creator", "UTM Options"]);
    expect(UTM_TABS[0].href).toBe(item?.href);
    expect(item?.minRole).toBe("analyst");
  });

  it("highlights the UTM Builder on each of its tabs, and nothing else", () => {
    for (const tab of UTM_TABS) {
      expect(active(tab.href)).toEqual(["UTM Builder"]);
      expect(active(`${tab.href}/more`)).toEqual(["UTM Builder"]);
    }
  });

  it("leaves it alone on pages whose address only starts the same way", () => {
    expect(active("/campaign-plans")).toEqual(["Campaign Plans"]);
    expect(active("/campaign-plans/abc")).toEqual(["Campaign Plans"]);
    expect(active("/campaign-performance")).toEqual(["Campaign Performance"]);
    expect(active("/apps")).toEqual([]);
    expect(active("/options-old")).toEqual([]);
  });

  it("highlights exactly one item on each item's own page and the pages below it", () => {
    for (const item of NAV_ITEMS) expect(active(item.href)).toEqual([item.label]);
    expect(active("/dashboard/ai")).toEqual(["Dashboard"]);
    expect(active("/integrations/google-ads")).toEqual(["Integrations"]);
    expect(active("/account")).toEqual([]);
  });
});
