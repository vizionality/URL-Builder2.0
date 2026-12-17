import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/auth/callback/route";

// Where /auth/callback sends someone: on to their page, or back to the page that can help when the link failed.
let failure: { message: string } | null = null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession: async () => ({ error: failure }) } }),
}));

const go = async (query: string) =>
  (await GET(new NextRequest(`https://app.example.com/auth/callback?${query}`))).headers.get("location")!.replace("https://app.example.com", "");

describe("the sign-in callback", () => {
  beforeEach(() => {
    failure = null;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("opens the new password page from a reset link", async () => {
    expect(await go("code=abc&next=%2Freset-password")).toBe("/reset-password");
  });

  it("asks for a new reset link when one fails", async () => {
    failure = { message: "expired" };
    expect(await go("code=abc&next=%2Freset-password")).toBe("/forgot-password?link=failed");
    expect(await go("error=access_denied&next=%2Freset-password")).toBe("/forgot-password?link=failed");
  });

  it("sends other failures to sign-in", async () => {
    expect(await go("error=access_denied&next=%2Fdashboard")).toMatch(/^\/sign-in\?error=/);
  });
});
