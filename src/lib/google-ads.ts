// Google Ads API over REST, read-only: requests that respect the app's daily
// operation limit (every call is counted and logged, and retried with backoff
// on rate limits and outages), account discovery, and the daily campaign sync.
// Server-only. No developer token: Google retired them on 2026-09-09, and API
// access now comes from the Cloud project that owns the OAuth client.
import {
  ADS_API_VERSION,
  HIERARCHY_QUERY,
  MAX_RETRIES,
  MAX_RETRY_WAIT_MS,
  backoffMs,
  campaignDailyQuery,
  classifyAdsError,
  dailyOpsLimit,
  discoverAccounts,
  normalizeCustomerId,
  parseCustomerClients,
  statusForKind,
  streamHasError,
  streamRequestId,
  streamResults,
  syncOrder,
  syncWindow,
  toDailyRows,
  withinBudget,
  type AdsAccountStatus,
  type AdsErrorKind,
  type CallPurpose,
  type Discovery,
  type SyncMode,
} from "@/lib/google-ads-core";
import {
  AdsSetupError,
  callsInLast24h,
  linkedAccounts,
  logAdsCall,
  replaceDailyRows,
  updateAccount,
  type AdsAccountRow,
} from "@/lib/google-ads-store";
import { ADS_SCOPE, TokenRefreshError, getAccessTokenInfo } from "@/lib/google-oauth";
import { getGoogleAccount, listGoogleAccounts, markNeedsReconnect, rememberScopes, type GoogleAccount } from "@/lib/google-accounts";

const BASE = `https://googleads.googleapis.com/${ADS_API_VERSION}`;

export class AdsApiError extends Error {
  constructor(
    readonly kind: AdsErrorKind,
    message: string,
    readonly code: string | null = null,
    readonly requestId: string | null = null
  ) {
    super(message);
    this.name = "AdsApiError";
  }
}

type Call = { kind: "list_customers" | "accounts" | "sync"; purpose: CallPurpose; ownerId?: string | null; customerId?: string | null };

export async function adsUsage(): Promise<{ used: number; limit: number }> {
  return { used: await callsInLast24h(), limit: dailyOpsLimit(process.env.GOOGLE_ADS_DAILY_OPS) };
}

// One Google Ads request. Checks the app's 24-hour budget before every attempt
// (retries count too), logs each attempt, and retries rate limits and outages
// up to MAX_RETRIES times with backoff.
async function adsRequest(
  path: string,
  token: string,
  { loginCustomerId, body }: { loginCustomerId?: string | null; body?: unknown },
  call: Call
): Promise<unknown> {
  const limit = dailyOpsLimit(process.env.GOOGLE_ADS_DAILY_OPS);
  for (let attempt = 0; ; attempt++) {
    let used: number;
    try {
      used = await callsInLast24h();
    } catch (e) {
      if (e instanceof AdsSetupError) throw new AdsApiError("setup", e.message);
      throw e;
    }
    if (!withinBudget(used, limit, call.purpose)) {
      throw new AdsApiError("quota", `Paused at ${used} of ${limit} Google Ads requests in the last 24 hours.`, "APP_DAILY_BUDGET");
    }

    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "content-type": "application/json" };
    if (loginCustomerId) headers["login-customer-id"] = loginCustomerId;
    let res: Response | null = null;
    let json: unknown = null;
    try {
      res = await fetch(`${BASE}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
      });
      json = await res.json().catch(() => null);
    } catch {
      res = null;
    }
    const requestId = res?.headers.get("request-id") ?? streamRequestId(json);
    const log = { kind: call.kind, ownerId: call.ownerId, customerId: call.customerId, httpStatus: res?.status ?? 0 };
    if (res?.ok && !streamHasError(json)) {
      await logAdsCall({ ...log, errorCode: null, requestId });
      return json;
    }

    const err = res
      ? classifyAdsError(res.status, json)
      : { kind: "transient" as const, code: "NETWORK", message: "Couldn't reach Google Ads.", retryAfterMs: null, requestId: null };
    await logAdsCall({ ...log, errorCode: err.code ?? err.kind, requestId: requestId ?? err.requestId });
    const retryable =
      (err.kind === "transient" || err.kind === "rate_limited") &&
      attempt < MAX_RETRIES &&
      (err.retryAfterMs ?? 0) <= MAX_RETRY_WAIT_MS;
    if (!retryable) {
      throw new AdsApiError(err.kind === "rate_limited" ? "quota" : err.kind, err.message, err.code, requestId ?? err.requestId);
    }
    await new Promise((r) => setTimeout(r, backoffMs(attempt, err.retryAfterMs)));
  }
}

// Accounts the login has direct access to (managers and ad accounts).
export async function listAccessibleCustomers(token: string, call: Omit<Call, "kind">): Promise<string[]> {
  const json = await adsRequest("/customers:listAccessibleCustomers", token, {}, { ...call, kind: "list_customers" });
  const names = (json as { resourceNames?: unknown })?.resourceNames;
  return Array.isArray(names) ? names.map(normalizeCustomerId).filter((id): id is string => id !== null) : [];
}

export async function searchStream(
  customerId: string,
  query: string,
  token: string,
  loginCustomerId: string | null,
  call: Call
) {
  const json = await adsRequest(`/customers/${customerId}/googleAds:searchStream`, token, { loginCustomerId, body: { query } }, call);
  return streamResults(json);
}

// Every Ads account the login can reach, through the managers it has access
// to (costs 1 + one request per account or manager read, capped at 40).
export async function discoverAdsAccounts(token: string, ownerId: string): Promise<Discovery> {
  const accessible = await listAccessibleCustomers(token, { purpose: "interactive", ownerId });
  return discoverAccounts(accessible, async (customerId, loginCustomerId) =>
    parseCustomerClients(
      await searchStream(customerId, HIERARCHY_QUERY, token, loginCustomerId, {
        kind: "accounts",
        purpose: "interactive",
        ownerId,
        customerId,
      })
    )
  );
}

// An access token for a login, and whether it has granted Google Ads. Records
// the scopes Google reports; a rejected refresh token marks the login.
export async function adsAccess(
  ownerId: string,
  login: GoogleAccount
): Promise<{ token: string; hasAds: boolean } | { problem: "needs_reconnect" | "unreachable" }> {
  try {
    const info = await getAccessTokenInfo(login.refresh_token);
    await rememberScopes(ownerId, login, info.scopes).catch(() => {});
    // Google normally lists the scopes; when it doesn't, let the API decide.
    return { token: info.token, hasAds: info.scopes ? info.scopes.includes(ADS_SCOPE) : true };
  } catch (e) {
    if (e instanceof TokenRefreshError && e.invalidGrant) {
      await markNeedsReconnect(ownerId, login.id, "Google rejected the saved access (expired or revoked).").catch(() => {});
      return { problem: "needs_reconnect" };
    }
    return { problem: "unreachable" };
  }
}

export type SyncOutcome = {
  customerId: string;
  status: AdsAccountStatus;
  mode: SyncMode;
  rows: number;
  // A problem every other account would hit too (quota, project setup).
  stopRun: boolean;
};

const STOP_RUN: ReadonlySet<AdsAccountStatus> = new Set(["quota", "not_approved", "api_disabled"]);

// Pulls one account's daily campaign metrics with a single searchStream
// request and replaces those days in the database.
export async function syncAdsAccount(account: AdsAccountRow, purpose: CallPurpose, now = new Date()): Promise<SyncOutcome> {
  const win = syncWindow({ timeZone: account.time_zone, backfilledAt: account.backfilled_at, deepSyncedAt: account.deep_synced_at }, now);
  const finish = async (status: AdsAccountStatus, lastError: string | null): Promise<SyncOutcome> => {
    await updateAccount(account.owner_id, account.customer_id, { status, last_error: lastError });
    return { customerId: account.customer_id, status, mode: win.mode, rows: 0, stopRun: STOP_RUN.has(status) };
  };

  const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
  if (!login) return finish("needs_reconnect", "The Google login for this account was removed.");
  const access = await adsAccess(account.owner_id, login);
  if ("problem" in access) {
    return access.problem === "needs_reconnect" ? finish("needs_reconnect", null) : finish("error", "Couldn't reach Google to refresh access.");
  }
  if (!access.hasAds) return finish("missing_scope", null);

  try {
    const results = await searchStream(account.customer_id, campaignDailyQuery(win.start, win.end), access.token, account.login_customer_id, {
      kind: "sync",
      purpose,
      ownerId: account.owner_id,
      customerId: account.customer_id,
    });
    const rows = toDailyRows(results);
    await replaceDailyRows(account.owner_id, account.customer_id, win.start, win.end, rows);
    const at = now.toISOString();
    await updateAccount(account.owner_id, account.customer_id, {
      status: "ok",
      last_error: null,
      last_synced_at: at,
      ...(win.mode === "backfill" ? { backfilled_at: at, deep_synced_at: at } : win.mode === "deep" ? { deep_synced_at: at } : {}),
    });
    return { customerId: account.customer_id, status: "ok", mode: win.mode, rows: rows.length, stopRun: false };
  } catch (e) {
    if (e instanceof AdsApiError) {
      if (e.kind === "auth") {
        await markNeedsReconnect(account.owner_id, login.id, "Google Ads rejected the saved access.").catch(() => {});
      }
      const detail = [e.code, e.message, e.requestId && `request ${e.requestId}`].filter(Boolean).join(": ");
      return finish(statusForKind(e.kind), detail.slice(0, 300));
    }
    console.error("google ads sync:", e instanceof Error ? e.message : e);
    return finish("error", "Saving the synced data failed.");
  }
}

// Syncs accounts one at a time, most overdue first, until done, out of time
// (budgetMs) or stopped by a problem every account would hit.
export async function syncAccounts(
  accounts: AdsAccountRow[],
  purpose: CallPurpose,
  budgetMs: number
): Promise<{ outcomes: SyncOutcome[]; remaining: number }> {
  const started = Date.now();
  const ordered = syncOrder(accounts);
  const outcomes: SyncOutcome[] = [];
  for (let i = 0; i < ordered.length; i++) {
    if (Date.now() - started > budgetMs) return { outcomes, remaining: ordered.length - i };
    const outcome = await syncAdsAccount(ordered[i], purpose);
    outcomes.push(outcome);
    if (outcome.stopRun) return { outcomes, remaining: ordered.length - i - 1 };
  }
  return { outcomes, remaining: 0 };
}

export type LinkedAccountStatus = {
  customerId: string;
  name: string | null;
  currencyCode: string | null;
  timeZone: string | null;
  status: string;
  // Linked but not filled yet (the first 90-day pull hasn't run).
  pending: boolean;
  lastSyncedAt: string | null;
  loginEmail: string | null;
  // Google's error text, for admins only.
  detail: string | null;
};

// A client's linked Ads accounts and how their sync is going (no tokens).
export async function clientAdsStatus(ownerId: string, clientId: string, withDetail: boolean): Promise<LinkedAccountStatus[]> {
  const [rows, logins] = await Promise.all([linkedAccounts(ownerId, clientId), listGoogleAccounts(ownerId).catch(() => [])]);
  const emails = new Map(logins.map((l) => [l.id, l.email]));
  return rows.map((a) => ({
    customerId: a.customer_id,
    name: a.name,
    currencyCode: a.currency_code,
    timeZone: a.time_zone,
    status: a.status,
    pending: !a.backfilled_at,
    lastSyncedAt: a.last_synced_at,
    loginEmail: a.google_account_id ? emails.get(a.google_account_id) ?? null : null,
    detail: withDetail ? a.last_error : null,
  }));
}

// Ads accounts already linked to a GA4 property (GA4 Admin > Product links),
// read with the Analytics scope: the picker pre-ticks them.
export async function ga4LinkedAdsIds(propertyId: string, analyticsToken: string): Promise<string[]> {
  const res = await fetch(`https://analyticsadmin.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}/googleAdsLinks?pageSize=200`, {
    headers: { Authorization: `Bearer ${analyticsToken}` },
    cache: "no-store",
  });
  if (!res.ok) return [];
  const links = ((await res.json()) as { googleAdsLinks?: { customerId?: string }[] }).googleAdsLinks ?? [];
  return links.map((l) => normalizeCustomerId(l.customerId)).filter((id): id is string => id !== null);
}
