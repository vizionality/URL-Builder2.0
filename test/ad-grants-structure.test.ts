import { describe, expect, it } from "vitest";
import { MAX_LISTED, isSingleWord, structureChecks, structureSnapshot, type StructurePart } from "@/lib/ad-grants-structure";

type Json = Record<string, unknown>;
const empty = (): Record<StructurePart, Json[]> => ({
  campaigns: [],
  ad_groups: [],
  ads: [],
  keywords: [],
  sitelinks: [],
  account_sitelinks: [],
  locations: [],
});

const campaign = (id: string, bidding = "MAXIMIZE_CONVERSIONS", ceiling?: string): Json => ({
  campaign: { id, name: `Campaign ${id}`, biddingStrategyType: bidding, ...(ceiling ? { targetSpend: { cpcBidCeilingMicros: ceiling } } : {}) },
});
const group = (c: string, id: string, bid?: string): Json => ({ campaign: { id: c }, adGroup: { id, name: `Group ${id}`, ...(bid ? { cpcBidMicros: bid } : {}) } });
const ad = (g: string): Json => ({ adGroup: { id: g } });
const keyword = (c: string, text: string, qs?: number): Json => ({
  campaign: { id: c },
  adGroup: { id: "g1", name: "Group g1" },
  adGroupCriterion: { keyword: { text, matchType: "PHRASE" }, ...(qs ? { qualityInfo: { qualityScore: qs } } : {}) },
});

// A campaign that passes every check.
function healthy(): Record<StructurePart, Json[]> {
  const p = empty();
  p.campaigns.push(campaign("1"));
  p.ad_groups.push(group("1", "g1"), group("1", "g2"));
  p.ads.push(ad("g1"), ad("g1"), ad("g2"), ad("g2"));
  p.keywords.push(keyword("1", "food bank volunteer", 7), keyword("1", "donate winter coats"));
  p.sitelinks.push({ campaign: { id: "1" }, asset: { id: "a1" } }, { campaign: { id: "1" }, asset: { id: "a2" } });
  p.locations.push({ campaign: { id: "1" }, campaignCriterion: { criterionId: "2840" } });
  return p;
}

const byId = (p: Record<StructurePart, Json[]>, usd = true) => Object.fromEntries(structureChecks(structureSnapshot(p), { usd }).map((c) => [c.id, c]));

describe("isSingleWord", () => {
  it("counts words without match type marks", () => {
    expect(isSingleWord("volunteer")).toBe(true);
    expect(isSingleWord("[volunteer]")).toBe(true);
    expect(isSingleWord('"+donate"')).toBe(true);
    expect(isSingleWord("food bank")).toBe(false);
    expect(isSingleWord("  donate   now ")).toBe(false);
  });
});

describe("structureChecks", () => {
  it("passes a healthy account", () => {
    const checks = structureChecks(structureSnapshot(healthy()), { usd: true });
    expect(checks.every((c) => c.ok)).toBe(true);
    expect(checks.map((c) => c.id)).toEqual(["quality", "single_word", "ad_groups", "sitelinks", "locations", "max_cpc", "ads"]);
  });

  it("flags Quality Score 1 or 2 but not keywords without a score", () => {
    const p = healthy();
    p.keywords.push(keyword("1", "free food near me", 2), keyword("1", "soup kitchen hours", 3));
    const c = byId(p).quality;
    expect(c.ok).toBe(false);
    expect(c.items).toEqual(["free food near me (Quality Score 2), in Campaign 1 > Group g1"]);
  });

  it("flags single-word keywords and lists at most MAX_LISTED", () => {
    const p = healthy();
    for (let i = 0; i < MAX_LISTED + 5; i++) p.keywords.push(keyword("1", `word${i}`));
    const c = byId(p).single_word;
    expect(c.ok).toBe(false);
    expect(c.items).toHaveLength(MAX_LISTED);
    expect(c.more).toBe(5);
  });

  it("needs 2 ad groups a campaign and counts only campaigns it read", () => {
    const p = healthy();
    p.campaigns.push(campaign("2"));
    p.ad_groups.push(group("2", "g3"), group("9", "g9"));
    p.locations.push({ campaign: { id: "2" } });
    p.sitelinks.push({ campaign: { id: "2" }, asset: { id: "a1" } }, { campaign: { id: "2" }, asset: { id: "a3" } });
    p.ads.push(ad("g3"), ad("g3"));
    const c = byId(p).ad_groups;
    expect(c.ok).toBe(false);
    expect(c.items).toEqual(["Campaign 2: 1 ad group"]);
  });

  it("counts the account's sitelinks for every campaign", () => {
    const p = healthy();
    p.sitelinks = [{ campaign: { id: "1" }, asset: { id: "a1" } }];
    expect(byId(p).sitelinks.ok).toBe(false);
    p.account_sitelinks.push({ asset: { id: "x" } });
    expect(byId(p).sitelinks.ok).toBe(true);
  });

  it("needs location targeting", () => {
    const p = healthy();
    p.locations = [];
    expect(byId(p).locations.items).toEqual(["Campaign 1"]);
  });

  it("caps manual bids and Maximize clicks at $2, not conversion bidding", () => {
    const p = healthy();
    p.ad_groups = [group("1", "g1", "5000000"), group("1", "g2", "1500000")];
    expect(byId(p).max_cpc.ok).toBe(true);
    p.campaigns = [campaign("1", "MANUAL_CPC")];
    expect(byId(p).max_cpc.items).toEqual(["Campaign 1 > Group g1: max CPC $5.00"]);
    p.campaigns = [campaign("1", "TARGET_SPEND")];
    expect(byId(p).max_cpc.items).toEqual(["Campaign 1: Maximize clicks without a bid limit"]);
    p.campaigns = [campaign("1", "TARGET_SPEND", "2000000")];
    expect(byId(p).max_cpc.ok).toBe(true);
  });

  it("leaves the $2 check out for other currencies", () => {
    expect(byId(healthy(), false).max_cpc).toBeUndefined();
  });

  it("treats 2 ads an ad group as advice", () => {
    const p = healthy();
    p.ads = [ad("g1"), ad("g1"), ad("g2")];
    const c = byId(p).ads;
    expect(c).toMatchObject({ ok: false, kind: "advice", items: ["Campaign 1 > Group g2: 1 ad"] });
  });
});
