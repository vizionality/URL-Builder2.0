import { createHmac, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptToken, encryptToken, hasTokenKey } from "@/lib/meta-crypto";
import {
  GRAPH_VERSION,
  MetaApiError,
  appSecretProof,
  canReadAds,
  exchangeMetaCode,
  listMetaAdAccounts,
  metaAuthUrl,
  metaConfig,
  metaErrorKind,
  parseAdAccount,
  type MetaConfig,
} from "@/lib/meta-api";
import { daysLeft, isAdAccountId, metaResultMessage, metaSetupPath } from "@/lib/meta-core";
import { describeActivity } from "@/lib/activity";
import { readFileSync } from "node:fs";

const KEY = randomBytes(32).toString("base64");
const CFG: MetaConfig = { appId: "1234567", appSecret: "shh", configId: "7654321", redirectUri: "https://app.test/api/meta/oauth/callback" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("token encryption", () => {
  it("round trips and never stores the token in plain text", () => {
    const stored = encryptToken("EAAB-secret-token", KEY);
    expect(stored).not.toContain("EAAB");
    expect(stored.startsWith("v1.")).toBe(true);
    expect(decryptToken(stored, KEY)).toBe("EAAB-secret-token");
    expect(encryptToken("same", KEY)).not.toBe(encryptToken("same", KEY));
  });

  it("refuses a changed text or another key", () => {
    const stored = encryptToken("token", KEY);
    const parts = stored.split(".");
    parts[3] = Buffer.from("other").toString("base64url");
    expect(decryptToken(parts.join("."), KEY)).toBeNull();
    expect(decryptToken(stored, randomBytes(32).toString("base64"))).toBeNull();
    expect(decryptToken("plain-token", KEY)).toBeNull();
  });

  it("needs a 32-byte key", () => {
    expect(hasTokenKey(KEY)).toBe(true);
    expect(hasTokenKey(randomBytes(16).toString("base64"))).toBe(false);
    expect(hasTokenKey("")).toBe(false);
    expect(() => encryptToken("x", "short")).toThrow(/META_TOKEN_KEY/);
  });
});

describe("Meta login", () => {
  it("sends config_id and never a scope", () => {
    const u = new URL(metaAuthUrl(CFG, "state-1"));
    expect(u.origin + u.pathname).toBe(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
    expect(u.searchParams.get("config_id")).toBe("7654321");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("state")).toBe("state-1");
    expect(u.searchParams.get("redirect_uri")).toBe(CFG.redirectUri);
    expect(u.searchParams.has("scope")).toBe(false);
    expect(u.toString()).not.toContain("shh");
  });

  it("reads its settings from the environment", () => {
    vi.stubEnv("META_APP_ID", "");
    vi.stubEnv("META_APP_SECRET", "");
    vi.stubEnv("META_CONFIG_ID", "");
    expect(metaConfig("https://x.test")).toEqual({ missing: ["META_APP_ID", "META_APP_SECRET", "META_CONFIG_ID"] });
    vi.stubEnv("META_APP_ID", "1187860677136437");
    vi.stubEnv("META_APP_SECRET", "s");
    vi.stubEnv("META_CONFIG_ID", "99999");
    vi.stubEnv("META_REDIRECT_URI", "");
    expect(metaConfig("https://x.test")).toMatchObject({ redirectUri: "https://x.test/api/meta/oauth/callback" });
    vi.stubEnv("META_REDIRECT_URI", "https://app.vizionality.com/api/meta/oauth/callback");
    expect(metaConfig("https://x.test")).toMatchObject({ redirectUri: "https://app.vizionality.com/api/meta/oauth/callback" });
  });

  it("computes appsecret_proof as HMAC-SHA256 hex", () => {
    expect(appSecretProof("tok", "sec")).toBe(createHmac("sha256", "sec").update("tok").digest("hex"));
    expect(appSecretProof("tok", "sec")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("exchanges the code for a long-lived token with GET requests", async () => {
    const calls: { url: URL; method: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        calls.push({ url: new URL(url), method: init.method ?? "GET" });
        const long = new URL(url).searchParams.get("grant_type") === "fb_exchange_token";
        return new Response(JSON.stringify({ access_token: long ? "LONG" : "SHORT", expires_in: long ? 5_184_000 : 3600 }));
      })
    );
    const t = await exchangeMetaCode(CFG, "the-code", 0);
    expect(t.token).toBe("LONG");
    expect(t.expiresAt?.toISOString()).toBe(new Date(5_184_000_000).toISOString());
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
    expect(calls[0].url.searchParams.get("code")).toBe("the-code");
    expect(calls[1].url.searchParams.get("fb_exchange_token")).toBe("SHORT");
  });

  it("keeps the first token when it can't be made long-lived", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) =>
        new URL(url).searchParams.get("grant_type")
          ? new Response(JSON.stringify({ error: { code: 1 } }), { status: 400 })
          : new Response(JSON.stringify({ access_token: "ONLY" }))
      )
    );
    expect(await exchangeMetaCode(CFG, "c", 0)).toEqual({ token: "ONLY", expiresAt: null });
  });
});

describe("Graph API reads", () => {
  it("pages through ad accounts with appsecret_proof on every call", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        expect(init.method).toBe("GET");
        const u = new URL(url);
        urls.push(u);
        const page2 = u.searchParams.get("after") === "CUR";
        return new Response(
          JSON.stringify({
            data: page2
              ? [{ account_id: "222", name: "Two", currency: "EUR", account_status: 2 }]
              : [{ account_id: "111", name: "One", currency: "USD", timezone_name: "America/New_York", account_status: 1, business: { name: "Biz" } }],
            paging: page2 ? { cursors: { after: "END" } } : { cursors: { after: "CUR" }, next: "https://graph.facebook.com/next" },
          })
        );
      })
    );
    const { accounts, truncated } = await listMetaAdAccounts("TOKEN", "SECRET");
    expect(truncated).toBe(false);
    expect(accounts.map((a) => [a.id, a.name, a.active, a.business])).toEqual([
      ["111", "One", true, "Biz"],
      ["222", "Two", false, null],
    ]);
    expect(urls).toHaveLength(2);
    expect(urls[0].searchParams.get("fields")).not.toContain("business");
    for (const u of urls) {
      expect(u.pathname).toBe(`/${GRAPH_VERSION}/me/adaccounts`);
      expect(u.searchParams.get("appsecret_proof")).toBe(appSecretProof("TOKEN", "SECRET"));
    }
  });

  it("sorts Meta errors, keeping its message out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 190, message: "token EAAB expired" } }), { status: 400 }))
    );
    const err = await listMetaAdAccounts("T", "S").catch((e) => e);
    expect(err).toBeInstanceOf(MetaApiError);
    expect(err.kind).toBe("auth");
    expect(err.message).not.toContain("EAAB");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 100, error_subcode: 33 } }), { status: 400 }))
    );
    const other = await listMetaAdAccounts("T", "S").catch((e) => e);
    expect([other.kind, other.code, other.subcode]).toEqual(["other", 100, 33]);
    expect(metaErrorKind(200, 400)).toBe("permission");
    expect(metaErrorKind(17, 400)).toBe("rate");
    expect(metaErrorKind(80004, 400)).toBe("rate");
    expect(metaErrorKind(1, 500)).toBe("other");
  });

  it("parses ad accounts defensively", () => {
    expect(parseAdAccount({ id: "act_42", currency: "usd" })).toMatchObject({ id: "42", name: "Ad account 42", currency: null });
    expect(parseAdAccount({ account_id: "act_x" })).toBeNull();
    expect(parseAdAccount(null)).toBeNull();
  });
});

describe("Meta helpers", () => {
  it("builds the setup page path from a safe slug only", () => {
    expect(metaSetupPath("acme-co")).toBe("/c/acme-co/integrations/meta-ads");
    expect(metaSetupPath("../evil")).toBe("/integrations/meta-ads");
    expect(metaSetupPath(null)).toBe("/integrations/meta-ads");
  });

  it("checks IDs, days left and messages", () => {
    expect(isAdAccountId("123")).toBe(true);
    expect(isAdAccountId("act_123")).toBe(false);
    expect(daysLeft("1970-01-11T00:00:00Z", 0)).toBe(10);
    expect(daysLeft(null)).toBeNull();
    expect(metaResultMessage("connected")?.ok).toBe(true);
    expect(metaResultMessage("bogus")).toBeNull();
  });

  it("describes Meta actions in the Activity log", () => {
    expect(describeActivity("sources.meta_connected", { login: "Pat", again: false }, null)).toBe(
      "Connected the Meta login Pat (read-only ad results)"
    );
    expect(describeActivity("sources.meta_accounts", { added: [{ id: "111", name: "One" }], removed: [] }, null)).toBe(
      "Linked the Meta ad account One (111)"
    );
    expect(describeActivity("sources.meta_disconnected", { login: null }, null)).toBe(
      "Disconnected the Meta login; Meta ad results stop updating"
    );
  });
});

describe("reporting only", () => {
  it("accepts either ads permission for reading", () => {
    expect(canReadAds(["ads_read"])).toBe(true);
    expect(canReadAds(["ads_management", "public_profile"])).toBe(true);
    expect(canReadAds(["public_profile", "business_management"])).toBe(false);
  });

  it("only ever sends GET requests to Meta", () => {
    const src = readFileSync("src/lib/meta-api.ts", "utf8");
    expect(src).not.toMatch(/method:\s*"(POST|PUT|PATCH|DELETE)"/);
    expect(src.match(/fetch\(/g)).toHaveLength(1);
    expect(src).toMatch(/fetch\(url, \{ method: "GET"/);
  });
});
