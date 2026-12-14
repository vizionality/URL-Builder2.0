import { describe, expect, it } from "vitest";
import {
  REWRITE_VALUE_CHARS,
  SYSTEM,
  adLinesOverLimit,
  applyAdFixes,
  applyAssetFixes,
  assetLimitsApply,
  assetLinesOverLimit,
  briefText,
  campaignForClaude,
  campaignFromClaude,
  campaignTask,
  cleanBrief,
  contextText,
  copyJobs,
  detailsForClaude,
  detailsFromClaude,
  extrasFromClaude,
  fillCampaign,
  fillGroup,
  fixTask,
  fixesFromClaude,
  givenLinks,
  groupForClaude,
  groupFormat,
  groupFromClaude,
  groupRewriteFromClaude,
  groupTask,
  groupWithKnownLinks,
  jsonObjects,
  jsonReply,
  keepKnownLink,
  knownLinks,
  outlineTask,
  outlineToPlan,
  planText,
  planWithKnownLinks,
  rewriteTask,
  rewriteTooBig,
  sectionsOverLimit,
  textWithKnownLinks,
  voiceText,
} from "@/lib/campaign-plan-ai";
import { blankGroup, campaignSettings, cleanPlan, formatKeyword, planDetails, type Plan } from "@/lib/campaign-plans";
import { EMPTY_VOICE } from "@/lib/content";

const client = { name: "Acme Doors", domain: "acmedoors.com" };

function plan(campaigns: unknown[] = [], over: Record<string, unknown> = {}): Plan {
  return cleanPlan({ title: "Spring Promo", currency: "USD", campaigns, ...over });
}

const search = {
  id: "c1",
  platform: "google",
  type: "search",
  name: "Garage Doors Search",
  finalUrl: "https://acmedoors.com/garage-doors",
  offer: "$200 off installation",
  groups: [{ id: "g1", name: "Replacement", focus: "Garage door replacement" }],
};

describe("the brief", () => {
  it("keeps what fits and only real channels, once each", () => {
    const b = cleanBrief({
      title: "  Spring  Promo ",
      about: "Garage doors\r\n",
      startDate: "2027-03-01",
      endDate: "2027-02-30",
      channels: ["google_search", "tiktok", "meta", "google_search", 5],
      budget: "$3,000 a month",
      notes: "x".repeat(5000),
    });
    expect(b.title).toBe("Spring Promo");
    expect(b.about).toBe("Garage doors");
    expect([b.startDate, b.endDate]).toEqual(["2027-03-01", null]);
    expect(b.channels).toEqual(["google_search", "meta"]);
    expect(b.notes).toHaveLength(3000);
    expect(cleanBrief(null).channels).toEqual([]);
  });

  it("reads as plain text, saying when no channels were chosen", () => {
    const text = briefText(cleanBrief({ about: "Garage doors", offer: "$200 off", startDate: "2027-03-01", channels: ["google_pmax", "linkedin"], pages: "https://acmedoors.com/a" }));
    expect(text).toContain("What's being promoted: Garage doors");
    expect(text).toContain("Dates: 2027-03-01 to open");
    expect(text).toContain("Channels: Performance Max, LinkedIn");
    expect(text).toContain("Landing pages:\nhttps://acmedoors.com/a");
    expect(briefText(cleanBrief({ about: "x" }))).toContain("Channels: not chosen");
  });
});

describe("what Claude reads", () => {
  it("gives the brand voice and only the facts saved", () => {
    const voice = { ...EMPTY_VOICE, tone: "Warm", avoid: ["cheap"], facts: "Showrooms in Warwick and Holliston." };
    const text = voiceText(client, voice);
    expect(text).toContain("Client: Acme Doors (acmedoors.com)");
    expect(text).toContain("Tone: Warm");
    expect(text).toContain("Words to avoid: cheap");
    expect(text).toContain("<facts>\nShowrooms in Warwick and Holliston.\n</facts>");
    const none = voiceText(client, EMPTY_VOICE);
    expect(none).toContain("none saved");
    expect(none).toContain("[placeholder]");
  });

  it("puts the format plan and the brief or document in tags", () => {
    const draft = contextText({ client, voice: EMPTY_VOICE, source: { mode: "draft", brief: "Sell doors" }, example: { title: "Old plan", text: "Plan: Old" } });
    expect(draft).toContain('a past plan of this client called "Old plan":\n<format_plan>\nPlan: Old\n</format_plan>');
    expect(draft).toContain("<brief>\nSell doors\n</brief>");
    const imported = contextText({ client, voice: EMPTY_VOICE, source: { mode: "import", document: "Doc text", fileName: "plan.docx" }, example: null });
    expect(imported).toContain("The document to import (plan.docx):\n<document>\nDoc text\n</document>");
    expect(imported).not.toContain("format_plan>");
    expect(contextText({ client, voice: EMPTY_VOICE, source: { mode: "draft", brief: "" }, example: null })).toContain("No brief");
  });

  it("tells Claude the rules that matter", () => {
    expect(SYSTEM).toContain("Never invent prices");
    expect(SYSTEM).toContain("[discount]");
    expect(SYSTEM).toContain('Never use "!" in Google Ads headlines');
    expect(SYSTEM).toContain("no em or en dashes");
  });

  it("writes a plan as text, with all copy, a sample or none", () => {
    const p = plan([
      {
        ...search,
        budget: 25,
        negatives: ['"free"'],
        assets: [{ kind: "sitelink", text: "Financing", detail: "Easy terms\nApply online", url: "https://acmedoors.com/financing" }],
        groups: [
          { name: "Replacement", keywords: ["[garage door replacement]"], ads: [{ fields: { headlines: ["New Garage Doors"], descriptions: ["Save today."] } }] },
          { name: "Repair", ads: [{ fields: { headlines: ["Fast Repairs"] } }] },
        ],
      },
    ]);
    const all = planText(p);
    expect(all).toContain("Campaign 1: Garage Doors Search [Google Ads: Search]");
    expect(all).toContain("Budget: 25 a day");
    expect(all).toContain('Campaign negative keywords: "free"');
    expect(all).toContain("Sitelink: Financing | Easy terms / Apply online | https://acmedoors.com/financing");
    expect(all).toContain("Keywords: [garage door replacement]");
    expect(all).toContain("- New Garage Doors");
    expect(all).toContain("- Fast Repairs");
    const sample = planText(p, { copy: "sample" });
    expect(sample).toContain("- New Garage Doors");
    expect(sample).not.toContain("Fast Repairs");
    expect(sample).toContain("1 ad (copy left out)");
    const none = planText(p, { copy: "none" });
    expect(none).not.toContain("New Garage Doors");
    const short = planText(p, { copy: "all", maxChars: 120 });
    expect(short.length).toBeLessThan(170);
    expect(short).toContain("[The rest of this plan is left out.]");
  });
});

describe("reading Claude's reply", () => {
  it("finds every complete object, one a line or spread over lines", () => {
    const text = 'Here you go\n{"part":"details","title":"A {b}"}\n{"part":"campaign",\n "name":"C \\"q\\""}\n{"part":"campaign","name":"cut off';
    const objs = jsonObjects(text);
    expect(objs).toEqual([
      { part: "details", title: "A {b}" },
      { part: "campaign", name: 'C "q"' },
    ]);
    expect(jsonObjects("```json\n{\"a\":1}\n```")).toEqual([{ a: 1 }]);
    expect(jsonObjects("nothing")).toEqual([]);
  });

  it("gets past a stray brace in prose", () => {
    expect(jsonObjects('Note: { is a brace\n{"a":1}\n{"b":2}')).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("takes the last object as a call's reply", () => {
    expect(jsonReply('{"a":1}\n{"a":2}')).toEqual({ a: 2 });
    expect(jsonReply("no")).toBeNull();
  });
});

describe("links", () => {
  it("keeps only links Claude was given, however they're written", () => {
    const known = knownLinks(["See https://www.acmedoors.com/garage-doors/?utm_source=x and http://acmedoors.com/financing."], "acmedoors.com");
    expect(keepKnownLink("https://acmedoors.com/garage-doors", known)).toBe("https://acmedoors.com/garage-doors");
    expect(keepKnownLink("https://ACMEDOORS.com/financing/", known)).toBe("https://ACMEDOORS.com/financing/");
    expect(keepKnownLink("https://acmedoors.com", known)).toBe("https://acmedoors.com");
    expect(keepKnownLink("https://acmedoors.com/spring-sale", known)).toBe("");
    expect(keepKnownLink("", known)).toBe("");
  });

  it("drops invented links throughout a plan", () => {
    const p = plan([
      {
        ...search,
        finalUrl: "https://acmedoors.com/made-up",
        assets: [{ kind: "sitelink", text: "Financing", url: "https://acmedoors.com/financing" }],
        groups: [{ name: "A", ads: [{ finalUrl: "https://other.com/x", fields: { headlines: ["Hi"] } }] }],
      },
    ]);
    const kept = planWithKnownLinks(p, knownLinks(["https://acmedoors.com/financing"], null));
    expect(kept.campaigns[0].finalUrl).toBe("");
    expect(kept.campaigns[0].assets[0].url).toBe("https://acmedoors.com/financing");
    expect(kept.campaigns[0].groups[0].ads[0].finalUrl).toBe("");
  });

  it("takes links only from what Claude works from, never the plan it follows or the sample post", () => {
    const voice = { ...EMPTY_VOICE, samplePost: "More at https://acmedoors.com/old-post", facts: "Financing: https://acmedoors.com/financing" };
    const source = { mode: "draft" as const, brief: "Send people to https://acmedoors.com/spring." };
    // Claude reads the plan it follows and the sample post, but their links aren't the client's pages for this plan.
    const context = contextText({ client, voice, source, example: { title: "Last year", text: "Final URL: https://acmedoors.com/last-year" } });
    expect(context).toContain("https://acmedoors.com/last-year");
    expect(context).toContain("https://acmedoors.com/old-post");
    const known = givenLinks({ source, facts: voice.facts, domain: client.domain });
    const kept = (url: string, set = known) => keepKnownLink(url, set) !== "";
    expect(["https://acmedoors.com/spring", "https://acmedoors.com/financing/", "https://www.acmedoors.com"].map((u) => kept(u))).toEqual([true, true, true]);
    expect(["https://acmedoors.com/last-year", "https://acmedoors.com/old-post"].map((u) => kept(u))).toEqual([false, false]);
    // An import's document, and what else the call carries (the plan, what was asked).
    const imported = givenLinks({ source: { mode: "import", document: "Final URL: https://acmedoors.com/doc", fileName: null }, facts: "", domain: null }, [
      "Plan: https://acmedoors.com/plan",
      "Use https://acmedoors.com/asked",
    ]);
    expect(["https://acmedoors.com/doc", "https://acmedoors.com/plan", "https://acmedoors.com/asked", "https://acmedoors.com"].map((u) => kept(u, imported))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it("takes invented links out of text, keeping what's around them", () => {
    const known = knownLinks(["https://acmedoors.com/financing"], "acmedoors.com");
    expect(textWithKnownLinks("Video at https://acmedoors.com/financing.", known)).toBe("Video at https://acmedoors.com/financing.");
    expect(textWithKnownLinks("Hero shot (see https://stock.example/photo-1).", known)).toBe("Hero shot (see [link]).");
    expect(textWithKnownLinks("https://stock.example/photo-1", known)).toBe("");
    expect(textWithKnownLinks(" https://a.example/x, https://b.example/y. ", known)).toBe("");
    expect(textWithKnownLinks("[link] to add", known)).toBe("[link] to add");
    expect(textWithKnownLinks("", known)).toBe("");
  });

  it("checks image and video lines and creative notes too, as they show as links", () => {
    const p = plan([
      {
        ...search,
        groups: [
          {
            name: "A",
            images: ["Showroom photo", "https://acmedoors.com/financing", "https://stock.example/photo-1", "Hero from https://stock.example/photo-2"],
            videos: ["https://video.example/invented"],
            ads: [
              { finalUrl: "https://acmedoors.com/financing", creative: "https://stock.example/clip.mp4", fields: { headlines: ["Hi"] } },
              { creative: "Carousel, see https://acmedoors.com/financing" },
            ],
          },
        ],
      },
    ]);
    const known = knownLinks(["https://acmedoors.com/financing"], null);
    const g = groupWithKnownLinks(p.campaigns[0].groups[0], known);
    expect(g.images.map((l) => l.text)).toEqual(["Showroom photo", "https://acmedoors.com/financing", "Hero from [link]"]);
    expect(g.images.map((l) => l.id)).toEqual([0, 1, 3].map((i) => p.campaigns[0].groups[0].images[i].id));
    expect(g.videos).toEqual([]);
    expect(g.ads.map((a) => [a.finalUrl, a.creative])).toEqual([
      ["https://acmedoors.com/financing", ""],
      ["", "Carousel, see https://acmedoors.com/financing"],
    ]);
    expect(planWithKnownLinks(p, known).campaigns[0].groups[0]).toEqual(g);
  });
});

describe("the outline", () => {
  it("asks for the details first, then the campaigns, with every type", () => {
    const task = outlineTask("draft", "2026-12-13");
    expect(task).toContain("Today is 2026-12-13.");
    expect(task).toContain('{"part":"details"');
    expect(task).toContain("google: search (Search), pmax (Performance Max)");
    expect(task).toContain("meta: leads (Leads)");
    expect(outlineTask("import", "2026-12-13")).toContain("Copy its text into the matching fields as written");
  });

  it("turns Claude's lines into a plan", () => {
    const p = outlineToPlan(
      [
        { part: "details", title: "Spring Door Sale", summary: "Line one\nLine two", objectives: ["More leads", ""], startDate: "2027-03-01", endDate: "" },
        { part: "campaign", platform: "google", campaignType: "search", name: "Search", budget: "$1,200", budgetPeriod: "monthly", startPaused: true, groups: [{ name: "Replacement", focus: "Replacements", extra: 1 }] },
        { part: "campaign", platform: "tiktok", campaignType: "x", name: "Other one", groups: [] },
        { part: "campaign", platform: "meta", campaignType: "leads", name: "Meta Leads", budget: "25 a day", groups: "no" },
      ],
      { title: "Fallback", currency: "CAD", brief: "Sell doors", examplePlanId: "0B5B7E1D-1111-4222-8333-944445555666" }
    );
    expect(p.title).toBe("Spring Door Sale");
    expect(p.currency).toBe("CAD");
    expect(p.brief).toBe("Sell doors");
    expect(p.examplePlanId).toBe("0b5b7e1d-1111-4222-8333-944445555666");
    expect(p.objectives.map((o) => o.text)).toEqual(["More leads"]);
    expect([p.startDate, p.endDate]).toEqual(["2027-03-01", null]);
    const [s, other, meta] = p.campaigns;
    expect([s.platform, s.type, s.budget, s.budgetPeriod, s.startPaused]).toEqual(["google", "search", 1200, "monthly", true]);
    expect(s.groups.map((g) => [g.name, g.focus])).toEqual([["Replacement", "Replacements"]]);
    expect([other.platform, other.type]).toEqual(["other", "other"]);
    expect(other.groups.map((g) => g.name)).toEqual(["Other one"]);
    expect(meta.budget).toBeNull();
    expect(meta.groups.map((g) => g.name)).toEqual(["Meta Leads"]);
    expect(outlineToPlan([], { title: "Fallback", currency: "USD", brief: "", examplePlanId: "nope" })).toMatchObject({ title: "Fallback", examplePlanId: null, campaigns: [] });
  });
});

describe("an ad group's copy", () => {
  const rsa = { platform: "google" as const, type: "search" };

  it("asks for the fields the campaign type has, with their limits", () => {
    const f = groupFormat(rsa, "draft");
    const shape = JSON.parse(f.split("\n")[0]);
    expect(Object.keys(shape)).toEqual(["focus", "locations", "keywords", "negatives", "audience", "notes", "ads"]);
    expect(Object.keys(shape.ads[0])).toEqual(["name", "finalUrl", "path1", "path2", "headlines", "descriptions", "creative", "notes"]);
    expect(f).toContain('headlines: 15 lines; each 30 characters or fewer, no "!"');
    expect(f).toContain("descriptions: 4 lines; each 90 characters or fewer");
    expect(f).toContain("at most 3");
    const pmax = groupFormat({ platform: "google", type: "pmax" }, "draft");
    expect(pmax).toContain("at least one of 60 characters or fewer");
    expect(pmax).toContain("businessName: the client's name as the brand writes it; 25 characters or fewer");
    expect(pmax).toContain("cta: one of: Automated");
    const meta = groupFormat({ platform: "meta", type: "leads" }, "import");
    expect(meta).toContain("primaryText: as many as the document has; 125 characters or fewer recommended");
    expect(groupFormat(rsa, "import")).toContain("copy longer lines as written");
    expect(JSON.parse(groupFormat(rsa, "rewrite").split("\n")[0])).toHaveProperty("name");
  });

  it("asks to write or to copy, with the plan for context", () => {
    const p = plan([search]);
    const c = p.campaigns[0];
    const draft = groupTask({ plan: p, campaign: c, group: c.groups[0], mode: "draft", hasExample: true });
    expect(draft).toContain('Write the copy for the ad group "Replacement" in the campaign "Garage Doors Search" (Google Ads: Search).');
    expect(draft).toContain("match its number of ads and lines");
    expect(draft).toContain("<plan>\nPlan: Spring Promo");
    const copy = groupTask({ plan: p, campaign: c, group: c.groups[0], mode: "import", hasExample: false });
    expect(copy).toContain("exactly as the document has it");
    expect(campaignTask({ plan: p, campaign: c, mode: "draft" })).toContain("4 to 6 sitelinks");
  });

  it("keeps only what the type has, within the platform's counts", () => {
    const g = groupFromClaude(
      {
        name: "Ignored for fills",
        focus: "Replacements",
        searchThemes: ["not for search"],
        keywords: ["[garage door replacement]", '"new garage door"', "garage doors"],
        ads: [
          { name: "A", path1: "Garage Doors", path2: "Sale", headlines: Array.from({ length: 20 }, (_, i) => `Headline ${i}`), descriptions: "One description", primaryText: ["not for search"] },
          { name: "B", headlines: ["x"] },
          { name: "C", headlines: ["y"] },
          { name: "D", headlines: ["z"] },
          { name: "", headlines: [] },
        ],
      },
      rsa
    );
    expect(g.focus).toBe("Replacements");
    expect(g.searchThemes).toEqual([]);
    expect(g.keywords.map(formatKeyword)).toEqual(["[garage door replacement]", '"new garage door"', "garage doors"]);
    expect(g.ads.map((a) => a.name)).toEqual(["A", "B", "C"]);
    expect(g.ads[0].paths).toEqual(["GarageDoors", "Sale"]);
    expect(g.ads[0].fields.headlines).toHaveLength(15);
    expect(g.ads[0].fields.descriptions?.map((l) => l.text)).toEqual(["One description"]);
    expect(g.ads[0].fields.primaryText).toBeUndefined();

    const pmax = groupFromClaude({ ads: [{ name: "x", headlines: ["a"], businessName: "Acme Doors", cta: "Get quote" }, { headlines: ["b"] }] }, { platform: "google", type: "pmax" });
    expect(pmax.ads).toHaveLength(1);
    expect(pmax.ads[0]).toMatchObject({ name: "", cta: "Get quote", paths: ["", ""] });
    expect(pmax.ads[0].fields.businessName?.map((l) => l.text)).toEqual(["Acme Doors"]);
    expect(groupFromClaude("junk", rsa).ads).toEqual([]);
  });

  it("reads back what it writes, for rewrites", () => {
    const written = groupFromClaude({ name: "Repair", focus: "Repairs", keywords: ["[door repair]"], ads: [{ name: "A", path1: "Repair", headlines: ["Fast Repairs"], descriptions: ["Call today."] }] }, rsa);
    const again = groupFromClaude(groupForClaude(written, rsa), rsa);
    expect({ ...again, id: "", keywords: again.keywords.map(formatKeyword), ads: again.ads.map((a) => ({ ...a, id: "", fields: { headlines: a.fields.headlines?.map((l) => l.text) } })) }).toEqual({
      ...written,
      id: "",
      keywords: written.keywords.map(formatKeyword),
      ads: written.ads.map((a) => ({ ...a, id: "", fields: { headlines: a.fields.headlines?.map((l) => l.text) } })),
    });
    expect(groupForClaude(written, rsa).ads).toEqual([{ name: "A", finalUrl: "", path1: "Repair", path2: "", headlines: ["Fast Repairs"], descriptions: ["Call today."], creative: "", notes: "" }]);
  });

  it("fills only what's empty", () => {
    const current = { ...blankGroup("Replacement"), focus: "Typed by hand", keywords: [] };
    const written = groupFromClaude({ focus: "Claude's", audience: "Homeowners", keywords: ["[a]"], ads: [{ headlines: ["New"] }] }, rsa);
    const filled = fillGroup(current, written);
    expect(filled.name).toBe("Replacement");
    expect(filled.focus).toBe("Typed by hand");
    expect(filled.audience).toBe("Homeowners");
    expect(filled.keywords.map(formatKeyword)).toEqual(["[a]"]);
    expect(filled.ads).toHaveLength(1);
    const withAds = fillGroup(filled, groupFromClaude({ ads: [{ headlines: ["Other"] }] }, rsa));
    expect(withAds.ads[0].fields.headlines?.[0].text).toBe("New");
  });
});

describe("a campaign's negatives and assets", () => {
  it("keeps what the type takes and fills only what's empty", () => {
    const p = plan([search, { platform: "meta", type: "leads", name: "Meta" }]);
    const extras = extrasFromClaude(
      { negatives: ['"free"', "jobs"], assets: [{ kind: "callout", text: "Free Estimates" }, { kind: "bogus", text: "Other" }, { kind: "sitelink" }] },
      p.campaigns[0]
    );
    expect(extras.negatives.map(formatKeyword)).toEqual(['"free"', "jobs"]);
    expect(extras.assets.map((a) => [a.kind, a.text])).toEqual([
      ["callout", "Free Estimates"],
      ["other", "Other"],
    ]);
    expect(extrasFromClaude({ negatives: ["x"], assets: [{ kind: "callout", text: "y" }] }, p.campaigns[1])).toEqual({ negatives: [], assets: [] });
    const filled = fillCampaign({ ...p.campaigns[0], negatives: extras.negatives.slice(0, 1) }, extras);
    expect(filled.negatives).toHaveLength(1);
    expect(filled.assets).toHaveLength(2);
  });
});

describe("what's left to write", () => {
  it("lists ad groups without copy and new campaigns without negatives or assets", () => {
    const p = plan([
      { ...search, groups: [{ id: "g1", name: "Replacement" }, { id: "g2", name: "Done", keywords: ["[a]"], ads: [{ fields: { headlines: ["x"] } }] }, { id: "g3", name: "No keywords", ads: [{ fields: { headlines: ["x"] } }] }] },
      { id: "c2", platform: "google", type: "search", existing: true, name: "Running", groups: [{ id: "g4", ads: [{ fields: { headlines: ["x"] } }] }] },
      { id: "c3", platform: "meta", type: "leads", name: "", groups: [{ id: "g5" }] },
    ]);
    expect(copyJobs(p)).toEqual([
      { kind: "group", campaignId: "c1", groupId: "g1", campaign: "Garage Doors Search", group: "Replacement" },
      { kind: "group", campaignId: "c1", groupId: "g3", campaign: "Garage Doors Search", group: "No keywords" },
      { kind: "campaign", campaignId: "c1", campaign: "Garage Doors Search" },
      { kind: "group", campaignId: "c3", groupId: "g5", campaign: "Campaign 3", group: "Ad set 1" },
    ]);
  });
});

describe("rewrites", () => {
  it("rewrites the details' text and keeps the rest", () => {
    const p = plan([], { startDate: "2027-03-01", internalNotes: "team only", brief: "the brief" });
    const d = planDetails(p);
    expect(detailsForClaude(d)).toEqual({ title: "Spring Promo", subtitle: "", summary: "", objectives: [], measurement: "", checklistTitle: "", checklist: [] });
    const next = detailsFromClaude({ title: "", summary: "New summary", objectives: ["One", "Two"], startDate: "2030-01-01", internalNotes: "changed" }, d);
    expect(next.title).toBe("Spring Promo");
    expect(next.summary).toBe("New summary");
    expect(next.objectives.map((o) => o.text)).toEqual(["One", "Two"]);
    expect([next.startDate, next.internalNotes, next.brief]).toEqual(["2027-03-01", "team only", "the brief"]);
  });

  it("rewrites a campaign's settings, never its platform or type", () => {
    const p = plan([{ ...search, budget: 25, negatives: ['"free"'] }]);
    const s = campaignSettings(p.campaigns[0]);
    const asClaude = campaignForClaude(s);
    expect(asClaude).toMatchObject({ name: "Garage Doors Search", budget: "25", budgetPeriod: "daily", negatives: ['"free"'], assets: [] });
    const next = campaignFromClaude({ ...asClaude, platform: "meta", type: "leads", budget: "30", offer: "New offer", negatives: ['"free"', "[diy]"] }, s);
    expect([next.id, next.platform, next.type, next.budget, next.offer]).toEqual(["c1", "google", "search", 30, "New offer"]);
    expect(next.negatives.map(formatKeyword)).toEqual(['"free"', "[diy]"]);
    expect(campaignFromClaude({}, s)).toEqual(s);
  });

  it("rewrites an ad group: what Claude sent back, the rest as it was", () => {
    const p = plan([{ ...search, groups: [{ id: "g1", name: "Replacement", focus: "Doors", audience: "Owners", keywords: ["[garage door]"], ads: [{ id: "a1", fields: { headlines: ["Old"] } }] }] }]);
    const c = p.campaigns[0];
    const g = c.groups[0];
    const next = groupRewriteFromClaude({ focus: "Garage doors", ads: [{ headlines: ["New", "Newer"] }] }, g, c);
    expect([next.id, next.name, next.focus, next.audience]).toEqual(["g1", "Replacement", "Garage doors", "Owners"]);
    expect(next.keywords.map(formatKeyword)).toEqual(["[garage door]"]);
    expect(next.ads[0].fields.headlines?.map((l) => l.text)).toEqual(["New", "Newer"]);
    // A field sent back empty is emptied; ads sent back empty keep the ads.
    const emptied = groupRewriteFromClaude({ name: "Renamed", audience: "", ads: [] }, g, c);
    expect([emptied.name, emptied.audience, emptied.ads[0].id]).toEqual(["Renamed", "", "a1"]);
    expect(groupRewriteFromClaude("junk", g, c)).toEqual(g);
  });

  it("asks with the instruction, the section as it is and its limits", () => {
    const p = plan([search]);
    const c = p.campaigns[0];
    const task = rewriteTask({ target: "group", plan: p, campaign: c, group: c.groups[0], current: groupForClaude(c.groups[0], c), instruction: "Mention free estimates" });
    expect(task).toContain('Rewrite the ad group "Replacement" in the campaign "Garage Doors Search"');
    expect(task).toContain("<instruction>\nMention free estimates\n</instruction>");
    expect(task).toContain('no "!"');
    expect(rewriteTask({ target: "details", plan: p, current: {}, instruction: "x" })).toContain("Rewrite the plan's details");
    expect(rewriteTask({ target: "campaign", plan: p, campaign: c, current: {}, instruction: "x" })).toContain("sitelink text 25 characters or fewer".replace("sitelink", "Sitelink"));
  });

  it(`refuses a section over ${REWRITE_VALUE_CHARS.toLocaleString("en-US")} characters, more than a full ad group`, () => {
    // 20 responsive search ads with every headline and description at its
    // limit, 100 keywords and 100 negatives, as the editor sends it (with ids).
    const ad = {
      finalUrl: "https://acmedoors.com/garage-doors",
      paths: ["garage-doors", "replacement"],
      fields: { headlines: Array.from({ length: 15 }, (_, i) => `Garage door headline ${i}`.padEnd(30, "x")), descriptions: Array.from({ length: 4 }, (_, i) => `Description ${i}`.padEnd(90, "y")) },
    };
    const keywords = (f: (i: number) => string) => Array.from({ length: 100 }, (_, i) => f(i));
    const full = plan([{ ...search, groups: [{ name: "A", focus: "Doors", keywords: keywords((i) => `[garage door ${i}]`), negatives: keywords((i) => `"free ${i}"`), ads: Array(20).fill(ad) }] }]).campaigns[0].groups[0];
    expect(full.ads).toHaveLength(20);
    expect(rewriteTooBig(full)).toBe(false);
    expect(rewriteTooBig({ notes: "x".repeat(REWRITE_VALUE_CHARS - 20) })).toBe(false);
    expect(rewriteTooBig({ notes: "x".repeat(REWRITE_VALUE_CHARS) })).toBe(true);
    expect(rewriteTooBig({ ...full, images: Array.from({ length: 200 }, (_, i) => ({ id: `i${i}`, text: "z".repeat(999) })) })).toBe(true);
    expect(rewriteTooBig(undefined)).toBe(false);
  });
});

describe("lines over the limit", () => {
  const rsa = { platform: "google" as const, type: "search" };

  it("finds text over the hard limits and Google headlines with !", () => {
    const g = groupFromClaude(
      {
        ads: [
          {
            name: "A",
            path1: "garage-door-replacement",
            headlines: ["Short", "This headline is far too long for Google", "Save Now!"],
            descriptions: ["x".repeat(91)],
          },
        ],
      },
      rsa
    );
    const lines = adLinesOverLimit(rsa, g.ads);
    expect(lines.map((l) => [l.label, l.max, l.noExclamation])).toEqual([
      ["Headline 2", 30, true],
      ["Headline 3", 30, true],
      ["Description 1", 90, false],
      ["Path 1", 15, false],
    ]);
    const meta = groupFromClaude({ ads: [{ primaryText: ["x".repeat(400)], headlines: ["y".repeat(60)] }] }, { platform: "meta", type: "leads" });
    expect(adLinesOverLimit({ platform: "meta", type: "leads" }, meta.ads)).toEqual([]);
    const video = groupFromClaude({ ads: [{ cta: "Book your visit" }] }, { platform: "google", type: "video" });
    expect(adLinesOverLimit({ platform: "google", type: "video" }, video.ads).map((l) => l.label)).toEqual(["Call to action"]);
  });

  it("asks Claude for each line and applies only the keys asked about", () => {
    const g = groupFromClaude({ ads: [{ name: "A", path1: "garage-door-replacement", headlines: ["This headline is far too long for Google"] }] }, rsa);
    const lines = adLinesOverLimit(rsa, g.ads);
    const task = fixTask(lines);
    expect(task).toContain(`"${lines[0].key}" (A, Headline 1: 30 characters at most, no "!"): "This headline is far too long for Google"`);
    const fixes = fixesFromClaude(
      { lines: [{ key: lines[0].key, text: "New Garage Doors" }, { key: lines[1].key, text: "garage doors" }, { key: "l:other", text: "nope" }, { key: lines[0].key }] },
      lines
    );
    expect(fixes).toEqual({ [lines[0].key]: "New Garage Doors", [lines[1].key]: "garagedoors" });
    const fixed = applyAdFixes(g.ads, fixes);
    expect(fixed[0].fields.headlines?.[0]).toEqual({ ...g.ads[0].fields.headlines?.[0], text: "New Garage Doors" });
    expect(fixed[0].paths).toEqual(["garagedoors", ""]);
  });

  it("finds and fixes sitelinks, callouts and snippet values", () => {
    const p = plan([
      {
        ...search,
        assets: [
          { id: "s1", kind: "sitelink", text: "Financing options for every home", detail: "Easy monthly payments on all new doors\nApply online" },
          { id: "k1", kind: "callout", text: "Family owned and operated since 1985" },
          { id: "v1", kind: "snippet", text: "Types", detail: "Carriage house garage doors, Modern, Traditional" },
          { id: "v2", kind: "snippet", text: "Styles", detail: "Steel\nWood composite doors for every home\nGlass" },
        ],
      },
    ]);
    const assets = p.campaigns[0].assets;
    const lines = assetLinesOverLimit(assets);
    expect(lines.map((l) => l.key)).toEqual(["a:s1", "d:s1:0", "a:k1", "v:v1:0", "v:v2:1"]);
    const fixed = applyAssetFixes(assets, { "a:s1": "Financing Options", "d:s1:0": "Easy monthly payments", "a:k1": "Family Owned", "v:v1:0": "Carriage House", "v:v2:1": "Wood Composite" });
    expect(fixed.map((a) => [a.text, a.detail])).toEqual([
      ["Financing Options", "Easy monthly payments\nApply online"],
      ["Family Owned", ""],
      ["Types", "Carriage House, Modern, Traditional"],
      ["Styles", "Steel\nWood Composite\nGlass"],
    ]);
    expect(applyAssetFixes(assets, {})).toEqual(assets);
  });

  it("lists the ad groups and campaigns with lines over their limits, in the plan's order", () => {
    const long = "This headline is far too long for Google";
    const callout = { kind: "callout", text: "Family owned and operated since 1985" };
    const p = plan([
      { ...search, assets: [callout], groups: [{ id: "g1", name: "Replacement", ads: [{ fields: { headlines: [long, "Fine"] } }] }, { id: "g2", ads: [{ fields: { headlines: ["Fine"] } }] }] },
      // Other platforms have no asset limits.
      { id: "c2", platform: "other", type: "other", name: "Radio", assets: [callout], groups: [{ id: "g3" }] },
      { id: "c3", platform: "google", type: "search", name: "", groups: [{ id: "g4", ads: [{ fields: { headlines: [long, `${long}!`] } }] }] },
    ]);
    expect(sectionsOverLimit(p)).toEqual([
      { key: "g:c1:g1", kind: "group", campaignId: "c1", groupId: "g1", campaign: "Garage Doors Search", group: "Replacement", lines: 1 },
      { key: "c:c1", kind: "campaign", campaignId: "c1", groupId: null, campaign: "Garage Doors Search", group: null, lines: 1 },
      { key: "g:c3:g4", kind: "group", campaignId: "c3", groupId: "g4", campaign: "Campaign 3", group: "Ad group 1", lines: 2 },
    ]);
    expect(assetLimitsApply({ platform: "microsoft", type: "search" })).toBe(true);
    expect(assetLimitsApply({ platform: "meta", type: "leads" })).toBe(false);
  });
});
