import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/safe-redirect";

describe("safeNextPath", () => {
  it("keeps paths on the app, with their query and hash", () => {
    expect(safeNextPath("/c/acme/dashboard")).toBe("/c/acme/dashboard");
    expect(safeNextPath("/dashboard?tab=seo#top")).toBe("/dashboard?tab=seo#top");
  });

  it("falls back for empty, absolute and protocol-relative values", () => {
    expect(safeNextPath(null)).toBe("/dashboard");
    expect(safeNextPath("")).toBe("/dashboard");
    expect(safeNextPath("https://evil.example/")).toBe("/dashboard");
    expect(safeNextPath("//evil.example")).toBe("/dashboard");
    expect(safeNextPath("dashboard")).toBe("/dashboard");
  });

  it("falls back for values browsers read as another site", () => {
    // Backslashes count as slashes, and tabs and newlines are dropped.
    expect(safeNextPath("/\\evil.example")).toBe("/dashboard");
    expect(safeNextPath("/\t/evil.example")).toBe("/dashboard");
    expect(safeNextPath("/\n/evil.example")).toBe("/dashboard");
  });

  it("falls back for paths that tidy up into //host", () => {
    expect(safeNextPath("/.//evil.example")).toBe("/dashboard");
    expect(safeNextPath("/./\\evil.example")).toBe("/dashboard");
    expect(safeNextPath("/a/..//evil.example")).toBe("/dashboard");
  });

  it("uses the given fallback", () => {
    expect(safeNextPath("//evil.example", "/clients")).toBe("/clients");
  });
});
