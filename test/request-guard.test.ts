import { describe, expect, it } from "vitest";
import { isCrossSiteWrite, isJsonRequest, isPortalRead } from "@/lib/request-guard";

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

  it("keeps the daily email's one-click unsubscribe open to mail apps, nothing else under it", () => {
    expect(isCrossSiteWrite("POST", "/api/notifications/unsubscribe", "cross-site")).toBe(false);
    expect(isCrossSiteWrite("PUT", "/api/notifications/settings", "cross-site")).toBe(true);
    expect(isCrossSiteWrite("POST", "/api/notifications/test", "same-site")).toBe(true);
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

describe("isJsonRequest", () => {
  const req = (type?: string) => new Request("https://app.example/api/x", { method: "POST", headers: type ? { "content-type": type } : {} });

  it("takes the app's own JSON requests", () => {
    expect(isJsonRequest(req("application/json"))).toBe(true);
    expect(isJsonRequest(req("application/json; charset=utf-8"))).toBe(true);
    expect(isJsonRequest(req("Application/JSON"))).toBe(true);
  });

  it("refuses what a form or plain request from another site can send", () => {
    expect(isJsonRequest(req("application/x-www-form-urlencoded"))).toBe(false);
    expect(isJsonRequest(req("multipart/form-data; boundary=x"))).toBe(false);
    expect(isJsonRequest(req("text/plain"))).toBe(false);
    expect(isJsonRequest(req("application/jsonp"))).toBe(false);
    expect(isJsonRequest(req())).toBe(false);
  });
});
