import { describe, it, expect } from "vitest";
import {
  addPage,
  cleanPages,
  defaultLayoutFor,
  findPage,
  isPageId,
  layoutKey,
  layoutPageQuery,
  legacyLayoutKey,
  MAX_DASHBOARD_PAGES,
  newPageId,
  parseLayoutPage,
  removePage,
  renamePage,
} from "@/lib/dashboard-pages";
import { DEFAULT_LAYOUT } from "@/lib/dashboard-widgets";

describe("layout pages", () => {
  it("reads the main page, AI Overview and custom pages from ?page=", () => {
    expect(parseLayoutPage(null)).toEqual({ kind: "main" });
    expect(parseLayoutPage("")).toEqual({ kind: "main" });
    expect(parseLayoutPage("ai")).toEqual({ kind: "ai" });
    expect(parseLayoutPage("p:k3x9a0bq")).toEqual({ kind: "custom", id: "k3x9a0bq" });
  });

  it("refuses anything else instead of taking it for the main page", () => {
    for (const bad of ["AI", "p:", "p:ABC", "p:a b", "p:../x", "p:a:b", "x", "p:" + "a".repeat(21), "p:k3x9%00"]) {
      expect(parseLayoutPage(bad)).toBeNull();
    }
  });

  it("writes ?page= back the way it reads it", () => {
    for (const p of [{ kind: "main" }, { kind: "ai" }, { kind: "custom", id: "abc123" }] as const) {
      const q = layoutPageQuery(p);
      expect(parseLayoutPage(q ? new URLSearchParams(q).get("page") : null)).toEqual(p);
    }
    expect(layoutPageQuery({ kind: "main" })).toBe("");
  });

  it("keys each page's layout per client", () => {
    expect(layoutKey("acme", { kind: "main" })).toBe("client:acme");
    expect(layoutKey("acme", { kind: "ai" })).toBe("client:acme:ai");
    expect(layoutKey("acme", { kind: "custom", id: "abc123" })).toBe("client:acme:p:abc123");
  });

  it("reads the per-property key from before clients, except for custom pages", () => {
    expect(legacyLayoutKey("123456", { kind: "main" })).toBe("123456");
    expect(legacyLayoutKey("123456", { kind: "ai" })).toBe("123456:ai");
    expect(legacyLayoutKey("123456", { kind: "custom", id: "abc" })).toBeNull();
  });

  it("starts custom pages empty and the others with the default layout", () => {
    expect(defaultLayoutFor({ kind: "custom", id: "abc" })).toEqual([]);
    expect(defaultLayoutFor({ kind: "main" })).toBe(DEFAULT_LAYOUT);
    expect(DEFAULT_LAYOUT).toContain("goals");
    // AI Overview: the same cards without Monthly goals, which count all traffic.
    expect(defaultLayoutFor({ kind: "ai" })).toEqual(DEFAULT_LAYOUT.filter((id) => id !== "goals"));
  });

  it("suits the default to the client's main result", () => {
    const shop = defaultLayoutFor({ kind: "main" }, "purchases");
    expect(shop).toContain("sc.mainResult");
    expect(shop).toContain("sc.revenue");
    expect(shop).not.toContain("sc.generateLead");
    const gifts = defaultLayoutFor({ kind: "ai" }, "donations");
    expect(gifts).toContain("sc.mainResult");
    expect(gifts).not.toContain("sc.revenue");
    expect(gifts).not.toContain("goals");
    // The same array each call, so the page doesn't reload the layout.
    expect(defaultLayoutFor({ kind: "main" }, "purchases")).toBe(shop);
    expect(defaultLayoutFor({ kind: "main" }, "leads")).toBe(DEFAULT_LAYOUT);
  });
});

describe("page list", () => {
  it("keeps valid pages once, with tidy names", () => {
    expect(
      cleanPages([
        { id: "abc", name: "  Paid   social " },
        { id: "abc", name: "Again" },
        { id: "BAD", name: "Upper case id" },
        { id: "def", name: "   " },
        { id: "ghi" },
        null,
        "x",
        { id: "jkl", name: "x".repeat(80) },
      ])
    ).toEqual([
      { id: "abc", name: "Paid social" },
      { id: "jkl", name: "x".repeat(60) },
    ]);
    expect(cleanPages(null)).toEqual([]);
    expect(cleanPages({ id: "abc", name: "Not a list" })).toEqual([]);
  });

  it("keeps every page of a list made before the cap", () => {
    const many = Array.from({ length: MAX_DASHBOARD_PAGES + 5 }, (_, i) => ({ id: `p${i}`, name: `Page ${i}` }));
    expect(cleanPages(many)).toHaveLength(MAX_DASHBOARD_PAGES + 5);
    expect(removePage(many, "p0")).toHaveLength(MAX_DASHBOARD_PAGES + 4);
  });

  it("finds a page by id", () => {
    expect(findPage([{ id: "abc", name: "Paid" }], "abc")).toEqual({ id: "abc", name: "Paid" });
    expect(findPage([{ id: "abc", name: "Paid" }], "xyz")).toBeNull();
    expect(findPage("garbage", "abc")).toBeNull();
  });

  it("adds a page once, up to the cap", () => {
    const one = addPage([], { id: "abc", name: " Paid " });
    expect(one).toEqual([{ id: "abc", name: "Paid" }]);
    // Applying the same change again gives the same list.
    expect(addPage(one, { id: "abc", name: "Paid" })).toEqual(one);
    expect(addPage(one, { id: "BAD!", name: "x" })).toEqual(one);
    expect(addPage(one, { id: "def", name: "  " })).toEqual(one);
    const full = Array.from({ length: MAX_DASHBOARD_PAGES }, (_, i) => ({ id: `p${i}`, name: `Page ${i}` }));
    expect(addPage(full, { id: "new", name: "One more" })).toHaveLength(MAX_DASHBOARD_PAGES);
    // Works on whatever the account holds.
    expect(addPage(null, { id: "abc", name: "Paid" })).toEqual([{ id: "abc", name: "Paid" }]);
  });

  it("renames a page, ignoring an empty name", () => {
    const pages = [{ id: "abc", name: "Paid" }, { id: "def", name: "SEO" }];
    expect(renamePage(pages, "abc", " Paid social ")).toEqual([{ id: "abc", name: "Paid social" }, { id: "def", name: "SEO" }]);
    expect(renamePage(pages, "abc", "   ")).toEqual(pages);
    expect(renamePage(pages, "zzz", "New")).toEqual(pages);
  });

  it("removes a page", () => {
    const pages = [{ id: "abc", name: "Paid" }, { id: "def", name: "SEO" }];
    expect(removePage(pages, "abc")).toEqual([{ id: "def", name: "SEO" }]);
    expect(removePage(removePage(pages, "abc"), "abc")).toEqual([{ id: "def", name: "SEO" }]);
  });

  it("makes 8-character ids the routes accept", () => {
    for (let i = 0; i < 50; i++) {
      const id = newPageId();
      expect(id).toMatch(/^[a-z0-9]{8}$/);
      expect(isPageId(id)).toBe(true);
    }
    expect(newPageId(() => 0)).toBe("aaaaaaaa");
    expect(newPageId(() => 0.9999999)).toBe("99999999");
  });

  it("accepts the shorter ids made before", () => {
    // Math.random().toString(36).slice(2, 10) can give fewer than 8 characters.
    expect(isPageId("i")).toBe(true);
    expect(isPageId("k3x9a0b")).toBe(true);
    expect(isPageId("")).toBe(false);
    expect(isPageId(12)).toBe(false);
  });
});
