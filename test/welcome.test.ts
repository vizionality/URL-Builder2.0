import { describe, expect, it } from "vitest";
import { isPageLoad, needsWelcome, WELCOME_WINDOW_DAYS, type WelcomeCheck } from "@/lib/welcome";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function check(over: Partial<WelcomeCheck> = {}): WelcomeCheck {
  return {
    method: "GET",
    pathname: "/dashboard",
    publicPath: false,
    fetchDest: "document",
    accept: "text/html,application/xhtml+xml",
    rsc: false,
    signupTracked: false,
    createdAt: new Date(NOW - 60_000).toISOString(),
    welcomeDone: false,
    now: NOW,
    ...over,
  };
}

describe("needsWelcome", () => {
  it("sends a new account's first page load in the app to the welcome page", () => {
    expect(needsWelcome(check())).toBe(true);
    expect(needsWelcome(check({ pathname: "/c/acme/dashboard/ads" }))).toBe(true);
    // An invite opened right after signing up: the welcome page first, then the invite.
    expect(needsWelcome(check({ pathname: "/invite/abc123" }))).toBe(true);
  });

  it("never sends an account that was welcomed, or a browser that skipped it", () => {
    expect(needsWelcome(check({ signupTracked: true }))).toBe(false);
    expect(needsWelcome(check({ welcomeDone: true }))).toBe(false);
  });

  it("leaves accounts made before the welcome page existed alone", () => {
    expect(needsWelcome(check({ createdAt: new Date(NOW - WELCOME_WINDOW_DAYS * DAY).toISOString() }))).toBe(true);
    expect(needsWelcome(check({ createdAt: new Date(NOW - WELCOME_WINDOW_DAYS * DAY - 1).toISOString() }))).toBe(false);
    expect(needsWelcome(check({ createdAt: undefined }))).toBe(false);
    expect(needsWelcome(check({ createdAt: "not a date" }))).toBe(false);
  });

  it("never sends public pages, routes or the welcome page itself", () => {
    expect(needsWelcome(check({ pathname: "/", publicPath: true }))).toBe(false);
    expect(needsWelcome(check({ pathname: "/portal/abc", publicPath: true }))).toBe(false);
    for (const pathname of ["/welcome", "/auth/continue", "/auth/callback", "/sign-out", "/api/clients"]) {
      expect(needsWelcome(check({ pathname })), pathname).toBe(false);
    }
  });

  it("only sends page loads, never page changes inside the app or data requests", () => {
    expect(needsWelcome(check({ rsc: true }))).toBe(false);
    expect(needsWelcome(check({ fetchDest: "empty" }))).toBe(false);
    expect(needsWelcome(check({ fetchDest: "iframe" }))).toBe(false);
    expect(needsWelcome(check({ method: "POST" }))).toBe(false);
    expect(needsWelcome(check({ method: "HEAD" }))).toBe(false);
  });
});

describe("isPageLoad", () => {
  it("reads Sec-Fetch-Dest when the browser sends it", () => {
    expect(isPageLoad("GET", "document", null, false)).toBe(true);
    expect(isPageLoad("get", "document", null, false)).toBe(true);
    expect(isPageLoad("GET", "empty", "text/html", false)).toBe(false);
  });

  it("falls back to asking for HTML without it", () => {
    expect(isPageLoad("GET", null, "text/html,application/xhtml+xml;q=0.9", false)).toBe(true);
    expect(isPageLoad("GET", null, "*/*", false)).toBe(false);
    expect(isPageLoad("GET", null, null, false)).toBe(false);
    expect(isPageLoad("GET", null, "text/html", true)).toBe(false);
  });
});
