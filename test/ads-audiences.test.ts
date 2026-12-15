import { describe, expect, it } from "vitest";
import {
  adsAudienceRows,
  audienceQuery,
  costPerConversion,
  roas,
  toAudienceRows,
  toUserLists,
  type StoredAudienceRow,
} from "@/lib/ads-audiences";

const metrics = { costMicros: "2000000", impressions: "100", clicks: "10", conversions: 1, conversionsValue: 50 };

describe("audienceQuery", () => {
  it("reads each part's view for the dates, with a plainer form", () => {
    expect(audienceQuery("ad_group", "2026-12-01", "2026-12-03")).toContain("FROM ad_group_audience_view WHERE segments.date BETWEEN '2026-12-01' AND '2026-12-03'");
    expect(audienceQuery("ad_group", "2026-12-01", "2026-12-03")).toContain("ad_group_criterion.display_name");
    expect(audienceQuery("ad_group", "2026-12-01", "2026-12-03", true)).not.toContain("display_name");
    expect(audienceQuery("campaign", "2026-12-01", "2026-12-03")).toContain("FROM campaign_audience_view");
    expect(audienceQuery("age", "2026-12-01", "2026-12-03")).toContain("age_range_view");
    expect(audienceQuery("gender", "2026-12-01", "2026-12-03")).toContain("gender_view");
    expect(() => audienceQuery("age", "2026-12-03", "2026-12-01")).toThrow();
    expect(() => audienceQuery("age", "x' OR 1=1", "2026-12-01")).toThrow();
  });
});

describe("toAudienceRows", () => {
  it("reads audiences, summing repeats, and names age and gender", () => {
    const base = { segments: { date: "2026-12-01" }, campaign: { id: "1", name: "Donate", advertisingChannelType: "SEARCH" }, adGroup: { id: "9" }, metrics };
    const rows = toAudienceRows("ad_group", [
      { ...base, adGroupCriterion: { criterionId: "5", type: "USER_LIST", displayName: "Past donors" } },
      { ...base, adGroupCriterion: { criterionId: "5", type: "USER_LIST", displayName: "Past donors" } },
      { ...base, adGroupCriterion: { criterionId: "6", type: "USER_INTEREST" } },
      { segments: { date: "bad" }, campaign: { id: "1" }, adGroupCriterion: { criterionId: "7" } },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ part: "ad_group", ad_group_id: "9", name: "Past donors", cost_micros: 4_000_000, clicks: 20, conversions_value: 100 });
    expect(rows[1].name).toBe("Interest or in-market segment 6");

    const camp = toAudienceRows("campaign", [{ ...base, campaignCriterion: { criterionId: "8", type: "CUSTOM_AUDIENCE", displayName: "Volunteers" } }]);
    expect(camp[0]).toMatchObject({ ad_group_id: "", criterion_type: "CUSTOM_AUDIENCE" });

    const age = toAudienceRows("age", [{ ...base, adGroupCriterion: { criterionId: "503002", ageRange: { type: "AGE_RANGE_25_34" } } }]);
    expect(age[0]).toMatchObject({ name: "25-34", criterion_type: "AGE_RANGE" });
    const gender = toAudienceRows("gender", [{ ...base, adGroupCriterion: { criterionId: "10", gender: { type: "FEMALE" } } }]);
    expect(gender[0].name).toBe("Female");
  });

  it("reads the account's lists", () => {
    expect(toUserLists([{ userList: { id: "1", name: "Donors", type: "CRM_BASED", membershipStatus: "OPEN", sizeForSearch: "1200" } }, { userList: {} }])).toEqual([
      { list_id: "1", name: "Donors", list_type: "CRM_BASED", status: "OPEN", size_search: 1200, size_display: null },
    ]);
  });
});

describe("adsAudienceRows", () => {
  const row = (o: Partial<StoredAudienceRow>): StoredAudienceRow => ({
    customer_id: "1",
    part: "ad_group",
    date: "2026-12-01",
    campaign_id: "1",
    criterion_id: "5",
    criterion_type: "USER_LIST",
    name: "Past donors",
    cost_micros: 1_000_000,
    impressions: 100,
    clicks: 10,
    conversions: 1,
    conversions_value: 40,
    ...o,
  });

  it("sums one audience across campaigns and levels, most spend first", () => {
    const rows = adsAudienceRows(
      [
        row({}),
        row({ campaign_id: "2", part: "campaign", name: "past donors " }),
        row({ name: "Volunteers", criterion_type: "CUSTOM_AUDIENCE", cost_micros: 5_000_000 }),
        row({ part: "age", name: "25-34" }),
      ],
      ["ad_group", "campaign"]
    );
    expect(rows.map((r) => [r.name, r.campaigns])).toEqual([
      ["Volunteers", 1],
      ["Past donors", 2],
    ]);
    expect(rows[1]).toMatchObject({ cost: 2, clicks: 20, conversions: 2, value: 80 });
    expect(roas(rows[1])).toBe(40);
    expect(costPerConversion(rows[1])).toBe(1);
    expect(roas({ cost: 1, impressions: 1, clicks: 1, conversions: 0, value: 0 })).toBeNull();
  });
});
