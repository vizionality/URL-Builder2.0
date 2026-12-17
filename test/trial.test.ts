import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "@/lib/nav";
import {
  lockedHref,
  relativePath,
  startsAsTrial,
  trialAllows,
  trialDaysLeft,
  trialEndFrom,
  trialNavOpen,
  trialState,
  trialTabOpen,
  TRIAL_START,
} from "@/lib/trial";

describe("trial dates", () => {
  it("ends one calendar month after sign-up", () => {
    expect(trialEndFrom("2027-01-10T15:30:00.000Z")).toBe("2027-02-10T15:30:00.000Z");
    expect(trialEndFrom("2027-12-05T00:00:00.000Z")).toBe("2028-01-05T00:00:00.000Z");
  });

  it("clamps to the next month's last day", () => {
    expect(trialEndFrom("2027-01-31T09:00:00.000Z")).toBe("2027-02-28T09:00:00.000Z");
    expect(trialEndFrom("2028-01-31T09:00:00.000Z")).toBe("2028-02-29T09:00:00.000Z");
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
    expect(trialState(end, before).expired).toBe(false);
    expect(trialState(end, Date.parse(end)).expired).toBe(true);
    expect(trialState("", before).expired).toBe(true);
    expect(trialDaysLeft(end, before)).toBe(2);
    expect(trialDaysLeft(end, Date.parse("2027-03-01T00:00:00Z"))).toBe(0);
  });
});

describe("what a trial opens", () => {
  it("reads client-relative paths", () => {
    expect(relativePath("/c/acme/dashboard/seo")).toBe("/dashboard/seo");
    expect(relativePath("/c/acme")).toBe("/");
    expect(relativePath("/account")).toBe("/account");
  });

  it("opens the Google Analytics dashboard, not its other tabs", () => {
    expect(trialAllows("/c/acme/dashboard", false)).toBe(true);
    expect(trialAllows("/dashboard", false)).toBe(true);
    expect(trialAllows("/c/acme/dashboard/p/abc", false)).toBe(true);
    for (const tab of ["ai", "bots", "attribution", "ads", "meta", "seo", "social"]) {
      expect(trialAllows(`/c/acme/dashboard/${tab}`, false)).toBe(false);
    }
  });

  it("opens Integrations' Google Analytics setup only", () => {
    expect(trialAllows("/c/acme/integrations", false)).toBe(true);
    expect(trialAllows("/c/acme/integrations/google-analytics", false)).toBe(true);
    expect(trialAllows("/c/acme/integrations/google-ads", false)).toBe(false);
    expect(trialAllows("/c/acme/integrations/donations", false)).toBe(false);
  });

  it("keeps the UTM Builder open, during and after the trial", () => {
    for (const expired of [false, true]) {
      for (const page of ["/c/acme/app", "/c/acme/bulk", "/c/acme/campaigns", "/c/acme/options", "/app"]) {
        expect(trialAllows(page, expired)).toBe(true);
      }
      expect(trialAllows("/api/client-data", expired)).toBe(true);
      expect(trialAllows("/api/projects/share", expired)).toBe(true);
      expect(trialAllows("/api/suggest-initiatives", expired)).toBe(true);
    }
  });

  it("locks the GA4 dashboard once the trial ends", () => {
    expect(trialAllows("/c/acme/dashboard", true)).toBe(false);
    expect(trialAllows("/c/acme/integrations", true)).toBe(false);
    expect(trialAllows("/api/ga4/overview", true)).toBe(false);
    expect(trialAllows("/api/dashboard/layout", true)).toBe(false);
  });

  it("always opens the account's own pages", () => {
    for (const page of ["/clients", "/clients/new", "/account", "/locked", "/welcome", "/sign-out", "/invite/abc", "/api/me", "/api/clients", "/api/team/accept"]) {
      expect(trialAllows(page, true)).toBe(true);
    }
  });

  it("locks everything else, pages and API routes", () => {
    for (const page of ["reports", "donations", "form-submissions", "audiences", "search-terms", "ad-grants", "campaign-audit", "content", "campaign-plans", "media", "onboarding"]) {
      expect(trialAllows(`/c/acme/${page}`, false)).toBe(false);
    }
    for (const route of ["/api/reports", "/api/donations", "/api/goals", "/api/google-ads/report", "/api/meta/report", "/api/content/attention", "/api/ga4/signals", "/api/ai/meta", "/api/team", "/api/activity"]) {
      expect(trialAllows(route, false)).toBe(false);
    }
    // A prefix is a whole path part: /api/clients doesn't open /api/clientsx.
    expect(trialAllows("/api/clientsx", false)).toBe(false);
  });

  it("greys out the sidebar items it doesn't include", () => {
    const open = (expired: boolean) => NAV_ITEMS.filter((i) => trialNavOpen(i.href, expired)).map((i) => i.label);
    expect(open(false)).toEqual(["Dashboard", "UTM Builder", "Clients", "Integrations"]);
    expect(open(true)).toEqual(["UTM Builder", "Clients"]);
  });

  it("opens only the Google Analytics tab", () => {
    expect(trialTabOpen("/dashboard", false)).toBe(true);
    expect(trialTabOpen("/dashboard/seo", false)).toBe(false);
    expect(trialTabOpen("/dashboard", true)).toBe(false);
  });

  it("names the feature on the locked page", () => {
    expect(lockedHref("Ad Grants Health")).toBe("/locked?f=Ad%20Grants%20Health");
  });
});
