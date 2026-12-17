import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The app's home address in the proxy (lib/supabase/middleware.ts, lib/home-redirect.ts).
let user: { id: string; created_at: string; user_metadata: object } | null = null;
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getUser: async () => ({ data: { user } }) } }) }));

async function visit(path: string) {
  const { updateSession } = await import("@/lib/supabase/middleware");
  return updateSession(new NextRequest(`https://app.example.com${path}`));
}

describe("the home address", () => {
  beforeEach(() => {
    user = null;
  });

  it("sends a signed-out visitor to VizionIQ's page, temporarily", async () => {
    const res = await visit("/");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://vizionality.com/vizioniq");
  });

  it("takes campaign details along and leaves everything else behind", async () => {
    const res = await visit("/?utm_source=google&gclid=abc&code=secret&error=x");
    expect(res.headers.get("location")).toBe("https://vizionality.com/vizioniq?utm_source=google&gclid=abc");
  });

  it("still sends a signed-in person to the Dashboard", async () => {
    user = { id: "u1", created_at: "2026-01-01T00:00:00Z", user_metadata: {} };
    const res = await visit("/?utm_source=google");
    expect(res.headers.get("location")).toBe("https://app.example.com/dashboard");
  });

  it("leaves the other public pages where they are", async () => {
    for (const path of ["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/blog", "/lp/utm-for-teams", "/privacy", "/terms"]) {
      expect((await visit(path)).headers.get("location"), path).toBeNull();
    }
  });
});
