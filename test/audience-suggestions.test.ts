import { describe, expect, it } from "vitest";
import { adsUse, audienceSuggestions, strongAudience } from "@/lib/audience-suggestions";
import { audienceNamesText, EMPTY, type AudienceMetrics, type AudienceRow } from "@/lib/audiences";
import type { AdsAudienceRow, AdsAudiencesState } from "@/lib/ads-audiences";

const m = (sessions: number, keyEvents: number, revenue = 0): AudienceMetrics => ({ ...EMPTY, sessions, keyEvents, revenue, users: sessions });
const ga4 = (name: string, cur: AudienceMetrics): AudienceRow => ({ name, cur, prev: { ...EMPTY }, placeholder: false });
const site = m(10_000, 200); // 2%
const money = (v: number) => `$${v.toFixed(2)}`;

const adsRow = (name: string, o: Partial<AdsAudienceRow>): AdsAudienceRow => ({
  key: name,
  name,
  type: "USER_LIST",
  campaigns: 1,
  cost: 0,
  impressions: 1000,
  clicks: 0,
  conversions: 0,
  value: 0,
  ...o,
});
const ads = (o: Partial<Extract<AdsAudiencesState, { state: "ok" }>>): AdsAudiencesState => ({
  state: "ok",
  currency: "USD",
  dataStart: "2026-11-01",
  dataEnd: "2026-12-14",
  accounts: 1,
  otherCurrency: 0,
  adGrants: false,
  audiences: [],
  age: [],
  gender: [],
  lists: [],
  ...o,
});

describe("strongAudience", () => {
  it("needs enough data and a lift that isn't chance", () => {
    expect(strongAudience(m(500, 50), site)?.rateLift).toBeCloseTo(5);
    expect(strongAudience(m(50, 10), site)).toBeNull(); // too few sessions
    expect(strongAudience(m(500, 4), site)).toBeNull(); // too few key events
    expect(strongAudience(m(300, 8), site)).toBeNull(); // 2.7%, within chance of 2%
    expect(strongAudience(m(500, 10, 5000), { ...site, revenue: 10_000 })?.revenueLift).toBeCloseTo(10);
  });
});

describe("adsUse", () => {
  it("tells used, listed, missing and no ads apart by name", () => {
    const a = ads({ audiences: [adsRow("Past donors", { cost: 10 })], lists: [{ name: "newsletter ", type: "RULE_BASED", size: 1000 }] });
    expect(adsUse(" past donors", a)).toBe("used");
    expect(adsUse("Newsletter", a)).toBe("listed");
    expect(adsUse("Volunteers", a)).toBe("not_in_ads");
    expect(adsUse("Volunteers", { state: "none" })).toBe("no_ads");
  });
});

describe("audienceSuggestions", () => {
  it("grows strong audiences the ads don't use, and finds more like the best", () => {
    const list = audienceSuggestions({
      ga4: [ga4("Past donors", m(500, 50)), ga4("Newsletter", m(400, 30)), ga4("Blog readers", m(2000, 20))],
      site,
      ads: ads({ audiences: [adsRow("Newsletter", { cost: 5 })], lists: [{ name: "Past donors", type: "RULE_BASED", size: 900 }] }),
      money,
    });
    expect(list.map((s) => [s.kind, s.audience])).toEqual([
      ["grow", "Past donors"],
      ["find_more", "Past donors"],
    ]);
    expect(list[0].action).toContain("no campaign uses");
    expect(list[0].why).toContain("Key event rate 10.0%, 5.0x the site's 2.0%");
  });

  it("bids up and cuts back Google Ads audiences against the account by ROAS", () => {
    const list = audienceSuggestions({
      ga4: null,
      site: null,
      ads: ads({
        age: [adsRow("25-34", { cost: 1000, clicks: 1000, conversions: 50, value: 3000 })],
        audiences: [
          adsRow("Donors", { cost: 100, clicks: 50, conversions: 10, value: 600 }),
          adsRow("In-market cars", { cost: 200, clicks: 150, conversions: 0 }),
          adsRow("Small", { cost: 5, clicks: 3 }),
        ],
      }),
      money,
    });
    expect(list.map((s) => [s.kind, s.audience])).toEqual([
      ["bid_up", "Donors"],
      ["cut_back", "In-market cars"],
      ["basis", null],
    ]);
    expect(list[0].why).toBe("ROAS 6.0x against the account's 3.0x, on $100.00 and 10 conversions.");
    expect(list[2].title).toBe("Google Ads audiences judged by ROAS");
  });

  it("uses conversions per click for Ad Grants", () => {
    const list = audienceSuggestions({
      ga4: null,
      site: null,
      ads: ads({
        adGrants: true,
        age: [adsRow("25-34", { cost: 1000, clicks: 1000, conversions: 20, value: 500 })],
        audiences: [adsRow("Donors", { cost: 100, clicks: 100, conversions: 6 })],
      }),
      money,
    });
    expect(list[0]).toMatchObject({ kind: "bid_up", why: "6.0% of clicks convert against the account's 2.0%, over 100 clicks." });
    expect(list.at(-1)!.title).toBe("Google Ads audiences judged by conversions per click");
  });

  it("says when there's not enough data", () => {
    const list = audienceSuggestions({ ga4: [ga4("New", m(20, 1))], site, ads: { state: "none" }, money });
    expect(list).toHaveLength(1);
    expect(list[0].kind).toBe("not_enough");
  });
});

describe("audienceNamesText", () => {
  it("lists names only, or nothing", () => {
    expect(audienceNamesText({ ga4: [], ads: [] })).toBeNull();
    const t = audienceNamesText({ ga4: ["Past donors"], ads: ["Customer list"] })!;
    expect(t).toContain("GA4 audiences: Past donors");
    expect(t).toContain("Google Ads audience lists: Customer list");
  });
});
