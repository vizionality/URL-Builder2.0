import { describe, expect, it } from "vitest";
import { rankingFor, rivals, topQueries } from "@/lib/seo-competitors";

describe("the queries to check", () => {
  it("takes the top non-brand queries by clicks, then impressions", () => {
    const rows = [
      { keys: ["Hilltop Patio"], clicks: 90, impressions: 500, position: 1.2 },
      { keys: ["gas fireplace repair"], clicks: 12, impressions: 300, position: 6.4 },
      { keys: ["pellet stove"], clicks: 12, impressions: 900, position: 9.1 },
      { keys: ["Pellet Stove"], clicks: 3, impressions: 50, position: 9 },
      { keys: ["ab"], clicks: 50, impressions: 50, position: 2 },
    ];
    expect(topQueries(rows, ["hilltoppatio", "hilltop"]).map((q) => q.query)).toEqual(["pellet stove", "gas fireplace repair"]);
    expect(topQueries(rows, [], 1).map((q) => q.query)).toEqual(["hilltop patio"]);
  });
});

describe("one query's results", () => {
  const organic = [
    { position: 1, domain: "www.lowes.com", title: "Pellet stoves", link: "https://www.lowes.com/p" },
    { position: 2, link: "https://shop.hilltoppatio.com/stoves", title: "Our stoves" },
    { position: 3, domain: "stoveshoppe.com", link: "javascript:alert(1)" },
    { position: 4 },
  ];

  it("keeps the results and finds the client's own site", () => {
    const r = rankingFor("pellet stove", 9.1, organic, "https://www.hilltoppatio.com");
    expect(r.yourPosition).toBe(2);
    expect(r.results.map((x) => [x.position, x.domain, x.link])).toEqual([
      [1, "lowes.com", "https://www.lowes.com/p"],
      [2, "shop.hilltoppatio.com", "https://shop.hilltoppatio.com/stoves"],
      [3, "stoveshoppe.com", ""],
    ]);
    expect(rankingFor("x", null, undefined, null)).toEqual({ query: "x", gscPosition: null, yourPosition: null, results: [] });
  });

  it("ranks the sites that show on the most searches, leaving out the client", () => {
    const a = rankingFor("pellet stove", 9, organic, "hilltoppatio.com");
    const b = rankingFor("gas fireplace", 6, [{ position: 3, domain: "lowes.com" }, { position: 5, domain: "lowes.com" }, { position: 1, domain: "fireplacepros.com" }], "hilltoppatio.com");
    expect(rivals([a, b], "hilltoppatio.com")).toEqual([
      { domain: "lowes.com", queries: 2, bestPosition: 1, averagePosition: 2 },
      { domain: "fireplacepros.com", queries: 1, bestPosition: 1, averagePosition: 1 },
      { domain: "stoveshoppe.com", queries: 1, bestPosition: 3, averagePosition: 3 },
    ]);
  });
});
