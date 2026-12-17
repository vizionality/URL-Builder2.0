import { describe, expect, it } from "vitest";
import { adPlatformOf, campaignKey, nameKey, summarizeRoi, type SpendRow } from "@/lib/donation-roi";
import type { StoredDonation } from "@/lib/donations";

const gift = (o: Partial<StoredDonation>): StoredDonation => ({
  donated_at: "2026-12-10T12:00:00.000Z",
  amount: 50,
  currency: "USD",
  recurring: false,
  donor_key: null,
  campaign: null,
  utm_source: null,
  utm_medium: null,
  utm_campaign: null,
  ...o,
});
const range = { start: "2026-12-01", end: "2026-12-31", firstSeen: new Map<string, string>() };

describe("which ads a donation came from", () => {
  it("needs a paid medium, except for a Google Ads source", () => {
    expect(adPlatformOf("google", "cpc")).toBe("google");
    expect(adPlatformOf("Google", "Paid")).toBe("google");
    expect(adPlatformOf("google", "organic")).toBeNull();
    expect(adPlatformOf("adwords", null)).toBe("google");
    expect(adPlatformOf("facebook", "paid_social")).toBe("meta");
    expect(adPlatformOf("ig", "cpc")).toBe("meta");
    expect(adPlatformOf("facebook", "social")).toBeNull();
    expect(adPlatformOf("newsletter", "email")).toBeNull();
    expect(adPlatformOf(null, "cpc")).toBeNull();
  });

  it("compares campaign names without case, spaces or punctuation", () => {
    expect(campaignKey("Year End 2026")).toBe(campaignKey("year_end-2026"));
    expect(campaignKey(null)).toBe("");
  });
});

describe("cost per donor", () => {
  const spend: SpendRow[] = [
    { platform: "google", grant: false, campaign: "Year End", spend: 300 },
    { platform: "google", grant: true, campaign: "Grants Brand", spend: 900 },
    { platform: "meta", grant: false, campaign: "Lookalike Donors", spend: 200 },
    { platform: "meta", grant: false, campaign: "Lookalike Donors", spend: 100 },
  ];

  it("splits spend and donations by channel and ad campaign", () => {
    const donations = [
      gift({ utm_source: "google", utm_medium: "cpc", utm_campaign: "year_end", donor_key: "a", amount: 100 }),
      gift({ utm_source: "google", utm_medium: "cpc", utm_campaign: "year_end", donor_key: "a", amount: 50 }),
      gift({ utm_source: "google", utm_medium: "cpc", utm_campaign: "grants_brand", donor_key: "b", amount: 25 }),
      gift({ utm_source: "facebook", utm_medium: "paid_social", utm_campaign: "lookalike_donors", donor_key: "c", amount: 600 }),
      gift({ utm_source: "newsletter", utm_medium: "email", donor_key: "d", amount: 1000 }),
      gift({ utm_source: "google", utm_medium: "cpc", utm_campaign: "year_end", donor_key: "e", donated_at: "2026-11-30T12:00:00.000Z" }),
    ];
    const r = summarizeRoi(donations, spend, { ...range, firstSeen: new Map([["a", "2026-12-10"], ["c", "2025-01-01"]]) });
    expect(r.channels.map((c) => [c.channel, c.spend, c.donations, c.donors, c.raised])).toEqual([
      ["google_ads", 300, 2, 1, 150],
      ["ad_grants", 900, 1, 1, 25],
      ["meta", 300, 1, 1, 600],
    ]);
    const google = r.channels[0];
    expect(google).toMatchObject({ costPerDonor: 300, costPerFirstTime: 300, costPerDonation: 150, roas: 0.5 });
    expect(r.channels[2]).toMatchObject({ costPerDonor: 300, costPerFirstTime: null, roas: 2 });
    expect(r.campaigns.map((c) => [c.label, c.channel, c.spend, c.donations])).toEqual([
      ["Grants Brand", "ad_grants", 900, 1],
      ["Lookalike Donors", "meta", 300, 1],
      ["Year End", "google_ads", 300, 2],
    ]);
    expect(r.unmatched).toBe(0);
  });

  it("puts unmatched Google donations on paid spend, else on Ad Grants, and counts them", () => {
    const donations = [gift({ utm_source: "google", utm_medium: "cpc", utm_campaign: "something_else" })];
    expect(summarizeRoi(donations, spend, range)).toMatchObject({ unmatched: 1 });
    expect(summarizeRoi(donations, spend, range).channels[0]).toMatchObject({ channel: "google_ads", donations: 1 });
    const grantsOnly = spend.filter((s) => s.grant);
    expect(summarizeRoi(donations, grantsOnly, range).channels).toEqual([expect.objectContaining({ channel: "ad_grants", donations: 1 })]);
  });

  it("counts each donation without a donor code as its own donor, and has no cost without spend", () => {
    const donations = [gift({ utm_source: "facebook", utm_medium: "paid" }), gift({ utm_source: "facebook", utm_medium: "paid" })];
    const r = summarizeRoi(donations, [], range);
    expect(r.channels).toEqual([expect.objectContaining({ channel: "meta", spend: 0, donors: 2, costPerDonor: null, roas: null })]);
    expect(r.campaigns).toEqual([]);
  });
});

describe("Bloomerang gifts matched by name", () => {
  const spend: SpendRow[] = [
    { platform: "google", grant: true, campaign: "Year End 2026 (Search)", spend: 500 },
    { platform: "meta", grant: false, campaign: "Spring Gala Ads", spend: 200 },
  ];

  it("leaves out words that only say what kind of campaign it is", () => {
    expect(nameKey("Year End Appeal 2026")).toBe(nameKey("Year End 2026 (Search)"));
    expect(nameKey("Spring Gala")).toBe(nameKey("Spring Gala Ads"));
    expect(nameKey("Annual Fund")).toBe("annual");
  });

  it("counts a Bloomerang gift for the ad campaign of the same name, and says how many", () => {
    const donations = [
      gift({ source: "bloomerang", campaign: "Year End Appeal 2026", donor_key: "a", amount: 300 }),
      gift({ source: "bloomerang", campaign: "Spring Gala", donor_key: "b", amount: 100 }),
      gift({ source: "bloomerang", campaign: "Golf Outing" }),
      gift({ source: "givebutter", campaign: "Spring Gala" }),
      gift({ source: "csv", campaign: "Year End Appeal 2026" }),
    ];
    const r = summarizeRoi(donations, spend, range);
    expect(r.byName).toBe(2);
    expect(r.unmatched).toBe(0);
    expect(r.channels.map((c) => [c.channel, c.donations, c.raised])).toEqual([
      ["ad_grants", 1, 300],
      ["meta", 1, 100],
    ]);
    expect(r.campaigns.find((c) => c.label === "Year End 2026 (Search)")).toMatchObject({ donations: 1, costPerDonor: 500 });
  });

  it("matches nothing when two ad campaigns share the name", () => {
    const twins: SpendRow[] = [...spend, { platform: "google", grant: false, campaign: "Spring Gala Search", spend: 50 }];
    expect(summarizeRoi([gift({ source: "bloomerang", campaign: "Spring Gala" })], twins, range).byName).toBe(0);
  });
});
