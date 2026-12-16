import { describe, expect, it } from "vitest";
import { campaignKey, isPlaceholderCampaign, rate } from "@/lib/campaign-metrics";

describe("campaignKey and isPlaceholderCampaign", () => {
  it("matches names whatever their case or stray spaces", () => {
    expect(campaignKey("  Spring_Sale ")).toBe("spring_sale");
  });

  it("knows GA4's own values for sessions without a campaign", () => {
    for (const v of ["(direct)", "(organic)", "(referral)", "(not set)", " (none) ", ""]) expect(isPlaceholderCampaign(v)).toBe(true);
    for (const v of ["spring_sale", "(2026) launch", "sale (q1)"]) expect(isPlaceholderCampaign(v)).toBe(false);
  });
});


describe("rate", () => {
  it("divides, or gives null without a whole", () => {
    expect(rate(1, 4)).toBe(0.25);
    expect(rate(3, 0)).toBeNull();
  });
});
