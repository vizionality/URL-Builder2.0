import { describe, expect, it } from "vitest";
import { fullLoadTarget, tagsAllowed } from "@/lib/tags";

describe("tagsAllowed", () => {
  it("allows the public pages and the pages under them", () => {
    for (const path of [
      "/",
      "/blog",
      "/blog/utm-naming-convention",
      "/lp/utm-spreadsheet",
      "/privacy",
      "/terms",
      "/welcome",
    ]) {
      expect(tagsAllowed(path), path).toBe(true);
    }
  });

  it("never allows the app, its secret links or the pages where a password is typed", () => {
    for (const path of [
      "/dashboard",
      "/app",
      "/c/acme/dashboard/ads",
      "/c/acme/measurement/signals",
      "/clients",
      "/account",
      "/team",
      "/activity",
      "/portal/abc123",
      "/review/abc123",
      "/invite/abc123",
      "/shared/abc123",
      "/unsubscribe",
      "/sign-in",
      "/sign-up",
      "/forgot-password",
      "/reset-password",
      "/auth/callback",
      "/auth/continue",
      "/api/collect",
      "/t.js",
    ]) {
      expect(tagsAllowed(path), path).toBe(false);
    }
  });

  it("matches whole path segments only", () => {
    expect(tagsAllowed("/blogs")).toBe(false);
    expect(tagsAllowed("/lpx")).toBe(false);
    expect(tagsAllowed("/privacy-old")).toBe(false);
    expect(tagsAllowed("/welcome-back")).toBe(false);
  });

  it("is off without a path", () => {
    expect(tagsAllowed("")).toBe(false);
    expect(tagsAllowed(null)).toBe(false);
    expect(tagsAllowed(undefined)).toBe(false);
  });
});

describe("fullLoadTarget", () => {
  const here = "https://utmbuilder.example/blog/post?ref=x#intro";

  it("turns a link to another page of the site into a full page load", () => {
    expect(fullLoadTarget("/sign-in", here)).toBe("https://utmbuilder.example/sign-in");
    expect(fullLoadTarget("/c/acme/dashboard?tab=seo", here)).toBe(
      "https://utmbuilder.example/c/acme/dashboard?tab=seo"
    );
    expect(fullLoadTarget("other-post", here)).toBe("https://utmbuilder.example/blog/other-post");
    expect(fullLoadTarget("https://utmbuilder.example/", here)).toBe("https://utmbuilder.example/");
  });

  it("counts the same page with another query as another page", () => {
    expect(fullLoadTarget("/blog/post?ref=y", here)).toBe("https://utmbuilder.example/blog/post?ref=y");
    expect(fullLoadTarget("/blog/post", here)).toBe("https://utmbuilder.example/blog/post");
  });

  it("leaves jumps within the same page to the browser", () => {
    expect(fullLoadTarget("#faq", here)).toBeNull();
    expect(fullLoadTarget("/blog/post?ref=x#faq", here)).toBeNull();
    expect(fullLoadTarget("/blog/post?ref=x", here)).toBeNull();
  });

  it("leaves other sites and schemes to the browser", () => {
    expect(fullLoadTarget("https://example.com/", here)).toBeNull();
    expect(fullLoadTarget("//example.com/x", here)).toBeNull();
    expect(fullLoadTarget("http://utmbuilder.example/sign-in", here)).toBeNull();
    expect(fullLoadTarget("mailto:hello@example.com", here)).toBeNull();
    expect(fullLoadTarget("javascript:void(0)", here)).toBeNull();
    expect(fullLoadTarget("tel:+15550100", here)).toBeNull();
  });

  it("ignores missing and unreadable links", () => {
    expect(fullLoadTarget(null, here)).toBeNull();
    expect(fullLoadTarget("", here)).toBeNull();
    expect(fullLoadTarget("/x", "not a url")).toBeNull();
  });
});
