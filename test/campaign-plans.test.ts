import { describe, expect, it } from "vitest";
import {
  DAYS_PER_MONTH,
  MAX_CAMPAIGNS,
  applyPlanOp,
  blankAd,
  blankCampaign,
  blankGroup,
  budgetSummary,
  bumpTitleYears,
  capChars,
  campaignBudget,
  campaignSettings,
  charCount,
  cleanCurrency,
  copyTitle,
  cleanPlan,
  duplicateCampaign,
  formatKeyword,
  isBlankAd,
  keywordsFromText,
  linesFromText,
  monthsCovered,
  parseKeyword,
  parsePlanOp,
  planBytes,
  planDates,
  planDetails,
  planSummary,
  shiftPlanYears,
  shiftYear,
  splitLines,
  stableJson,
  type Plan,
  type PlanCampaign,
} from "@/lib/campaign-plans";

function plan(over: Partial<Plan> = {}): Plan {
  return cleanPlan({ title: "Tax Free Week", currency: "USD", campaigns: [], ...over });
}

function campaign(over: Record<string, unknown> = {}): PlanCampaign {
  return cleanPlan({ title: "x", campaigns: [{ platform: "google", type: "search", name: "Search", ...over }] }).campaigns[0];
}

const rich = {
  title: "  Holiday Fireplace Promo ",
  subtitle: "Performance Max",
  startDate: "2026-12-01",
  endDate: "2026-12-31",
  currency: "usd",
  summary: "Line one\r\nLine two  \n",
  objectives: ["Drive leads", { id: "obj1", text: "  Grow sales " }, ""],
  checklist: [{ text: "Confirm offer" }],
  campaigns: [
    {
      id: "c1",
      platform: "google",
      type: "pmax",
      name: "Fireplace PMax",
      existing: true,
      budget: "1,250.456",
      budgetPeriod: "monthly",
      negatives: ['"free"', "[diy fireplace]"],
      assets: [{ kind: "sitelink", text: "Shop Inserts", detail: "Gas and wood\nFree estimates", url: "https://example.com/inserts" }],
      groups: [
        {
          id: "g1",
          name: "Holiday",
          searchThemes: ["gas fireplace", "fireplace insert"],
          ads: [{ fields: { headlines: ["Warm Up This Winter", "Holiday Savings"], descriptions: ["Save on inserts."] } }],
        },
      ],
    },
  ],
};

describe("cleanPlan", () => {
  it("never throws on junk", () => {
    for (const v of [null, undefined, 5, "x", [], { campaigns: "x" }, { campaigns: [null, 3, { groups: [null, { ads: [7] }] }] }]) {
      expect(() => cleanPlan(v)).not.toThrow();
    }
    const p = cleanPlan({ campaigns: [null, { groups: [null] }] });
    expect(p.campaigns).toHaveLength(2);
    expect(p.campaigns[0].platform).toBe("other");
    expect(p.campaigns[1].groups[0].ads).toEqual([]);
  });

  it("cleans text, lists, budgets and the currency", () => {
    const p = cleanPlan(rich);
    expect(p.title).toBe("Holiday Fireplace Promo");
    expect(p.currency).toBe("USD");
    expect(p.summary).toBe("Line one\nLine two");
    expect(p.objectives.map((o) => o.text)).toEqual(["Drive leads", "Grow sales"]);
    expect(p.objectives[1].id).toBe("obj1");
    const c = p.campaigns[0];
    expect(c.budget).toBe(1250.46);
    expect(c.negatives.map(formatKeyword)).toEqual(['"free"', "[diy fireplace]"]);
    expect(c.assets[0]).toMatchObject({ kind: "sitelink", text: "Shop Inserts", url: "https://example.com/inserts" });
    expect(c.groups[0].ads[0].fields.headlines?.map((l) => l.text)).toEqual(["Warm Up This Winter", "Holiday Savings"]);
    expect(c.groups[0].ads[0].fields.longHeadlines).toBeUndefined();
  });

  it("is idempotent, so a clean plan compares equal after a save", () => {
    const once = cleanPlan(rich);
    expect(cleanPlan(once)).toEqual(once);
    expect(cleanPlan(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("strips characters Postgres or JSON can't keep, and keeps emoji", () => {
    const p = cleanPlan({ title: "A\u0000B\u0007C \uD800D 🔥" });
    expect(p.title).toBe("ABC D 🔥");
  });

  it("caps lengths and list sizes", () => {
    const p = cleanPlan({ title: "x".repeat(300), objectives: Array.from({ length: 150 }, (_, i) => `o${i}`) });
    expect(p.title).toHaveLength(200);
    expect(p.objectives).toHaveLength(100);
    const many = cleanPlan({ campaigns: Array.from({ length: 60 }, () => ({ platform: "meta" })) });
    expect(many.campaigns).toHaveLength(MAX_CAMPAIGNS);
  });

  it("gives repeated ids new ones, the first keeping its own", () => {
    const p = cleanPlan({ campaigns: [{ id: "same", name: "A" }, { id: "same", name: "B" }, { id: "bad id!", name: "C" }] });
    expect(p.campaigns[0].id).toBe("same");
    expect(p.campaigns[1].id).not.toBe("same");
    expect(p.campaigns[2].id).toMatch(/^[0-9a-f]{12}$/);
  });

  it("reads unknown platforms and types safely", () => {
    const p = cleanPlan({ campaigns: [{ platform: "tiktok", type: "x" }, { platform: "meta", type: "nope" }, { platform: "google", type: "demand_gen" }] });
    expect(p.campaigns.map((c) => [c.platform, c.type])).toEqual([
      ["other", "other"],
      ["meta", "leads"],
      ["google", "demand_gen"],
    ]);
  });

  it("keeps only real dates in range and sensible budgets", () => {
    const c = campaign({ startDate: "2026-02-30", endDate: "1999-01-01", budget: -5 });
    expect([c.startDate, c.endDate, c.budget]).toEqual([null, null, null]);
    expect(campaign({ budget: "abc" }).budget).toBeNull();
    expect(campaign({ budget: 25 }).budget).toBe(25);
  });

  it("keeps the brief and the format plan's id, for the team", () => {
    const p = cleanPlan({ title: "x", brief: " Sell doors\r\n", examplePlanId: "0B5B7E1D-1111-4222-8333-944445555666" });
    expect(p.brief).toBe("Sell doors");
    expect(p.examplePlanId).toBe("0b5b7e1d-1111-4222-8333-944445555666");
    expect(cleanPlan({ examplePlanId: "not-a-uuid" }).examplePlanId).toBeNull();
    expect(cleanPlan({ brief: "x".repeat(20_000) }).brief).toHaveLength(10_000);
  });

  it("reads currency codes in any case", () => {
    expect(cleanCurrency("eur")).toBe("EUR");
    expect(cleanCurrency("dollars")).toBe("USD");
  });
});

describe("keywords and pasted lines", () => {
  it("reads Google Ads' match type notation", () => {
    expect(parseKeyword("[garage doors]")).toEqual({ text: "garage doors", match: "exact" });
    expect(parseKeyword('"garage door repair"')).toEqual({ text: "garage door repair", match: "phrase" });
    expect(parseKeyword("“curly quotes”")).toEqual({ text: "curly quotes", match: "phrase" });
    expect(parseKeyword("  overhead   door ")).toEqual({ text: "overhead door", match: "broad" });
    for (const k of ["[a b]", '"a b"', "a b"]) expect(formatKeyword(parseKeyword(k))).toBe(k);
  });

  it("splits a pasted list, dropping numbering and bullets but not text that starts with a number", () => {
    expect(splitLines("1. Free Estimates\n2) Local Experts\n- Same Day\n• Licensed\n\n20% Off Today\n2026 Models\nHeadline\t14\n")).toEqual([
      "Free Estimates",
      "Local Experts",
      "Same Day",
      "Licensed",
      "20% Off Today",
      "2026 Models",
      "Headline",
    ]);
  });

  it("counts characters as people do", () => {
    expect(charCount("🔥 Hot")).toBe(5);
    expect(charCount("café")).toBe(4);
  });

  it("cuts text by characters, never between an emoji's halves", () => {
    expect(capChars("ab🔥cd", 3)).toBe("ab🔥");
    expect(capChars("ab🔥cd", 2)).toBe("ab");
    // A UTF-16 cut would leave half the emoji here, which Postgres refuses.
    expect("ab🔥cd".slice(0, 3)).not.toBe("ab🔥");
    expect(capChars("short", 10)).toBe("short");
    expect(capChars("", 5)).toBe("");
  });
});

describe("dates", () => {
  it("moves dates by years, Feb 29 to Feb 28", () => {
    expect(shiftYear("2028-02-29", 1)).toBe("2029-02-28");
    expect(shiftYear("2026-07-20", 1)).toBe("2027-07-20");
    expect(shiftYear("2027-02-28", 1)).toBe("2028-02-28");
  });

  it("moves years in a title for next year's copy", () => {
    expect(bumpTitleYears("Tax Free Week 2026", 1)).toBe("Tax Free Week 2027");
    expect(bumpTitleYears("Holiday 2026/2027 push", 1)).toBe("Holiday 2027/2028 push");
    expect(bumpTitleYears("Model 12026 and 1999", 1)).toBe("Model 12026 and 1999");
  });

  it("moves every date in a plan", () => {
    const p = shiftPlanYears(plan({ startDate: "2026-07-20", endDate: "2026-08-10", campaigns: [campaign({ startDate: "2026-07-20" })] }), 1);
    expect([p.startDate, p.endDate, p.campaigns[0].startDate, p.campaigns[0].endDate]).toEqual(["2027-07-20", "2027-08-10", "2027-07-20", null]);
  });

  it("takes the plan's dates from its campaigns when it has none, only when every campaign has them", () => {
    const a = campaign({ startDate: "2026-07-20", endDate: "2026-08-10" });
    const b = { ...campaign({ startDate: "2026-07-01", endDate: "2026-07-31" }), id: "other" };
    expect(planDates(plan({ campaigns: [a, b] }))).toEqual({ start: "2026-07-01", end: "2026-08-10" });
    const c = { ...campaign({ startDate: "2026-06-01" }), id: "third" };
    expect(planDates(plan({ campaigns: [a, c] }))).toEqual({ start: "2026-06-01", end: null });
    expect(planDates(plan({ startDate: "2026-01-01", campaigns: [a, c] })).start).toBe("2026-01-01");
  });
});

describe("budgets", () => {
  it("counts months by the share of each month's days", () => {
    expect(monthsCovered("2026-12-01", "2026-12-31")).toBeCloseTo(1);
    expect(monthsCovered("2026-07-20", "2026-08-10")).toBeCloseTo(12 / 31 + 10 / 31);
    expect(monthsCovered("2028-02-01", "2028-02-29")).toBeCloseTo(1);
    expect(monthsCovered("2026-12-15", "2027-01-15")).toBeCloseTo(17 / 31 + 15 / 31);
    expect(monthsCovered("2026-08-10", "2026-07-20")).toBe(0);
  });

  it("works out a daily budget a month and for its dates", () => {
    const always = campaignBudget(campaign({ budget: 25, budgetPeriod: "daily" }), plan());
    expect(always).toEqual({ monthly: 25 * DAYS_PER_MONTH, flight: null, days: null });
    const flight = campaignBudget(campaign({ budget: 50, budgetPeriod: "daily", startDate: "2026-07-20", endDate: "2026-08-10" }), plan());
    expect(flight.days).toBe(22);
    expect(flight.flight).toBe(1100);
  });

  it("spends a monthly budget once over a full calendar month", () => {
    const b = campaignBudget(campaign({ budget: 750, budgetPeriod: "monthly" }), plan({ startDate: "2026-12-01", endDate: "2026-12-31" }));
    expect(b.monthly).toBe(750);
    expect(b.flight).toBeCloseTo(750);
  });

  it("spreads a total budget over the months it covers", () => {
    const b = campaignBudget(campaign({ budget: 1000, budgetPeriod: "total", startDate: "2026-07-20", endDate: "2026-08-10" }), plan());
    expect(b.flight).toBe(1000);
    expect(b.monthly).toBeCloseTo(1000 / (22 / 31));
    expect(campaignBudget(campaign({ budget: 1000, budgetPeriod: "total" }), plan()).monthly).toBeNull();
  });

  it("adds up by platform, saying how many campaigns each figure covers", () => {
    const p = plan({
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      campaigns: [
        campaign({ id: "a", budget: 10, budgetPeriod: "daily" }),
        campaign({ id: "b", platform: "meta", type: "leads", budget: 300, budgetPeriod: "monthly" }),
        campaign({ id: "c" }),
      ],
    });
    const s = budgetSummary(p);
    expect(s.byPlatform.map((r) => [r.platform, r.campaigns, r.withBudget])).toEqual([
      ["google", 2, 1],
      ["meta", 1, 1],
    ]);
    expect(s.total.flight).toBeCloseTo(310 + 300);
    expect(s.total.monthly).toBeCloseTo(10 * DAYS_PER_MONTH + 300);
    expect(s.total.flightCount).toBe(2);
  });
});

describe("planSummary", () => {
  it("gives the list its columns", () => {
    const p = plan({
      startDate: "2026-07-20",
      endDate: "2026-08-10",
      campaigns: [campaign({ id: "m", platform: "meta", type: "leads" }), campaign({ id: "g1", budget: 25 }), campaign({ id: "g2" })],
    });
    expect(planSummary(p)).toEqual({
      title: "Tax Free Week",
      startDate: "2026-07-20",
      endDate: "2026-08-10",
      channels: [
        { platform: "google", count: 2 },
        { platform: "meta", count: 1 },
      ],
      campaignCount: 3,
      budgetMonthly: 760,
      budgetFlight: 550,
      currency: "USD",
    });
  });
});

describe("duplicateCampaign", () => {
  it("copies everything with new ids", () => {
    const c = cleanPlan(rich).campaigns[0];
    const copy = duplicateCampaign(c);
    expect(copy.name).toBe("Fireplace PMax (copy)");
    const ids = (v: unknown): string[] => (JSON.stringify(v).match(/"id":"([^"]+)"/g) ?? []);
    const before = new Set(ids(c));
    expect(ids(copy).some((id) => before.has(id))).toBe(false);
    expect(ids(copy)).toHaveLength(before.size);
    expect(copy.groups[0].searchThemes.map((t) => t.text)).toEqual(["gas fireplace", "fireplace insert"]);
  });
});

describe("applyPlanOp", () => {
  const base = () => cleanPlan(rich);

  it("saves the details when nobody changed them since", () => {
    const p = base();
    const r = applyPlanOp(p, { op: "details", expected: planDetails(p), value: { ...planDetails(p), subtitle: "New" } });
    expect(r.ok && r.plan.subtitle).toBe("New");
    expect(r.ok && r.plan.campaigns).toEqual(p.campaigns);
  });

  it("compares what was read whatever the order of its keys", () => {
    const p = base();
    const reversed = Object.fromEntries(Object.entries(planDetails(p)).reverse());
    expect(applyPlanOp(p, { op: "details", expected: reversed, value: { ...planDetails(p), subtitle: "New" } }).ok).toBe(true);
  });

  it("refuses an edit to a section someone changed since", () => {
    const p = base();
    const theirs = applyPlanOp(p, { op: "details", expected: planDetails(p), value: { ...planDetails(p), subtitle: "Theirs" } });
    if (!theirs.ok) throw new Error("expected ok");
    const mine = applyPlanOp(theirs.plan, { op: "details", expected: planDetails(p), value: { ...planDetails(p), subtitle: "Mine" } });
    expect(mine).toMatchObject({ ok: false, code: "conflict" });
  });

  it("needs a title", () => {
    const p = base();
    expect(applyPlanOp(p, { op: "details", expected: planDetails(p), value: { ...planDetails(p), title: " " } })).toMatchObject({ ok: false, code: "invalid" });
  });

  it("lets two people edit different groups at once", () => {
    const p = base();
    const g2 = blankGroup("Gas inserts");
    const added = applyPlanOp(p, { op: "group.add", campaignId: "c1", value: g2 });
    if (!added.ok) throw new Error("expected ok");
    const read = added.plan;
    const [ga, gb] = read.campaigns[0].groups;
    const a = applyPlanOp(read, { op: "group.set", campaignId: "c1", id: ga.id, expected: ga, value: { ...ga, focus: "Holiday" } });
    if (!a.ok) throw new Error("expected ok");
    const b = applyPlanOp(a.plan, { op: "group.set", campaignId: "c1", id: gb.id, expected: gb, value: { ...gb, focus: "Gas" } });
    if (!b.ok) throw new Error("expected ok");
    expect(b.plan.campaigns[0].groups.map((g) => g.focus)).toEqual(["Holiday", "Gas"]);
    const stale = applyPlanOp(b.plan, { op: "group.set", campaignId: "c1", id: ga.id, expected: ga, value: { ...ga, focus: "Mine" } });
    expect(stale).toMatchObject({ ok: false, code: "conflict" });
  });

  it("keeps a campaign's groups when its settings change, and the id it was saved under", () => {
    const p = base();
    const c = p.campaigns[0];
    const r = applyPlanOp(p, { op: "campaign.set", id: "c1", expected: campaignSettings(c), value: { ...campaignSettings(c), id: "zzz", name: "Renamed", groups: [] } });
    if (!r.ok) throw new Error("expected ok");
    expect(r.plan.campaigns[0]).toMatchObject({ id: "c1", name: "Renamed" });
    expect(r.plan.campaigns[0].groups).toEqual(c.groups);
  });

  it("says when the thing edited was removed", () => {
    const p = base();
    const gone = applyPlanOp(p, { op: "campaign.remove", id: "c1" });
    if (!gone.ok) throw new Error("expected ok");
    expect(gone.plan.campaigns).toEqual([]);
    const c = p.campaigns[0];
    expect(applyPlanOp(gone.plan, { op: "campaign.set", id: "c1", expected: c, value: c })).toMatchObject({ ok: false, code: "gone" });
    expect(applyPlanOp(gone.plan, { op: "group.remove", campaignId: "c1", id: "g1" })).toMatchObject({ ok: false, code: "gone" });
  });

  it("adds at a position and moves within bounds", () => {
    let p = base();
    for (const name of ["B", "C"]) {
      const r = applyPlanOp(p, { op: "campaign.add", value: { ...blankCampaign("meta"), name } });
      if (!r.ok) throw new Error("expected ok");
      p = r.plan;
    }
    const first = applyPlanOp(p, { op: "campaign.add", value: { ...blankCampaign("linkedin"), name: "A" }, index: 0 });
    if (!first.ok) throw new Error("expected ok");
    expect(first.plan.campaigns.map((c) => c.name)).toEqual(["A", "Fireplace PMax", "B", "C"]);
    const moved = applyPlanOp(first.plan, { op: "campaign.move", id: first.plan.campaigns[0].id, index: 99 });
    if (!moved.ok) throw new Error("expected ok");
    expect(moved.plan.campaigns.map((c) => c.name)).toEqual(["Fireplace PMax", "B", "C", "A"]);
  });

  it("stops at the limits", () => {
    const full = cleanPlan({ title: "x", campaigns: Array.from({ length: MAX_CAMPAIGNS }, () => ({ platform: "meta" })) });
    expect(applyPlanOp(full, { op: "campaign.add", value: blankCampaign("google") })).toMatchObject({ ok: false, code: "limit" });
  });
});

describe("parsePlanOp", () => {
  it("accepts the editor's ops and nothing else", () => {
    expect(parsePlanOp({ op: "campaign.move", id: "c1", index: 2 })).toEqual({ op: "campaign.move", id: "c1", index: 2 });
    expect(parsePlanOp({ op: "group.set", campaignId: "c1", id: "g1", value: {}, expected: {} })).not.toBeNull();
    expect(parsePlanOp({ op: "details", value: {} })).toBeNull();
    expect(parsePlanOp({ op: "campaign.move", id: "c1", index: -1 })).toBeNull();
    expect(parsePlanOp({ op: "campaign.remove", id: "../x" })).toBeNull();
    expect(parsePlanOp({ op: "drop.table" })).toBeNull();
    expect(parsePlanOp("details")).toBeNull();
  });
});

describe("helpers", () => {
  it("writes the same JSON whatever the key order", () => {
    expect(stableJson({ b: 1, a: [{ d: 2, c: null }] })).toBe(stableJson({ a: [{ c: null, d: 2 }], b: 1 }));
  });

  it("measures the saved size in bytes", () => {
    expect(planBytes(plan({ title: "é" }))).toBe(new TextEncoder().encode(JSON.stringify(plan({ title: "é" }))).length);
  });
});

describe("lists edited as text", () => {
  it("keeps the ids of lines that stay and drops list markers", () => {
    const before = [
      { id: "a1", text: "Book a free quote" },
      { id: "a2", text: "Save $500" },
    ];
    const after = linesFromText("1. Save $500\n\n- New line\nBook a free quote\n", before);
    expect(after.map((l) => l.text)).toEqual(["Save $500", "New line", "Book a free quote"]);
    expect(after[0].id).toBe("a2");
    expect(after[2].id).toBe("a1");
    expect(after[1].id).toMatch(/^[0-9a-f]{12}$/);
  });

  it("gives a repeated line its own id", () => {
    const after = linesFromText("Same\nSame", [{ id: "a1", text: "Same" }]);
    expect(after[0].id).toBe("a1");
    expect(after[1].id).not.toBe("a1");
  });

  it("reads keywords in Google Ads' format and keeps their ids", () => {
    const before = [{ id: "k1", text: "garage doors", match: "exact" as const }];
    const after = keywordsFromText('[garage doors]\n"garage door repair"\ngarage door near me\n[]', before);
    expect(after.map(formatKeyword)).toEqual(["[garage doors]", '"garage door repair"', "garage door near me"]);
    expect(after[0].id).toBe("k1");
    // The same words with another match type are another keyword.
    expect(keywordsFromText("garage doors", before)[0].id).not.toBe("k1");
  });
});

describe("blank ads", () => {
  it("is blank until something is filled in", () => {
    const ad = blankAd();
    expect(isBlankAd(ad)).toBe(true);
    expect(isBlankAd({ ...ad, fields: { headlines: [{ id: "h1", text: " " }] } })).toBe(true);
    expect(isBlankAd({ ...ad, fields: { headlines: [{ id: "h1", text: "Save $500" }] } })).toBe(false);
    expect(isBlankAd({ ...ad, paths: ["", "doors"] })).toBe(false);
    expect(isBlankAd({ ...ad, cta: "Learn more" })).toBe(false);
  });
});

describe("copied titles", () => {
  it("moves the years on for next year's version, else says copy", () => {
    expect(copyTitle("Tax Free Week 2026", true)).toBe("Tax Free Week 2027");
    expect(copyTitle("Tax Free Week 2026", false)).toBe("Tax Free Week 2026 (copy)");
    expect(copyTitle("Holiday push", true)).toBe("Holiday push (copy)");
  });
});
