import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "@/lib/nav";
import {
  lockedHref,
  relativePath,
  startsAsTrial,
  trialAllows,
  trialDaysLeft,
  trialEndFrom,
  trialExcludedLabel,
  trialNavOpen,
  trialState,
  trialTabOpen,
  TRIAL_DAYS,
  TRIAL_START,
} from "@/lib/trial";

describe("trial dates", () => {
  it("ends 30 days after sign-up, to the minute", () => {
    expect(TRIAL_DAYS).toBe(30);
    expect(trialEndFrom("2027-01-10T15:30:00.000Z")).toBe("2027-02-09T15:30:00.000Z");
    expect(trialEndFrom("2027-12-15T00:00:00.000Z")).toBe("2028-01-14T00:00:00.000Z");
    expect(trialEndFrom("not a date")).toBe(new Date(0).toISOString());
  });

  it("starts a trial only for accounts made since trials began", () => {
    expect(startsAsTrial(TRIAL_START)).toBe(true);
    expect(startsAsTrial("2027-03-01T00:00:00Z")).toBe(true);
    expect(startsAsTrial("2026-11-01T00:00:00Z")).toBe(false);
    expect(startsAsTrial(null)).toBe(false);
    expect(startsAsTrial("not a date")).toBe(false);
  });

  it("knows when it has ended and the days left", () => {
    const end = "2027-02-10T00:00:00.000Z";
    const before = Date.parse("2027-02-08T12:00:00Z");
    expect(trialState(end, before)).toEqual({ endsAt: end, expired: false, daysLeft: 2 });
    expect(trialState(end, Date.parse(end)).expired).toBe(true);
    expect(trialState("", before).expired).toBe(true);
    expect(trialDaysLeft(end, Date.parse("2027-03-01T00:00:00Z"))).toBe(0);
  });
});

describe("during the trial", () => {
  it("opens every page, API route, sidebar item and tab", () => {
    for (const path of ["/c/acme/donations", "/c/acme/ad-grants", "/c/acme/reports", "/c/acme/dashboard/seo", "/api/donations", "/api/goals", "/api/google-ads/grants", "/api/reports/summary", "/api/gsc/report"]) {
      expect(trialAllows(path, false)).toBe(true);
    }
    expect(NAV_ITEMS.filter((i) => !trialNavOpen(i.href, false)).map((i) => i.label)).toEqual(["Competitor Ads"]);
    expect(trialTabOpen("/dashboard/seo", false)).toBe(true);
  });

  it("never opens what spends the shared SearchApi searches", () => {
    for (const expired of [false, true]) {
      for (const path of ["/c/acme/competitor-ads", "/competitor-ads", "/api/competitors", "/api/competitors/search", "/api/seo/competitors", "/api/seo/local/listing", "/api/questions"]) {
        expect(trialAllows(path, expired)).toBe(false);
      }
    }
    expect(trialExcludedLabel("/c/acme/competitor-ads")).toBe("Competitor Ads");
    expect(trialExcludedLabel("/c/acme/donations")).toBeNull();
  });
});

describe("after the trial", () => {
  it("reads client-relative paths", () => {
    expect(relativePath("/c/acme/dashboard/seo")).toBe("/dashboard/seo");
    expect(relativePath("/c/acme")).toBe("/");
    expect(relativePath("/account")).toBe("/account");
  });

  it("keeps the Google Analytics dashboard, not its other tabs", () => {
    expect(trialAllows("/c/acme/dashboard", true)).toBe(true);
    expect(trialAllows("/dashboard", true)).toBe(true);
    expect(trialAllows("/c/acme/dashboard/p/abc", true)).toBe(true);
    for (const tab of ["ai", "bots", "attribution", "ads", "meta", "seo", "social"]) {
      expect(trialAllows(`/c/acme/dashboard/${tab}`, true)).toBe(false);
    }
    for (const route of ["/api/ga4/overview", "/api/dashboard/layout", "/api/ai/explain", "/api/bot-filter"]) {
      expect(trialAllows(route, true)).toBe(true);
    }
  });

  it("keeps Integrations' Google Analytics setup only", () => {
    expect(trialAllows("/c/acme/integrations", true)).toBe(true);
    expect(trialAllows("/c/acme/integrations/google-analytics", true)).toBe(true);
    expect(trialAllows("/c/acme/integrations/google-ads", true)).toBe(false);
    expect(trialAllows("/c/acme/integrations/donations", true)).toBe(false);
  });

  it("keeps the UTM Builder", () => {
    for (const page of ["/c/acme/app", "/c/acme/bulk", "/c/acme/campaigns", "/c/acme/options", "/app"]) {
      expect(trialAllows(page, true)).toBe(true);
    }
    for (const route of ["/api/client-data", "/api/projects/share", "/api/suggest-initiatives"]) {
      expect(trialAllows(route, true)).toBe(true);
    }
  });

  it("keeps the account's own pages", () => {
    for (const page of ["/clients", "/clients/new", "/account", "/locked", "/welcome", "/sign-out", "/invite/abc", "/api/me", "/api/clients", "/api/team/accept"]) {
      expect(trialAllows(page, true)).toBe(true);
    }
  });

  it("keeps Billing and its routes, so an ended trial can subscribe", () => {
    for (const p of ["/account/billing", "/api/billing", "/api/billing/checkout", "/api/billing/portal"]) {
      expect(trialAllows(p, true), p).toBe(true);
    }
  });

  it("locks everything else, pages and API routes", () => {
    for (const page of ["reports", "donations", "form-submissions", "audiences", "search-terms", "ad-grants", "campaign-audit", "content", "campaign-plans", "media", "onboarding"]) {
      expect(trialAllows(`/c/acme/${page}`, true)).toBe(false);
    }
    for (const route of ["/api/reports", "/api/donations", "/api/goals", "/api/google-ads/report", "/api/meta/report", "/api/content/attention", "/api/ga4/signals", "/api/ai/meta", "/api/team", "/api/activity"]) {
      expect(trialAllows(route, true)).toBe(false);
    }
    // A prefix is a whole path part: /api/clients doesn't open /api/clientsx.
    expect(trialAllows("/api/clientsx", true)).toBe(false);
  });

  it("greys out the sidebar items the free plan doesn't include", () => {
    expect(NAV_ITEMS.filter((i) => trialNavOpen(i.href, true)).map((i) => i.label)).toEqual(["Dashboard", "UTM Builder", "Clients", "Integrations"]);
  });

  it("keeps only the Google Analytics tab", () => {
    expect(trialTabOpen("/dashboard", true)).toBe(true);
    expect(trialTabOpen("/dashboard/seo", true)).toBe(false);
  });

  it("names the feature on the locked page", () => {
    expect(lockedHref("Ad Grants Health")).toBe("/locked?f=Ad%20Grants%20Health");
  });
});
