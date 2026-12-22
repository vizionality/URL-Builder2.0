import { describe, it, expect } from "vitest";
import { tierAllows } from "@/lib/tiers";
import { isNavActive, NAV_ITEMS, navSections, UTM_TABS } from "@/lib/nav";

// The labels of the sidebar items highlighted on a (client-relative) page.
const active = (path: string) => NAV_ITEMS.filter((item) => isNavActive(item, path)).map((item) => item.label);

describe("sidebar items", () => {
  it("lists the UTM Builder once, its tabs folded into it", () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      "Dashboard",
      "Audiences",
      "Reports",
      "Donations",
      "Form submissions",
      "Signals",
      "UTM Builder",
      "Campaign Plans",
      "Content",
      "Media Library",
      "Impact Test",
      "Competitor Ads",
      "Search Terms",
      "Ad Grants Health",
      "Campaign Audit",
      "Onboarding",
      "Activity",
      "Team",
      "Clients",
      "Integrations",
    ]);
    for (const tab of UTM_TABS.slice(1)) expect(NAV_ITEMS.some((item) => item.href === tab.href)).toBe(false);
  });

  it("groups the sidebar under headings, then the account's own pages and setup", () => {
    const groups = (items: typeof NAV_ITEMS) => navSections(items).map((g) => [g.title, g.items.map((i) => i.label)]);
    expect(groups(NAV_ITEMS)).toEqual([
      ["Reporting", ["Dashboard", "Audiences", "Reports", "Donations", "Form submissions", "Signals"]],
      ["Plan and build", ["UTM Builder", "Campaign Plans", "Content", "Media Library", "Impact Test", "Competitor Ads"]],
      ["Paid ads", ["Search Terms", "Ad Grants Health", "Campaign Audit"]],
      [null, ["Onboarding", "Activity", "Team", "Clients"]],
      [null, ["Integrations"]],
    ]);
    // A viewer has no UTM Builder, Clients alone under the line and no setup section.
    const viewer = groups(NAV_ITEMS.filter((i) => !i.minRole || i.minRole === "viewer"));
    expect(viewer[1]).toEqual(["Plan and build", ["Campaign Plans", "Content", "Media Library", "Impact Test", "Competitor Ads"]]);
    expect(viewer.slice(3)).toEqual([[null, ["Clients"]]]);
  });

  it("marks Donations, Form submissions and Ad Grants Health as nonprofit only", () => {
    expect(NAV_ITEMS.filter((i) => i.onlyFor === "nonprofit").map((i) => i.label)).toEqual(["Donations", "Form submissions", "Ad Grants Health"]);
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

describe("the Screener", () => {
  it("is parked: off the sidebar, and its old links open on every plan, to reach the Dashboard", () => {
    expect(NAV_ITEMS.some((i) => i.href === "/screener")).toBe(false);
    for (const tier of ["trial", "essentials", "full"] as const) expect(tierAllows("/c/acme/screener", tier)).toBe(true);
  });
});
