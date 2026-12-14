// Google OAuth helpers for per-user Google Analytics, Search Console and Google Ads access.
// Uses the OAuth 2.0 web-server flow with plain fetch (no SDK).
import { isSlug } from "@/lib/client-slug";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const ANALYTICS_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const SCOPES = [
  ANALYTICS_SCOPE,
  // Search Console (SEO Dashboard). Accounts connected before this was added
  // reconnect once to grant it.
  "https://www.googleapis.com/auth/webmasters.readonly",
  "openid",
  "email",
];

// Google Ads (read-only reporting). Asked for on its own, only when someone
// connects Google Ads: include_granted_scopes keeps the login's earlier scopes.
export const ADS_SCOPE = "https://www.googleapis.com/auth/adwords";
const ADS_SCOPES = [ADS_SCOPE, "openid", "email"];

// Used only by "Mark as key event" (/api/ga4/key-events POST), which an
// analyst clicks for one event. Nothing else changes GA4 settings, and the
// privacy policy says so: keep it that way or update /privacy. Asked for on its
// own, the first time an admin allows it from that button (like Google Ads), so
// logins that never mark a key event never grant it.
export const EDIT_SCOPE = "https://www.googleapis.com/auth/analytics.edit";
const EDIT_SCOPES = [EDIT_SCOPE, "openid", "email"];

// Google's space-separated `scope` field as a sorted list (empty when absent).
export function parseScopes(scope: unknown): string[] {
  if (typeof scope !== "string") return [];
  return [...new Set(scope.split(/\s+/).filter(Boolean))].sort();
}

export function oauthRedirectUri(origin: string): string {
  return (
    process.env.GOOGLE_OAUTH_REDIRECT_URI ??
    `${origin}/api/ga4/oauth/callback`
  );
}

function clientId(): string {
  const v = process.env.GOOGLE_OAUTH_CLIENT_ID;
  if (!v) throw new Error("GOOGLE_OAUTH_CLIENT_ID is not set.");
  return v;
}

function clientSecret(): string {
  const v = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!v) throw new Error("GOOGLE_OAUTH_CLIENT_SECRET is not set.");
  return v;
}

// "ads" adds Google Ads to a login and "edit" marking key events (both
// incremental); "all" reconnects a login whose access was revoked with
// everything it reads, Google Ads included (marking key events is asked for
// again when someone next needs it).
export type ScopeSet = "default" | "ads" | "edit" | "all";
const SCOPE_SETS: Record<ScopeSet, string[]> = {
  default: SCOPES,
  ads: ADS_SCOPES,
  edit: EDIT_SCOPES,
  all: [...SCOPES, ADS_SCOPE],
};

export function buildAuthUrl(
  redirectUri: string,
  state: string,
  { scopes = "default", loginHint }: { scopes?: ScopeSet; loginHint?: string } = {}
): string {
  const requested = SCOPE_SETS[scopes];
  const params = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: requested.join(" "),
    access_type: "offline",
    prompt: "consent", // force a refresh_token every time
    include_granted_scopes: "true",
    state,
  });
  // Preselects the Google login being reconnected in Google's account chooser.
  if (loginHint) params.set("login_hint", loginHint);
  return `${AUTH_URL}?${params.toString()}`;
}

// "Allow in Google" on a dashboard card comes back to that page. The
// ga4_oauth_return cookie holds "edit:<path>", and only a dashboard page of the
// client the consent is for: /c/<slug>/dashboard, /dashboard/ai, /dashboard/p/<id>.
const EDIT_RETURN = /^\/c\/([^/]+)\/dashboard(?:\/[a-z0-9-]{1,40}){0,2}$/;

// The cookie value for returning to `next`, or null when `next` isn't a
// dashboard page of `client`.
export function editReturnCookie(next: string | null, client: string | null): string | null {
  const m = next?.match(EDIT_RETURN);
  return m && isSlug(m[1]) && m[1] === client ? `edit:${next}` : null;
}

// The page and client a consent for marking key events returns to (null for
// any other cookie value).
export function readEditReturn(cookie: string | undefined): { path: string; client: string } | null {
  if (!cookie?.startsWith("edit:")) return null;
  const path = cookie.slice("edit:".length);
  const m = path.match(EDIT_RETURN);
  return m && isSlug(m[1]) ? { path, client: m[1] } : null;
}

// Google's answer when the access token lacks a scope the API needs, as
// opposed to the login lacking a role on the property ("sufficient permissions").
export function isScopeError(status: number, body: string): boolean {
  return status === 403 && /ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(body);
}

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  id_token?: string;
  // Every scope the login has granted this app (space-separated).
  scope?: string;
};

// A refresh token Google no longer accepts (invalid_grant: revoked, expired or
// the password changed) needs the login reconnected; anything else may pass.
export class TokenRefreshError extends Error {
  readonly invalidGrant: boolean;
  constructor(detail: string) {
    super(`Token refresh failed: ${detail}`);
    this.invalidGrant = /invalid_grant/.test(detail);
  }
}

export async function exchangeCode(
  code: string,
  redirectUri: string
): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId(),
      client_secret: clientSecret(),
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${await res.text()}`);
  return res.json();
}

// Access tokens live about an hour, so reuse one until shortly before it
// expires instead of calling Google's token endpoint on every request. Kept in
// server memory only (per warm instance), keyed by the refresh token.
const tokenCache = new Map<string, { token: string; scopes: string[] | null; expiresAt: number }>();
const EXPIRY_MARGIN_MS = 2 * 60 * 1000;

export async function getAccessToken(refreshToken: string): Promise<string> {
  return (await getAccessTokenInfo(refreshToken)).token;
}

// The access token plus the scopes Google says the login has granted (null
// when Google doesn't say), so callers can skip APIs the login can't use.
export async function getAccessTokenInfo(refreshToken: string): Promise<{ token: string; scopes: string[] | null }> {
  const cached = tokenCache.get(refreshToken);
  if (cached && cached.expiresAt > Date.now()) return { token: cached.token, scopes: cached.scopes };

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId(),
      client_secret: clientSecret(),
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    tokenCache.delete(refreshToken);
    throw new TokenRefreshError(await res.text());
  }
  const data = await res.json();
  const token = data.access_token as string;
  const scopes = typeof data.scope === "string" ? parseScopes(data.scope) : null;
  const lifetimeMs = Number(data.expires_in ?? 3600) * 1000;
  tokenCache.set(refreshToken, { token, scopes, expiresAt: Date.now() + lifetimeMs - EXPIRY_MARGIN_MS });
  return { token, scopes };
}

export async function fetchUserEmail(accessToken: string): Promise<string | null> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return (data.email as string) ?? null;
}

// Best effort. The token goes in the body, never the URL, which proxies and
// request logs may keep.
export async function revokeToken(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  }).catch(() => {});
}
