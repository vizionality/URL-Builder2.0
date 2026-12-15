import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE } from "@/lib/onboarding";
import { KEY_EVENT_WORDS, LEADS, cleanEventName, mainResultOf, resultMetric, resultWords, revenueMetric } from "@/lib/main-result";

describe("mainResultOf", () => {
  it("is leads until someone answers, and for the lead types", () => {
    expect(mainResultOf(EMPTY_PROFILE, null)).toEqual(LEADS);
    expect(mainResultOf({ types: ["b2b_sales"], main: "b2b_sales", sector: null }, "donate")).toEqual(LEADS);
  });
  it("follows the main type only", () => {
    const shop = mainResultOf({ types: ["nonprofit", "ecommerce"], main: "ecommerce", sector: null }, "donate");
    expect(shop.kind).toBe("purchases");
    const np = mainResultOf({ types: ["nonprofit", "ecommerce"], main: "nonprofit", sector: null }, "donate");
    expect(np).toMatchObject({ kind: "donations", label: "Donations", event: "donate" });
  });
  it("keeps a nonprofit on leads until its donation event is picked", () => {
    expect(mainResultOf({ types: ["nonprofit"], main: "nonprofit", sector: null }, null)).toEqual(LEADS);
    expect(mainResultOf({ types: ["nonprofit"], main: "nonprofit", sector: null }, "bad name!")).toEqual(LEADS);
  });
});

describe("metrics", () => {
  it("names the GA4 metric", () => {
    expect(resultMetric(LEADS, "keyEvents")).toBe("keyEvents");
    const np = mainResultOf({ types: ["nonprofit"], main: "nonprofit", sector: null }, "donate");
    expect(resultMetric(np, "keyEvents")).toBe("keyEvents:donate");
    expect(resultMetric(np, "conversions")).toBe("conversions:donate");
    const shop = mainResultOf({ types: ["ecommerce"], main: "ecommerce", sector: null }, null);
    expect(resultMetric(shop, "keyEvents")).toBe("ecommercePurchases");
    expect(revenueMetric(shop)).toBe("purchaseRevenue");
    expect(revenueMetric(np)).toBeNull();
  });
  it("cleans event names", () => {
    expect(cleanEventName(" donate ")).toBe("donate");
    expect(cleanEventName("1donate")).toBeNull();
    expect(cleanEventName("a".repeat(41))).toBeNull();
    expect(cleanEventName(5)).toBeNull();
  });
});

describe("resultWords", () => {
  it("keeps GA4's words for leads and names the others", () => {
    expect(resultWords(LEADS)).toEqual(KEY_EVENT_WORDS);
    const np = mainResultOf({ types: ["nonprofit"], main: "nonprofit", sector: null }, "donate");
    expect(resultWords(np)).toEqual({ label: "Donations", lower: "donations", rate: "Donation rate", short: "Donation rate", one: "donation" });
  });
});
