import { describe, expect, it } from "vitest";
import { sortAreas, AREAS_QUERY, areaTargets as areaTargetsOf, campaignAreas, geoNamesQuery, advertisersFrom, brandWords, cleanPhrase, pageSummary, phrasesAnswer, phrasesPrompt, seedPhrases } from "@/lib/competitor-suggest";

describe("the searches to check", () => {
  const brand = brandWords("Hilltop Patio", "https://www.hilltoppatio.com");

  it("knows the client's brand words", () => {
    expect(brand).toEqual(["hilltoppatio", "hilltop"]);
    expect(brandWords("Bo", null)).toEqual([]);
  });

  it("picks top non-brand search terms, two words or more first", () => {
    const rows = [
      { search_term: "Patio Furniture", clicks: 10, conversions: 1 },
      { search_term: "patio furniture", clicks: "5", conversions: null },
      { search_term: "hilltop patio hours", clicks: 50, conversions: 4 },
      { search_term: "Hill Top Patio", clicks: 30, conversions: 0 },
      { search_term: "firepits", clicks: 40, conversions: 0 },
      { search_term: "outdoor kitchen near me", clicks: 8, conversions: 0 },
      { search_term: "zero", clicks: 0, conversions: 0 },
    ];
    expect(seedPhrases(rows, brand)).toEqual(["patio furniture", "outdoor kitchen near me", "firepits"]);
    expect(seedPhrases(rows, brand, 1)).toEqual(["patio furniture"]);
  });

  it("cleans a typed search", () => {
    expect(cleanPhrase("  Patio   Heaters ")).toBe("patio heaters");
    expect(cleanPhrase("ab")).toBeNull();
    expect(cleanPhrase("x".repeat(81))).toBeNull();
    expect(cleanPhrase(5)).toBeNull();
  });
});

describe("the client's homepage", () => {
  it("reads the title and description", () => {
    const html = `<html><head><title>Hilltop &amp; Co | Patio Furniture</title>
      <meta charset="utf-8"><meta name="description" content="Outdoor furniture and fire pits in Rhode Island."></head></html>`;
    expect(pageSummary(html)).toBe("Hilltop & Co | Patio Furniture | Outdoor furniture and fire pits in Rhode Island.");
    expect(pageSummary("<p>nothing</p>")).toBe("");
  });

  it("reads a crafted page quickly", () => {
    const t = Date.now();
    pageSummary("<meta ".repeat(40_000) + "<title".repeat(20_000));
    pageSummary(`<meta name="description" content="${"a".repeat(250_000)}`);
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe("Claude's searches", () => {
  it("asks with the business and reads the answer", () => {
    expect(phrasesPrompt({ name: "Hilltop Patio", domain: "hilltoppatio.com", sector: null, summary: "" })).toBe(
      "<business>\nName: Hilltop Patio\nWebsite: hilltoppatio.com\n</business>"
    );
    const text = 'Sure: {"phrases": ["Patio Furniture Providence", "patio furniture providence", "hilltop patio", "fire pits ri", 7, "a", "b1c", "d2e", "f3g"]}';
    expect(phrasesAnswer(text, ["hilltoppatio", "hilltop"])).toEqual(["patio furniture providence", "fire pits ri", "b1c", "d2e", "f3g"]);
    expect(phrasesAnswer("no json", [])).toEqual([]);
  });
});

describe("who advertises", () => {
  it("counts each website once per search, leaving out the client and followed ones", () => {
    const results = [
      { phrase: "patio furniture", ads: [{ domain: "www.yardco.com", source: "YardCo", title: "Patio sets" }, { domain: "hilltoppatio.com" }, { domain: "shop.followed.com" }] },
      { phrase: "fire pits", ads: [{ displayed_link: "https://www.firepitplace.com/shop" }, { domain: "yardco.com", source: "YardCo" }, { domain: "yardco.com" }] },
      { phrase: "nothing", ads: undefined },
    ];
    const out = advertisersFrom(results, ["hilltoppatio.com", "followed.com"]);
    expect(out.map((a) => [a.domain, a.name, a.count, a.phrases])).toEqual([
      ["yardco.com", "YardCo", 2, ["patio furniture", "fire pits"]],
      ["firepitplace.com", "firepitplace.com", 1, ["fire pits"]],
    ]);
  });
});

describe("areas from the client's campaigns", () => {
  const rows = [
    { campaign: { id: "1" }, campaignCriterion: { location: { geoTargetConstant: "geoTargetConstants/1023191" } } },
    { campaign: { id: "2" }, campaignCriterion: { location: { geoTargetConstant: "geoTargetConstants/1023191" } } },
    { campaign: { id: "2" }, campaignCriterion: { location: { geoTargetConstant: "geoTargetConstants/2840" } } },
    { campaign: { id: "3" }, campaignCriterion: { location: { geoTargetConstant: "geoTargetConstants/1' OR 1=1" } } },
    { campaign: { id: "4" }, campaignCriterion: {} },
  ];

  it("counts each targeted place's campaigns and builds a safe names query", () => {
    const t = (areaTargetsOf(rows));
    expect(t).toEqual([
      { geo: "geoTargetConstants/1023191", campaigns: 2 },
      { geo: "geoTargetConstants/2840", campaigns: 1 },
    ]);
    expect(geoNamesQuery(t.map((x) => x.geo))).toBe(
      "SELECT geo_target_constant.resource_name, geo_target_constant.canonical_name, geo_target_constant.target_type FROM geo_target_constant WHERE geo_target_constant.resource_name IN ('geoTargetConstants/1023191', 'geoTargetConstants/2840')"
    );
    expect(geoNamesQuery(["geoTargetConstants/1' OR 1=1"])).toBeNull();
  });

  it("names the places, countries last", () => {
    const geoRows = [
      { geoTargetConstant: { resourceName: "geoTargetConstants/2840", canonicalName: "United States", targetType: "Country" } },
      { geoTargetConstant: { resourceName: "geoTargetConstants/1023191", canonicalName: "Providence,Rhode Island,United States", targetType: "City" } },
    ];
    expect(campaignAreas(areaTargetsOf(rows), geoRows)).toEqual([
      { name: "Providence,Rhode Island,United States", type: "City", campaigns: 2 },
      { name: "United States", type: "Country", campaigns: 1 },
    ]);
  });

  it("selects every field it filters on", () => {
    for (const f of ["campaign.status", "campaign_criterion.status", "campaign_criterion.type", "campaign_criterion.negative"]) {
      expect(AREAS_QUERY.split(" FROM ")[0]).toContain(f);
    }
  });
});

describe("area order", () => {
  it("puts cities and regions first, then postal codes, states and countries", () => {
    const areas = [
      { name: "United States", type: "Country", campaigns: 9 },
      { name: "01451,Massachusetts,United States", type: "Postal Code", campaigns: 3 },
      { name: "Massachusetts,United States", type: "State", campaigns: 5 },
      { name: "Worcester,Massachusetts,United States", type: "City", campaigns: 1 },
      { name: "Boston MA DMA", type: "DMA Region", campaigns: 2 },
    ];
    expect(sortAreas(areas).map((a) => a.type)).toEqual(["DMA Region", "City", "Postal Code", "State", "Country"]);
  });
});
