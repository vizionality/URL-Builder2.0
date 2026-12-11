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
