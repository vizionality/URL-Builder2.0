import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("getAccessToken caching", () => {
  beforeEach(() => {
    vi.resetModules(); // fresh module = fresh token cache
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "secret");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("reuses a token until it nears expiry instead of refreshing every call", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return { ok: true, json: async () => ({ access_token: `t${calls}`, expires_in: 3600 }) } as unknown as Response;
    });
    const { getAccessToken } = await import("@/lib/google-oauth");
    expect(await getAccessToken("refresh-a")).toBe("t1");
    expect(await getAccessToken("refresh-a")).toBe("t1");
    expect(calls).toBe(1);
    // A different connection gets its own token.
    expect(await getAccessToken("refresh-b")).toBe("t2");
    expect(calls).toBe(2);
  });

  it("does not cache a failed refresh", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return calls === 1
        ? ({ ok: false, text: async () => "invalid_grant" } as unknown as Response)
        : ({ ok: true, json: async () => ({ access_token: "ok", expires_in: 3600 }) } as unknown as Response);
    });
    const { getAccessToken } = await import("@/lib/google-oauth");
    await expect(getAccessToken("refresh-a")).rejects.toThrow(/Token refresh failed/);
    expect(await getAccessToken("refresh-a")).toBe("ok");
    expect(calls).toBe(2);
  });
});

describe("Google Ads scopes", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "secret");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("parses Google's scope field into a sorted, deduplicated list", async () => {
    const { parseScopes } = await import("@/lib/google-oauth");
    expect(parseScopes("email  openid https://www.googleapis.com/auth/adwords email")).toEqual([
      "email",
      "https://www.googleapis.com/auth/adwords",
      "openid",
    ]);
    expect(parseScopes(undefined)).toEqual([]);
    expect(parseScopes("")).toEqual([]);
  });

  it("asks for Google Ads on its own, everything on reconnect, and the default set otherwise", async () => {
    const { buildAuthUrl, ADS_SCOPE, ANALYTICS_SCOPE } = await import("@/lib/google-oauth");
    const scopesOf = (url: string) => new URL(url).searchParams.get("scope")!.split(" ");

    const def = buildAuthUrl("https://app/cb", "s");
    expect(scopesOf(def)).toContain(ANALYTICS_SCOPE);
    expect(scopesOf(def)).not.toContain(ADS_SCOPE);

    const ads = new URL(buildAuthUrl("https://app/cb", "s", { scopes: "ads", loginHint: "a@b.co" }));
    expect(ads.searchParams.get("scope")!.split(" ").sort()).toEqual([ADS_SCOPE, "email", "openid"].sort());
    expect(ads.searchParams.get("include_granted_scopes")).toBe("true");
    expect(ads.searchParams.get("access_type")).toBe("offline");
    expect(ads.searchParams.get("login_hint")).toBe("a@b.co");

    const all = scopesOf(buildAuthUrl("https://app/cb", "s", { scopes: "all" }));
    expect(all).toContain(ADS_SCOPE);
    expect(all).toContain(ANALYTICS_SCOPE);
    expect(new URL(def).searchParams.has("login_hint")).toBe(false);
  });

  it("asks for marking key events only on its own, never when connecting or reconnecting", async () => {
    const { buildAuthUrl, EDIT_SCOPE } = await import("@/lib/google-oauth");
    const scopesOf = (url: string) => new URL(url).searchParams.get("scope")!.split(" ");
    expect(scopesOf(buildAuthUrl("https://app/cb", "s"))).not.toContain(EDIT_SCOPE);
    expect(scopesOf(buildAuthUrl("https://app/cb", "s", { scopes: "all" }))).not.toContain(EDIT_SCOPE);
    expect(scopesOf(buildAuthUrl("https://app/cb", "s", { scopes: "ads" }))).not.toContain(EDIT_SCOPE);

    const edit = new URL(buildAuthUrl("https://app/cb", "s", { scopes: "edit", loginHint: "a@b.co" }));
    expect(edit.searchParams.get("scope")!.split(" ").sort()).toEqual([EDIT_SCOPE, "email", "openid"].sort());
    // Incremental: the login keeps what it allowed before.
    expect(edit.searchParams.get("include_granted_scopes")).toBe("true");
    expect(edit.searchParams.get("login_hint")).toBe("a@b.co");
  });

  it("returns the scopes Google lists with the access token, cached with it", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return {
        ok: true,
        json: async () => ({ access_token: "t", expires_in: 3600, scope: "openid https://www.googleapis.com/auth/adwords" }),
      } as unknown as Response;
    });
    const { getAccessTokenInfo } = await import("@/lib/google-oauth");
    const first = await getAccessTokenInfo("r");
    expect(first).toEqual({ token: "t", scopes: ["https://www.googleapis.com/auth/adwords", "openid"] });
    expect(await getAccessTokenInfo("r")).toEqual(first);
    expect(calls).toBe(1);
  });

  it("reports unknown scopes as null", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ access_token: "t", expires_in: 3600 }) }) as unknown as Response);
    const { getAccessTokenInfo } = await import("@/lib/google-oauth");
    expect((await getAccessTokenInfo("r")).scopes).toBeNull();
  });

  it("flags a revoked or expired refresh token (invalid_grant) for reconnecting", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: false, text: async () => '{"error":"invalid_grant"}' }) as unknown as Response);
    const { getAccessTokenInfo, TokenRefreshError } = await import("@/lib/google-oauth");
    const err = await getAccessTokenInfo("r").catch((e) => e);
    expect(err).toBeInstanceOf(TokenRefreshError);
    expect(err.invalidGrant).toBe(true);
    expect(new TokenRefreshError("503 backend error").invalidGrant).toBe(false);
  });
});

describe("returning from Allow in Google", () => {
  it("only returns to a dashboard page of the client the consent is for", async () => {
    const { editReturnCookie } = await import("@/lib/google-oauth");
    expect(editReturnCookie("/c/acme/dashboard", "acme")).toBe("edit:/c/acme/dashboard");
    expect(editReturnCookie("/c/acme/dashboard/ai", "acme")).toBe("edit:/c/acme/dashboard/ai");
    expect(editReturnCookie("/c/acme-co-2/dashboard/p/k3j9x2ab", "acme-co-2")).toBe("edit:/c/acme-co-2/dashboard/p/k3j9x2ab");
    // Another client than the request's, or none.
    expect(editReturnCookie("/c/acme/dashboard", "other")).toBeNull();
    expect(editReturnCookie("/c/acme/dashboard", null)).toBeNull();
    // Anything but a dashboard page: other pages, other sites, tricks.
    for (const next of [
      null,
      "",
      "/c/acme/integrations",
      "/c/acme/dashboard/",
      "/c/acme/dashboard?x=1",
      "/c/acme/dashboard#x",
      "/c/acme/dashboard/../../admin",
      "/c/acme/dashboard/a/b/c",
      "/c/ACME/dashboard",
      "//evil.example/c/acme/dashboard",
      "https://evil.example/c/acme/dashboard",
      "/c/acme/dashboard/%2e%2e",
      "/c/acme/dashboard/a b",
    ]) {
      expect(editReturnCookie(next, "acme")).toBeNull();
    }
  });

  it("reads the page back from the cookie, and nothing else", async () => {
    const { readEditReturn } = await import("@/lib/google-oauth");
    expect(readEditReturn("edit:/c/acme/dashboard/p/k3j9x2ab")).toEqual({ path: "/c/acme/dashboard/p/k3j9x2ab", client: "acme" });
    expect(readEditReturn(undefined)).toBeNull();
    expect(readEditReturn("google-ads")).toBeNull();
    expect(readEditReturn("edit:")).toBeNull();
    expect(readEditReturn("edit://evil.example")).toBeNull();
    expect(readEditReturn("edit:/c/acme/settings")).toBeNull();
    expect(readEditReturn("edit:/c/-acme/dashboard")).toBeNull();
  });

  it("tells a missing permission from a missing role on the property", async () => {
    const { isScopeError } = await import("@/lib/google-oauth");
    const scope = JSON.stringify({
      error: {
        code: 403,
        message: "Request had insufficient authentication scopes.",
        status: "PERMISSION_DENIED",
        details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
      },
    });
    const role = JSON.stringify({
      error: { code: 403, message: "User does not have sufficient permissions for this property.", status: "PERMISSION_DENIED" },
    });
    expect(isScopeError(403, scope)).toBe(true);
    expect(isScopeError(403, "Request had insufficient authentication scopes.")).toBe(true);
    expect(isScopeError(403, role)).toBe(false);
    expect(isScopeError(401, scope)).toBe(false);
    expect(isScopeError(500, "")).toBe(false);
  });
});
