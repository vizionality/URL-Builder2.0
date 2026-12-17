import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "@/lib/nav";
import { lockedHref, lockedLabel, lockReason, mayBeLocked, navOpen, relativePath, tierAllows, tierOf, type Tier } from "@/lib/tiers";

const trial = (expired: boolean) => ({ endsAt: "2027-02-01T00:00:00Z", expired, daysLeft: expired ? 0 : 10 });
const TIERS: Tier[] = ["trial", "ended", "essentials", "full"];

describe("tierOf", () => {
  it("reads the plan and the trial", () => {
    expect(tierOf("trial", trial(false))).toBe("trial");
    expect(tierOf("trial", trial(true))).toBe("ended");
    expect(tierOf("trial", null)).toBe("trial");
    expect(tierOf("essentials", null)).toBe("essentials");
    for (const p of ["pro", "managed", "business", "agency"] as const) expect(tierOf(p, null)).toBe("full");
  });
});

describe("full plans", () => {
  it("open every page, API route, sidebar item and tab", () => {
    for (const path of ["/c/a/competitor-ads", "/api/competitors", "/c/a/content", "/team", "/api/seo/local", "/c/a/dashboard/meta"]) {
      expect(tierAllows(path, "full")).toBe(true);
    }
    expect(NAV_ITEMS.every((i) => navOpen(i.href, "full"))).toBe(true);
  });
});

describe("the trial", () => {
  it("opens everything but the paid searches", () => {
    expect(tierAllows("/c/a/content", "trial")).toBe(true);
    expect(tierAllows("/c/a/dashboard/seo", "trial")).toBe(true);
    expect(tierAllows("/api/audiences", "trial")).toBe(true);
    expect(lockReason("/c/a/competitor-ads", "trial")).toBe("trial_excluded");
    for (const api of ["/api/competitors", "/api/seo/competitors", "/api/seo/local", "/api/questions"]) {
      expect(lockReason(api, "trial")).toBe("trial_excluded");
    }
    expect(navOpen("/competitor-ads", "trial")).toBe(false);
    expect(lockedLabel("/c/a/competitor-ads", "trial")).toBe("Competitor Ads");
  });
});

describe("after the trial: nothing is free", () => {
  it("locks every app page and API route", () => {
    for (const path of ["/c/a/dashboard", "/c/a/app", "/clients", "/c/a/integrations/google-analytics", "/c/a/campaign-plans"]) {
      expect(lockReason(path, "ended")).toBe("ended");
    }
    for (const api of ["/api/ga4/overview", "/api/client-data", "/api/campaign-plans", "/api/donations"]) {
      expect(lockReason(api, "ended")).toBe("ended");
    }
    expect(NAV_ITEMS.some((i) => navOpen(i.href, "ended"))).toBe(false);
    expect(lockedLabel("/c/a/dashboard", "ended")).toBeNull();
  });

  it("keeps the account's own pages, so the owner can pick a plan", () => {
    for (const path of ["/account", "/account/billing", "/locked", "/welcome", "/sign-out", "/invite/abc"]) {
      expect(tierAllows(path, "ended")).toBe(true);
    }
    for (const api of ["/api/me", "/api/clients", "/api/billing", "/api/billing/checkout", "/api/team/accept", "/api/notifications/settings"]) {
      expect(tierAllows(api, "ended")).toBe(true);
    }
  });
});

describe("Essentials", () => {
  it("opens the nonprofit core", () => {
    for (const path of [
      "/c/a/dashboard",
      "/c/a/dashboard/ads",
      "/c/a/dashboard/ai",
      "/c/a/dashboard/p/1",
      "/c/a/ad-grants",
      "/c/a/search-terms",
      "/c/a/campaign-plans",
      "/c/a/donations",
      "/c/a/form-submissions",
      "/c/a/reports",
      "/c/a/app",
      "/c/a/bulk",
      "/c/a/onboarding",
      "/c/a/integrations/google-ads",
      "/clients",
      "/activity",
    ]) {
      expect(tierAllows(path, "essentials"), path).toBe(true);
    }
    for (const api of [
      "/api/google-ads/grants",
      "/api/google-ads/search-terms",
      "/api/campaign-plans/ai",
      "/api/reports",
      "/api/donations",
      "/api/form-submissions",
      "/api/ga4/overview",
      "/api/content/voice",
      "/api/content/links",
      "/api/team/accept",
      "/api/meta/where-who",
    ]) {
      expect(tierAllows(api, "essentials"), api).toBe(true);
    }
  });

  it("locks Pro's features, pages and API routes", () => {
    for (const path of [
      "/c/a/audiences",
      "/c/a/measurement/signals",
      "/c/a/screener",
      "/c/a/campaign-audit",
      "/c/a/content",
      "/c/a/media",
      "/c/a/impact-test",
      "/c/a/competitor-ads",
      "/c/a/dashboard/seo",
      "/c/a/dashboard/social",
      "/c/a/dashboard/meta",
      "/c/a/dashboard/attribution",
      "/c/a/integrations/meta-ads",
      "/c/a/integrations/attribution",
      "/team",
    ]) {
      expect(lockReason(path, "essentials"), path).toBe("pro");
    }
    for (const api of [
      "/api/audiences",
      "/api/anomalies",
      "/api/screener",
      "/api/google-ads/audit",
      "/api/content/drafts",
      "/api/content/generate",
      "/api/media",
      "/api/competitors",
      "/api/seo/local",
      "/api/questions",
      "/api/social/report",
      "/api/meta/oauth/start",
      "/api/meta/accounts",
      "/api/ai/meta",
      "/api/attribution",
      "/api/team",
    ]) {
      expect(lockReason(api, "essentials"), api).toBe("pro");
    }
    expect(lockedLabel("/c/a/content", "essentials")).toBe("Content");
    expect(lockedLabel("/c/a/dashboard/seo", "essentials")).toBe("SEO Dashboard");
  });

  it("greys out Pro's sidebar items and dashboard tabs only", () => {
    const locked = NAV_ITEMS.filter((i) => !navOpen(i.href, "essentials")).map((i) => i.label);
    expect(locked).toEqual(
      expect.arrayContaining(["Audiences", "Signals", "Screener", "Content", "Media Library", "Impact Test", "Competitor Ads", "Campaign Audit", "Team"])
    );
    for (const open of ["Dashboard", "Reports", "Donations", "Form submissions", "Campaign Plans", "Search Terms", "Ad Grants Health", "Clients", "Integrations"]) {
      expect(locked).not.toContain(open);
    }
    expect(navOpen("/dashboard/ads", "essentials")).toBe(true);
    expect(navOpen("/dashboard/meta", "essentials")).toBe(false);
  });
});

describe("helpers", () => {
  it("reads client-relative paths", () => {
    expect(relativePath("/c/acme/dashboard/seo")).toBe("/dashboard/seo");
    expect(relativePath("/c/acme")).toBe("/");
    expect(relativePath("/clients")).toBe("/clients");
  });

  it("reads the plan only for paths some plan locks", () => {
    expect(mayBeLocked("/account/billing")).toBe(false);
    expect(mayBeLocked("/api/me")).toBe(false);
    expect(mayBeLocked("/c/a/dashboard")).toBe(true);
    // Whatever a tier locks, the check reads the plan for it.
    for (const tier of TIERS) {
      for (const path of ["/c/a/content", "/api/content/voice", "/c/a/competitor-ads", "/api/seo/local", "/team"]) {
        if (!tierAllows(path, tier)) expect(mayBeLocked(path), `${tier} ${path}`).toBe(true);
      }
    }
  });

  it("links a locked item to the plans", () => {
    expect(lockedHref("Media Library")).toBe("/locked?f=Media%20Library");
  });
});
