import { describe, expect, it } from "vitest";
import { checkPlan, indexIssues, isHttpUrl, issueCounts, negativeBlocks, sectorIssues, type PlanIssue } from "@/lib/campaign-plan-checks";
import { cleanPlan, parseKeyword, type Plan } from "@/lib/campaign-plans";

const kw = (s: string) => ({ id: "k", ...parseKeyword(s) });

// A complete Search campaign that passes every check; tests change one thing.
function searchPlan(over: { campaign?: Record<string, unknown>; group?: Record<string, unknown>; ad?: Record<string, unknown> } = {}): Plan {
  return cleanPlan({
    title: "Plan",
    startDate: "2026-07-20",
    endDate: "2026-08-10",
    campaigns: [
      {
        id: "c1",
        platform: "google",
        type: "search",
        name: "Garage_TaxFreeWeek_MA_Search",
        budget: 25,
        finalUrl: "https://example.com/garage-doors",
        ...over.campaign,
        groups: [
          {
            id: "g1",
            name: "Garage doors",
            keywords: ["[garage doors]", '"garage door installation"'],
            ...over.group,
            ads: [
              {
                id: "a1",
                paths: ["garage-doors", "tax-free"],
                fields: {
                  headlines: ["Tax Free Garage Doors", "Save During Tax Free Week", "Local Garage Door Experts"],
                  descriptions: ["Shop new garage doors tax free this week only.", "Free in-home estimates from local experts."],
                },
                ...over.ad,
              },
            ],
          },
        ],
      },
    ],
  });
}

const texts = (issues: PlanIssue[]) => issues.map((i) => `${i.level}: ${i.label}: ${i.text}`);

describe("isHttpUrl", () => {
  it("takes full http(s) links only", () => {
    expect(isHttpUrl("https://example.com/a?b=1")).toBe(true);
    expect(isHttpUrl("http://shop.example.co.uk")).toBe(true);
    for (const bad of ["example.com", "https://exa mple.com", "ftp://example.com", "https://localhost", ""]) expect(isHttpUrl(bad)).toBe(false);
  });
});

describe("negativeBlocks", () => {
  it("follows Google's match types for negatives", () => {
    expect(negativeBlocks(kw('"garage door"'), kw("garage door repair"))).toBe(true);
    expect(negativeBlocks(kw('"door garage"'), kw("garage door repair"))).toBe(false);
    expect(negativeBlocks(kw("free"), kw("[free estimate]"))).toBe(true);
    expect(negativeBlocks(kw("repair door"), kw("garage door repair"))).toBe(true);
    expect(negativeBlocks(kw("[garage door]"), kw("garage door repair"))).toBe(false);
    expect(negativeBlocks(kw("[garage door]"), kw('"Garage  Door"'))).toBe(true);
  });
});

describe("checkPlan", () => {
  it("passes a complete Search campaign", () => {
    expect(texts(checkPlan(searchPlan()))).toEqual([]);
  });

  it("flags headlines over 30 characters with the line they're on", () => {
    const long = "Garage Doors Installed This Week Only";
    const issues = checkPlan(searchPlan({ ad: { fields: { headlines: ["One", "Two", long], descriptions: ["A b.", "C d."] } } }));
    const over = issues.find((i) => i.label === "Headline 3");
    expect(over).toMatchObject({ level: "error", text: `${long.length} characters, over the limit of 30.`, where: { campaignId: "c1", groupId: "g1", adId: "a1", field: "headlines" } });
    expect(over?.where.lineId).toBeTruthy();
  });

  it("checks how many lines each field has", () => {
    const few = checkPlan(searchPlan({ ad: { fields: { headlines: ["One", "Two"], descriptions: ["Only one."] } } }));
    expect(texts(few)).toEqual(["warning: Headlines: Add at least 3 (2 so far).", "warning: Descriptions: Add at least 2 (1 so far)."]);
    const many = checkPlan(searchPlan({ ad: { fields: { headlines: Array.from({ length: 16 }, (_, i) => `Headline ${i}`), descriptions: ["A.", "B."] } } }));
    expect(texts(many)).toContain("error: Headlines: Up to 15: 16 listed.");
  });

  it("follows Google's rules on ! and repeated lines", () => {
    const issues = checkPlan(searchPlan({ ad: { fields: { headlines: ["Save Now!", "Local Experts", "local  experts"], descriptions: ["Call today!", "Call today!"] } } }));
    expect(texts(issues)).toEqual([
      "error: Headline 1: Google Ads doesn't allow ! in headlines.",
      "error: Headline 3: Same as headline 2.",
      "error: Description 2: Same as description 1.",
    ]);
  });

  it("needs one Performance Max description of 60 characters or fewer", () => {
    const long = "Shop gas, wood and electric fireplace inserts with free installation this December.";
    const plan = (descriptions: string[]) =>
      cleanPlan({
        title: "x",
        campaigns: [
          {
            platform: "google",
            type: "pmax",
            name: "PMax",
            existing: true,
            finalUrl: "https://example.com",
            groups: [{ name: "Holiday", ads: [{ fields: { headlines: ["A", "B", "C"], longHeadlines: ["Long"], descriptions } }] }],
          },
        ],
      });
    expect(texts(checkPlan(plan([long, long + " Today."])))).toContain("error: Descriptions: One must be 60 characters or fewer.");
    expect(texts(checkPlan(plan([long, "Free installation in December."])))).toEqual([]);
  });

  it("treats Meta's lengths as advice", () => {
    const text = "x".repeat(160);
    const issues = checkPlan(
      cleanPlan({
        title: "x",
        campaigns: [{ platform: "meta", type: "leads", name: "Doors", budget: 20, finalUrl: "https://example.com", groups: [{ name: "Homeowners", ads: [{ fields: { primaryText: [text], headlines: ["H".repeat(41)] } }] }] }],
      }),
    );
    expect(texts(issues)).toEqual([
      "warning: Primary text 1: 160 characters: Meta recommends 125 or fewer, or it may be cut off.",
      "warning: Headline 1: 41 characters: Meta recommends 40 or fewer (about 27 show in the Facebook feed), or it may be cut off.",
    ]);
  });

  it("checks keywords", () => {
    const long = Array.from({ length: 11 }, (_, i) => `w${i}`).join(" ");
    const issues = checkPlan(searchPlan({ group: { keywords: ["[garage doors]", "[Garage  Doors]", long, "x".repeat(81)] } }));
    expect(texts(issues)).toEqual([
      "warning: Keyword [Garage Doors]: Listed twice.",
      `error: Keyword ${long}: 11 words, over the limit of 10.`,
      `error: Keyword ${"x".repeat(81)}: 81 characters, over the limit of 80.`,
    ]);
  });

  it("flags keywords repeated across ad groups and negatives that block them", () => {
    const plan = searchPlan({ campaign: { negatives: ['"installation"'] } });
    const second = { ...plan.campaigns[0].groups[0], id: "g2", name: "Repair", keywords: [{ id: "k9", text: "garage doors", match: "exact" }] };
    const issues = checkPlan(cleanPlan({ ...plan, campaigns: [{ ...plan.campaigns[0], groups: [plan.campaigns[0].groups[0], second] }] }));
    expect(texts(issues)).toEqual([
      'warning: Keyword "garage door installation": The negative keyword "installation" blocks its searches.',
      'warning: Keyword [garage doors]: Also in "Garage doors": the two compete for the same searches.',
    ]);
  });

  it("checks paths and links", () => {
    const issues = checkPlan(searchPlan({ campaign: { finalUrl: "" }, ad: { paths: ["", "x".repeat(16)] } }));
    expect(texts(issues)).toEqual([
      "error: Path 2: 16 characters, over the limit of 15.",
      "error: Path 2: Fill in path 1 first.",
      "warning: Ad 1: No final URL. Add one here or to the campaign.",
    ]);
    expect(texts(checkPlan(searchPlan({ ad: { finalUrl: "example.com/doors" } })))).toEqual(["error: Ad 1: final URL: Use a full link that starts with https://."]);
  });

  it("checks Microsoft's display URL length", () => {
    const plan = searchPlan({ campaign: { platform: "microsoft", finalUrl: "https://www.a-very-long-garage-door-company-domain-name.com/" }, ad: { paths: ["garage-doors", "tax-free"] } });
    expect(texts(checkPlan(plan))[0]).toMatch(/^error: Display URL: .+ is 73 characters: the domain and paths together take 67 at most\.$/);
  });

  it("checks sitelinks, callouts and snippets", () => {
    const issues = checkPlan(
      searchPlan({
        campaign: {
          assets: [
            { kind: "sitelink", text: "Schedule Your Free Estimate", detail: "Only one line", url: "https://example.com/estimate" },
            { kind: "sitelink", text: "Openers", detail: "Line one\nThis second line is over thirty-five", url: "" },
            { kind: "callout", text: "Family Owned Since 1985 in MA" },
            { kind: "snippet", text: "Types", detail: "Steel, Wood" },
          ],
        },
      }),
    );
    expect(texts(issues)).toEqual([
      'error: Sitelink "Schedule Your Free Estimate": 27 characters, over the limit of 25.',
      'warning: Sitelink "Schedule Your Free Estimate": Add both description lines, or none.',
      'warning: Sitelink "Openers": No link yet.',
      'error: Sitelink "Openers": description line 2: 36 characters, over the limit of 35.',
      'error: Callout "Family Owned Since 1985 in MA": 29 characters, over the limit of 25.',
      'warning: Snippet "Types": Add at least 3 values (2 so far).',
    ]);
  });

  it("checks names, dates, budgets and groups", () => {
    const plan = cleanPlan({
      title: "x",
      startDate: "2026-07-20",
      endDate: "2026-08-10",
      campaigns: [
        { id: "a", platform: "google", type: "search", name: "" },
        { id: "b", platform: "meta", type: "leads", name: "Doors", budget: 5, startDate: "2026-07-01" },
        { id: "c", platform: "meta", type: "leads", name: "doors", budget: 5, startDate: "2026-08-01", endDate: "2026-07-01" },
        { id: "d", platform: "linkedin", type: "lead_generation", name: "Doors", existing: true },
      ],
    });
    expect(texts(checkPlan(plan))).toEqual([
      "warning: Campaign name: Name this campaign.",
      "warning: Budget: No budget yet.",
      "warning: Campaign: Add an ad group.",
      "warning: Dates: Runs outside the plan's dates.",
      "warning: Campaign: Add an ad set.",
      "warning: Campaign name: Another Meta campaign in this plan has the same name.",
      "error: Dates: The end date is before the start date.",
      "warning: Campaign: Add an ad set.",
      "warning: Campaign group: Add a campaign.",
    ]);
  });

  it("asks for an asset group's text and one set only", () => {
    const plan = cleanPlan({
      title: "x",
      campaigns: [{ platform: "google", type: "pmax", name: "PMax", budget: 30, finalUrl: "https://example.com", groups: [{ name: "A" }, { name: "B", ads: [{}, {}] }] }],
    });
    const issues = texts(checkPlan(plan));
    expect(issues).toContain("warning: Asset group text: Add the asset group's text.");
    expect(issues).toContain("warning: Asset group text: An asset group has one set of text: merge the other 1 into it or remove them.");
  });

  it("warns past 3 responsive search ads in an ad group", () => {
    const base = searchPlan();
    const ad = base.campaigns[0].groups[0].ads[0];
    const ads = [1, 2, 3, 4].map((n) => ({ ...ad, id: `a${n}` }));
    const plan = cleanPlan({ ...base, campaigns: [{ ...base.campaigns[0], groups: [{ ...base.campaigns[0].groups[0], ads }] }] });
    expect(texts(checkPlan(plan))).toEqual(["warning: Ads: Google Ads runs up to 3 responsive search ads in an ad group."]);
  });

  it("flags plan dates the wrong way round and counts", () => {
    const issues = checkPlan(cleanPlan({ title: "x", startDate: "2026-08-10", endDate: "2026-07-20" }));
    expect(texts(issues)).toEqual(["error: Plan dates: The end date is before the start date."]);
    expect(issueCounts([...issues, { level: "warning", where: {}, label: "", text: "" }])).toEqual({ errors: 1, warnings: 1 });
  });
});

describe("where issues show", () => {
  it("files each issue under the line, ad field, ad, group, campaign or plan", () => {
    const issue = (where: PlanIssue["where"]): PlanIssue => ({ level: "warning", where, label: "x", text: "y" });
    const list = [
      issue({}),
      issue({ campaignId: "c1", field: "budget" }),
      issue({ campaignId: "c1", groupId: "g1", field: "keywords" }),
      issue({ campaignId: "c1", groupId: "g1", field: "keywords", lineId: "k1" }),
      issue({ campaignId: "c1", groupId: "g1", adId: "a1", field: "headlines" }),
      issue({ campaignId: "c1", groupId: "g1", adId: "a1" }),
      issue({ campaignId: "c1", field: "assets", lineId: "s1" }),
    ];
    const index = indexIssues(list);
    expect(index.plan).toHaveLength(1);
    expect(index.campaignOwn.get("c1")).toHaveLength(1);
    expect(index.groupOwn.get("g1")).toHaveLength(1);
    expect(index.line.get("k1")).toHaveLength(1);
    expect(index.line.get("s1")).toHaveLength(1);
    expect(index.ad.get("a1:headlines")).toHaveLength(1);
    expect(index.ad.get("a1")).toHaveLength(1);
    expect(index.allCampaign.get("c1")).toHaveLength(6);
    expect(index.allGroup.get("g1")).toHaveLength(4);
  });
});

describe("sector warnings", () => {
  const plan = (platforms: string[]) =>
    cleanPlan({ title: "x", campaigns: platforms.map((p, i) => ({ id: `c${i}`, platform: p, type: p === "google" ? "search" : "leads", name: `C${i}` })) });
  const labels = (issues: PlanIssue[]) => issues.map((i) => i.label);

  it("warns once per platform the plan uses, for the client's sector", () => {
    const issues = sectorIssues(plan(["google", "google", "meta"]), { sector: "finance", nonprofit: false });
    expect(labels(issues)).toEqual(["Finance: Google Ads policy", "Finance: Meta special ad category"]);
    expect(issues.every((i) => i.level === "warning" && !i.where.campaignId)).toBe(true);
    expect(labels(sectorIssues(plan(["linkedin"]), { sector: "health", nonprofit: false }))).toEqual([]);
  });

  it("flags causes for nonprofits on Meta, and nothing without a profile", () => {
    expect(labels(sectorIssues(plan(["meta"]), { sector: null, nonprofit: true }))).toEqual(["Causes: Meta special ad category"]);
    expect(labels(sectorIssues(plan(["google"]), { sector: null, nonprofit: true }))).toEqual([]);
    const p = plan(["meta"]);
    expect(checkPlan(p).length).toBe(checkPlan(p, null).length);
    expect(checkPlan(p, { sector: "real_estate", nonprofit: false }).map((i) => i.label)).toContain("Real estate: Meta special ad category");
  });
});
