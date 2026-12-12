import { describe, expect, it } from "vitest";
import { isCrossSiteWrite, isPortalRead } from "@/lib/request-guard";

describe("isCrossSiteWrite", () => {
  it("refuses writes to the API from other sites", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
      expect(isCrossSiteWrite(method, "/api/team", "cross-site")).toBe(true);
    }
    // Another subdomain of the same domain is another app too.
    expect(isCrossSiteWrite("POST", "/api/clients", "same-site")).toBe(true);
  });

  it("lets the app's own pages and non-browser callers write", () => {
    expect(isCrossSiteWrite("POST", "/api/team", "same-origin")).toBe(false);
    expect(isCrossSiteWrite("POST", "/api/team", "none")).toBe(false);
    expect(isCrossSiteWrite("POST", "/api/team", null)).toBe(false);
  });

  it("never blocks reads or pages", () => {
    expect(isCrossSiteWrite("GET", "/api/ga4/overview", "cross-site")).toBe(false);
    expect(isCrossSiteWrite("OPTIONS", "/api/collect", "cross-site")).toBe(false);
    expect(isCrossSiteWrite("POST", "/sign-in", "cross-site")).toBe(false);
  });

  it("keeps the tracking collector open to client sites", () => {
    expect(isCrossSiteWrite("POST", "/api/collect", "cross-site")).toBe(false);
    expect(isCrossSiteWrite("POST", "/api/collector", "cross-site")).toBe(true);
  });
});

describe("isPortalRead", () => {
  it("lets portal links read without a sign-in, never write", () => {
    expect(isPortalRead("GET", "/api/ga4/overview", true)).toBe(true);
    expect(isPortalRead("HEAD", "/api/ga4/overview", true)).toBe(true);
    expect(isPortalRead("POST", "/api/ga4/overview", true)).toBe(false);
    expect(isPortalRead("DELETE", "/api/clients/shares", true)).toBe(false);
    expect(isPortalRead("GET", "/api/ga4/overview", false)).toBe(false);
    expect(isPortalRead("GET", "/c/acme/dashboard", true)).toBe(false);
  });
});
