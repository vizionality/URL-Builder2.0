import { describe, expect, it } from "vitest";
import { localRanking, localSummary, mapsQuery } from "@/lib/local-rankings";

describe("Google Maps rankings", () => {
  it("puts the place in the search", () => {
    expect(mapsQuery("pellet stove", "Worcester,Massachusetts,United States")).toBe("pellet stove Worcester Massachusetts");
    expect(mapsQuery("pellet stove", "")).toBe("pellet stove");
  });

  const results = [
    { position: 1, title: "Stove Shoppe", rating: 4.8, reviews: 210, website: "https://stoveshoppe.com/" },
    { position: 2, title: "Hilltop Patio & Fireplace", rating: 4.6, reviews: 95, website: "https://www.hilltoppatio.com/" },
    { position: 3, title: "Hilltop Patio Outlet", rating: 4.1 },
    { position: 4 },
  ];

  it("finds the client by website, else by name", () => {
    const byDomain = localRanking("pellet stove", results, { name: "Hilltop Patio", domain: "hilltoppatio.com" });
    expect(byDomain.yourPosition).toBe(2);
    expect(byDomain.top.map((p) => [p.position, p.title, p.mine])).toEqual([
      [1, "Stove Shoppe", false],
      [2, "Hilltop Patio & Fireplace", true],
      [3, "Hilltop Patio Outlet", true],
    ]);
    const byName = localRanking("pellet stove", results.slice(2), { name: "Hilltop Patio", domain: null });
    expect(byName.yourPosition).toBe(3);
    expect(localRanking("x", undefined, { name: "A", domain: null })).toEqual({ query: "x", yourPosition: null, you: null, top: [] });
  });

  it("sums up across searches", () => {
    const a = localRanking("pellet stove", results, { name: "Hilltop Patio", domain: "hilltoppatio.com" });
    const b = localRanking("gas fireplace", results.slice(0, 1), { name: "Hilltop Patio", domain: "hilltoppatio.com" });
    expect(localSummary([a, b])).toEqual({ searches: 2, found: 1, bestPosition: 2, rating: 4.6, reviews: 95 });
  });
});
