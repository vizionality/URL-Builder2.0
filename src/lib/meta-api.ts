import { createHmac } from "node:crypto";

// Meta (Facebook) Graph API over REST, read-only. Every call is a GET, made by
// the server with appsecret_proof; the app secret and tokens never reach the
// browser. The login is Facebook Login for Business: the configuration in
// META_CONFIG_ID asks for ads_read and ads_management (no scope is sent; the
// owner added ads_management on Dec 16, 2026). The app still only reports:
// nothing here creates, edits or deletes ads, and a stored token, which could
// change ads, stays encrypted on the server.

// Meta's current version (Graph and Marketing API v26.0, July 2026). Meta
// supports each version for about two years: bump it here.
export const GRAPH_VERSION = "v26.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const DIALOG = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;
export const ADS_READ = "ads_read";
export const ADS_MANAGEMENT = "ads_management";

// Either permission lets the app read ad results (ads_management includes reading).
export function canReadAds(granted: string[]): boolean {
  return granted.includes(ADS_READ) || granted.includes(ADS_MANAGEMENT);
}

export type MetaConfig = { appId: string; appSecret: string; configId: string; redirectUri: string };

// The server's Meta settings, or the names of the ones missing.
export function metaConfig(origin: string): MetaConfig | { missing: string[] } {
  const appId = process.env.META_APP_ID?.trim() ?? "";
  const appSecret = process.env.META_APP_SECRET?.trim() ?? "";
  const configId = process.env.META_CONFIG_ID?.trim() ?? "";
  const redirectUri = process.env.META_REDIRECT_URI?.trim() || `${origin}/api/meta/oauth/callback`;
  const missing = [
    !/^[0-9]{5,30}$/.test(appId) && "META_APP_ID",
    !appSecret && "META_APP_SECRET",
    !/^[0-9]{5,30}$/.test(configId) && "META_CONFIG_ID",
  ].filter((m): m is string => Boolean(m));
  return missing.length ? { missing } : { appId, appSecret, configId, redirectUri };
}

export function metaAuthUrl(cfg: MetaConfig, state: string): string {
  const u = new URL(DIALOG);
  u.searchParams.set("client_id", cfg.appId);
  u.searchParams.set("redirect_uri", cfg.redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("config_id", cfg.configId);
  u.searchParams.set("response_type", "code");
  return u.toString();
}

// HMAC-SHA256 of the token keyed with the app secret, in hex.
export function appSecretProof(token: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(token).digest("hex");
}

export type MetaErrorKind = "auth" | "permission" | "rate" | "other";

export class MetaApiError extends Error {
  constructor(
    readonly kind: MetaErrorKind,
    readonly code: number | null,
    readonly status: number,
    readonly subcode: number | null = null
  ) {
    // Meta's own message isn't kept: it can quote what was sent.
    super(`Meta returned an error (${code ?? status}).`);
    this.name = "MetaApiError";
  }
}

// 190: the token expired, was revoked or the password changed; 102: the session
// is gone. 10 and 200 to 299: a permission is missing. 4, 17, 32, 613 and
// 80000 to 80014: too many calls.
export function metaErrorKind(code: number | null, status: number): MetaErrorKind {
  if (code === 190 || code === 102 || (code === null && status === 401)) return "auth";
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) return "permission";
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code !== null && code >= 80000 && code <= 80014)) return "rate";
  return "other";
}

async function getJson(url: URL): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const err = body.error as { code?: unknown; error_subcode?: unknown } | undefined;
  if (!res.ok || err) {
    const code = typeof err?.code === "number" ? err.code : null;
    const subcode = typeof err?.error_subcode === "number" ? err.error_subcode : null;
    throw new MetaApiError(metaErrorKind(code, res.status), code, res.status, subcode);
  }
  return body;
}

// A GET to the Graph API with the user's token and appsecret_proof.
export async function metaGet(
  path: string,
  params: Record<string, string>,
  token: string,
  appSecret: string
): Promise<Record<string, unknown>> {
  if (!/^[a-z0-9_/]+$/i.test(path)) throw new Error("Bad Graph API path.");
  const u = new URL(`${GRAPH}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("access_token", token);
  u.searchParams.set("appsecret_proof", appSecretProof(token, appSecret));
  return getJson(u);
}

export type MetaToken = { token: string; expiresAt: Date | null };

function tokenFrom(body: Record<string, unknown>, now: number): MetaToken {
  if (typeof body.access_token !== "string" || !body.access_token) throw new MetaApiError("other", null, 200);
  const secs = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : null;
  return { token: body.access_token, expiresAt: secs ? new Date(now + secs * 1000) : null };
}

// Swaps the code from the redirect for a token, then for a long-lived one
// (about 60 days). A token the configuration already made long-lived is kept.
export async function exchangeMetaCode(cfg: MetaConfig, code: string, now = Date.now()): Promise<MetaToken> {
  const u = new URL(`${GRAPH}/oauth/access_token`);
  u.searchParams.set("client_id", cfg.appId);
  u.searchParams.set("client_secret", cfg.appSecret);
  u.searchParams.set("redirect_uri", cfg.redirectUri);
  u.searchParams.set("code", code);
  const short = tokenFrom(await getJson(u), now);
  const l = new URL(`${GRAPH}/oauth/access_token`);
  l.searchParams.set("grant_type", "fb_exchange_token");
  l.searchParams.set("client_id", cfg.appId);
  l.searchParams.set("client_secret", cfg.appSecret);
  l.searchParams.set("fb_exchange_token", short.token);
  try {
    return tokenFrom(await getJson(l), now);
  } catch {
    return short;
  }
}

export type MetaUser = { id: string; name: string | null };

export async function fetchMetaUser(token: string, appSecret: string): Promise<MetaUser> {
  const me = await metaGet("me", { fields: "id,name" }, token, appSecret);
  const id = typeof me.id === "string" && /^[0-9]{1,30}$/.test(me.id) ? me.id : null;
  if (!id) throw new MetaApiError("other", null, 200);
  return { id, name: typeof me.name === "string" ? me.name.slice(0, 200) : null };
}

// The permissions the person granted (they can untick one on Meta's screen).
export async function grantedPermissions(token: string, appSecret: string): Promise<string[]> {
  const body = await metaGet("me/permissions", {}, token, appSecret);
  const rows = Array.isArray(body.data) ? body.data : [];
  return rows
    .filter((r): r is { permission: string; status: string } => typeof r?.permission === "string" && r?.status === "granted")
    .map((r) => r.permission);
}

export type MetaAdAccount = {
  id: string; // the number, without "act_"
  name: string;
  currency: string | null;
  timeZone: string | null;
  business: string | null;
  // Meta's account_status: 1 active, 2 disabled, 3 unsettled, 7 pending review,
  // 9 in grace period, 100 pending closure, 101 closed, and others.
  active: boolean;
};

export function parseAdAccount(raw: unknown): MetaAdAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.account_id === "string" ? r.account_id : typeof r.id === "string" ? r.id.replace(/^act_/, "") : "";
  if (!/^[0-9]{1,30}$/.test(id)) return null;
  const business = r.business && typeof r.business === "object" ? (r.business as Record<string, unknown>).name : null;
  return {
    id,
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 200) : `Ad account ${id}`,
    currency: typeof r.currency === "string" && /^[A-Z]{3}$/.test(r.currency) ? r.currency : null,
    timeZone: typeof r.timezone_name === "string" ? r.timezone_name.slice(0, 64) : null,
    business: typeof business === "string" ? business.slice(0, 200) : null,
    active: r.account_status === 1 || r.account_status === 9,
  };
}

const MAX_PAGES = 10;

// Every ad account the login can read, directly or through a business
// portfolio, up to 1,000.
export async function listMetaAdAccounts(
  token: string,
  appSecret: string
): Promise<{ accounts: MetaAdAccount[]; truncated: boolean }> {
  const accounts: MetaAdAccount[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const params: Record<string, string> = {
      // Not the account's business: reading it needs business_management,
      // which the app doesn't ask for.
      fields: "account_id,name,currency,timezone_name,account_status",
      limit: "100",
    };
    if (after) params.after = after;
    const body = await metaGet("me/adaccounts", params, token, appSecret);
    for (const raw of Array.isArray(body.data) ? body.data : []) {
      const a = parseAdAccount(raw);
      if (a && !accounts.some((x) => x.id === a.id)) accounts.push(a);
    }
    const paging = body.paging as { cursors?: { after?: unknown }; next?: unknown } | undefined;
    after = paging?.next && typeof paging.cursors?.after === "string" ? paging.cursors.after : null;
    if (!after) return { accounts, truncated: false };
  }
  return { accounts, truncated: true };
}
