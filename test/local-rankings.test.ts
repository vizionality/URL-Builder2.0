import { describe, expect, it } from "vitest";
import { cleanListing, listingFrom, localRanking, localSummary, mapsQuery, moveUpAdvice, namesPlace, type Listing } from "@/lib/local-rankings";

describe("Google Maps rankings", () => {
  it("puts the place in the search", () => {
    expect(mapsQuery("pellet stove", "Worcester,Massachusetts,United States")).toBe("pellet stove Worcester Massachusetts");
    expect(mapsQuery("pellet stove", "")).toBe("pellet stove");
    // "near me" goes; a search that names a place keeps its own.
    expect(mapsQuery("garage door repair near me", "Kent County,Rhode Island,United States")).toBe("garage door repair Kent County Rhode Island");
    expect(mapsQuery("garage door companies near my location", "Warwick,Rhode Island,United States")).toBe("garage door companies Warwick Rhode Island");
    expect(mapsQuery("garage door repair new bedford ma", "Kent County,Rhode Island,United States")).toBe("garage door repair new bedford ma");
    expect(mapsQuery("garage doors warwick", "Warwick,Rhode Island,United States")).toBe("garage doors warwick");
    expect(namesPlace("garage door", "Kent County,Rhode Island,United States")).toBe(false);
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

const gps = (lat: number, lng: number) => ({ latitude: lat, longitude: lng });
const raw = (position: number, title: string, o: Record<string, unknown> = {}) => ({
  position, title, place_id: `ChIJ${title.replace(/\W/g, "")}xxxxxxxx`, rating: 4.9, reviews: 1000, type: "Garage door supplier", gps_coordinates: gps(41.7, -71.45), ...o,
});
const mine: Listing = {
  placeId: "ChIJHearthsideDoorsxxxx", title: "Hearthside Doors", address: "1 Main St, Westport, MA", types: ["Door supplier"],
  rating: 4.6, reviews: 120, gps: { lat: 41.58, lng: -71.08 },
};

describe("the client's listing", () => {
  it("reads a Maps place and keeps only the right shape", () => {
    const l = listingFrom({ ...raw(1, "Hearthside Doors"), place_id: "ChIJHearthsideDoorsxxxx", types: ["Door supplier", "Garage door supplier"], address: "1 Main St" })!;
    expect(l).toMatchObject({ placeId: "ChIJHearthsideDoorsxxxx", title: "Hearthside Doors", types: ["Door supplier", "Garage door supplier"], gps: { lat: 41.7, lng: -71.45 } });
    expect(cleanListing(l)).toEqual(l);
    expect(cleanListing({ placeId: "bad id!", title: "X" })).toBeNull();
    expect(listingFrom({ title: "No id" })).toBeNull();
  });

  it("matches by place ID once picked, not by name", () => {
    const results = [raw(1, "Hearthside Patio Doors"), { ...raw(7, "Hearthside Doors"), place_id: "ChIJHearthsideDoorsxxxx" }];
    const r = localRanking("garage door", results, { name: "Hearthside", domain: null, listing: mine });
    expect(r.yourPosition).toBe(7);
    expect(r.top.map((p) => p.mine)).toEqual([false, true]);
  });
});

describe("how to move up", () => {
  const leaders = [raw(1, "Precision Garage"), raw(2, "Patriots Overhead", { reviews: 900 }), raw(3, "Fagan Door", { reviews: 1100 })];

  it("asks to pick the listing and says when the client is nowhere", () => {
    const r = localRanking("garage door repair", leaders, { name: "Hearthside Doors", domain: null });
    const ids = moveUpAdvice([r], null, "Kent County,Rhode Island,United States").map((a) => a.id);
    expect(ids).toEqual(["listing", "missing", "services"]);
  });

  it("works out reviews, category, distance and services from the numbers", () => {
    const a = localRanking("garage door repair", leaders, { name: "x", domain: null, listing: mine });
    const b = localRanking("garage doors warwick", [...leaders.slice(0, 2), { ...raw(3, "Hearthside Doors"), place_id: mine.placeId }], { name: "x", domain: null, listing: mine });
    const advice = moveUpAdvice([a, b], mine, "Kent County,Rhode Island,United States");
    expect(advice.map((x) => x.id)).toEqual(["reviews", "rating", "category", "distance", "services"]);
    expect(advice[0].title).toBe("Get about 880 more reviews");
    expect(advice[2].title).toBe('Add "Garage door supplier" as a category');
    expect(advice[3].title).toMatch(/^You're about \d+ miles from the businesses that rank here$/);
    expect(advice[3].detail).toContain('"garage doors warwick" (spot 3)');
    expect(advice[4].title).toBe('Show up for "repair"');
  });

  it("says nothing it can't back", () => {
    const top = { ...raw(1, "Hearthside Doors"), place_id: mine.placeId, reviews: 2000, rating: 4.9, type: "Door supplier", gps_coordinates: gps(41.58, -71.08) };
    const r = localRanking("garage door", [top, ...leaders.slice(0, 2)], { name: "x", domain: null, listing: { ...mine, reviews: 2000, rating: 4.9 } });
    expect(moveUpAdvice([r], { ...mine, reviews: 2000, rating: 4.9 }, null)).toEqual([]);
    expect(moveUpAdvice([], mine, null)).toEqual([]);
  });
});
