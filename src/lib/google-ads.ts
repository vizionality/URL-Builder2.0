// Google Ads API over REST: requests that respect the app's daily operation
// limit (every call is counted and logged, and retried with backoff on rate
// limits and outages), account discovery, and the daily campaign, search term
// and image sync. Read-only, except the one change a person can make on the
// Search Terms page: Pause / Undo adds or removes one negative keyword.
// (Campaign Audit fixes and a campaign plan's Create in Google Ads, Turn on
// and Pause are the other changes: see mutateCampaignCriteria below.)
// Server-only. No developer token: Google retired them on 2026-09-09, and API
// access now comes from the Cloud project that owns the OAuth client.
import { addDays } from "@/lib/dates";
import {
  ADS_API_VERSION,
  DEEP_DAYS,
  HIERARCHY_QUERY,
  IMAGE_PART_CHANNELS,
  MAX_CATALOG_IMAGES,
  MAX_RETRIES,
  MAX_RETRY_WAIT_MS,
  backoffMs,
  campaignDailyQuery,
  campaignLevelOnly,
  campaignSearchTermQuery,
  changeProblem,
  changeProblemMessage,
  classifyAdsError,
  criterionRemove,
  dailyOpsLimit,
  discoverAccounts,
  displayLinksQuery,
  imageCatalogQuery,
  imageDailyQuery,
  imagePartsFor,
  isCriterionOf,
  mutateResourceNames,
  negativeKeywordCreate,
  normalizeCustomerId,
  parseCustomerClients,
  pmaxLinksQuery,
  searchTermQuery,
  statusForKind,
  streamHasError,
  streamRequestId,
  streamResults,
  syncOrder,
  syncWindow,
  toDailyRows,
  toDisplayLinks,
  toImageCatalog,
  toImageDailyRows,
  toPmaxLinks,
  toSearchTermRows,
  withinBudget,
  type AdsAccountStatus,
  type AdsErrorKind,
  type CallPurpose,
  type ChangeProblem,
  type Discovery,
  type ImagePart,
  type NegativeMatch,
  type SyncMode,
} from "@/lib/google-ads-core";
import {
  AdsSetupError,
  callsInLast24h,
  hasImageColumns,
  hasTermsColumns,
  imageChannels,
  linkedAccounts,
  logAdsCall,
  replaceDailyRows,
  replaceImageDaily,
  replaceImageLinks,
  replaceSearchTermRows,
  grantStructure,
  hasAudienceColumns,
  replaceAudienceDaily,
  saveGrantStructure,
  auditSnapshotRow,
  saveAuditSnapshot,
  saveUserLists,
  saveImageCatalog,
  termParts,
  updateAccount,
  type AdsAccountRow,
} from "@/lib/google-ads-store";
import { ADS_SCOPE, TokenRefreshError, getAccessTokenInfo } from "@/lib/google-oauth";
import { STRUCTURE_QUERIES, structureSnapshot, type StructurePart } from "@/lib/ad-grants-structure";
import { AREAS_QUERY, areaTargets, campaignAreas, geoNamesQuery, type CampaignArea } from "@/lib/competitor-suggest";
import { CONVERSIONS_QUERY, liveConversions, liveStatuses, statusQuery, statusUpdate, type LiveConversion, type LiveStatus } from "@/lib/campaign-plan-google-ads";
import { AUDIT_FALLBACKS, AUDIT_PART_LABEL, AUDIT_QUERIES, auditSnapshot, campaignUpdate, type AuditPart, type FixKind } from "@/lib/campaign-audit";
import { AUDIENCE_PARTS, USER_LIST_QUERY, audienceQuery, toAudienceRows, toUserLists } from "@/lib/ads-audiences";
import { getGoogleAccount, listGoogleAccounts, markNeedsReconnect, rememberScopes, type GoogleAccount } from "@/lib/google-accounts";

const BASE = `https://googleads.googleapis.com/${ADS_API_VERSION}`;

export class AdsApiError extends Error {
  constructor(
    readonly kind: AdsErrorKind,
    message: string,
    readonly code: string | null = null,
    readonly requestId: string | null = null,
    // Google's error body, for a change that lists what it turned down.
    readonly body: unknown = null
  ) {
    super(message);
    this.name = "AdsApiError";
  }
}

type Call = {
  kind: "list_customers" | "accounts" | "sync" | "terms" | "images" | "grants" | "audit" | "audiences" | "mutate";
  purpose: CallPurpose;
  ownerId?: string | null;
  customerId?: string | null;
};

export async function adsUsage(): Promise<{ used: number; limit: number }> {
  return { used: await callsInLast24h(), limit: dailyOpsLimit(process.env.GOOGLE_ADS_DAILY_OPS) };
}

// One Google Ads request. Checks the app's 24-hour budget before every attempt
// (retries count too), logs each attempt, and retries rate limits and outages
// up to MAX_RETRIES times with backoff. retryTransient: false for changes,
// which an outage may have let through: only rate limits are retried then.
async function adsRequest(
  path: string,
  token: string,
  { loginCustomerId, body, retryTransient = true }: { loginCustomerId?: string | null; body?: unknown; retryTransient?: boolean },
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
      ((err.kind === "transient" && retryTransient) || err.kind === "rate_limited") &&
      attempt < MAX_RETRIES &&
      (err.retryAfterMs ?? 0) <= MAX_RETRY_WAIT_MS;
    if (!retryable) {
      throw new AdsApiError(err.kind === "rate_limited" ? "quota" : err.kind, err.message, err.code, requestId ?? err.requestId, json);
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
  termRows: number;
  // Image result rows saved (0 when the images didn't sync in this run).
  imageRows: number;
  // A problem every other account would hit too (quota, project setup).
  stopRun: boolean;
};

const STOP_RUN: ReadonlySet<AdsAccountStatus> = new Set(["quota", "not_approved", "api_disabled"]);

const errorDetail = (e: AdsApiError) => [e.code, e.message, e.requestId && `request ${e.requestId}`].filter(Boolean).join(": ").slice(0, 300);

// Pulls one account's daily campaign metrics with a single searchStream
// request and replaces those days in the database, then its search terms.
// `tokens` keeps the access token per Google login for the rest of the run
// (the image sync after it), in memory only.
export async function syncAdsAccount(
  account: AdsAccountRow,
  purpose: CallPurpose,
  now = new Date(),
  tokens?: Map<string, string>
): Promise<SyncOutcome> {
  const win = syncWindow({ timeZone: account.time_zone, backfilledAt: account.backfilled_at, deepSyncedAt: account.deep_synced_at }, now);
  const finish = async (status: AdsAccountStatus, lastError: string | null): Promise<SyncOutcome> => {
    await updateAccount(account.owner_id, account.customer_id, { status, last_error: lastError });
    return { customerId: account.customer_id, status, mode: win.mode, rows: 0, termRows: 0, imageRows: 0, stopRun: STOP_RUN.has(status) };
  };

  const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
  if (!login) return finish("needs_reconnect", "The Google login for this account was removed.");
  const access = await adsAccess(account.owner_id, login);
  if ("problem" in access) {
    return access.problem === "needs_reconnect" ? finish("needs_reconnect", null) : finish("error", "Couldn't reach Google to refresh access.");
  }
  if (!access.hasAds) return finish("missing_scope", null);
  tokens?.set(login.id, access.token);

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
    const terms = await syncSearchTerms(account, access.token, purpose, now);
    const structure = account.ad_grants ? await syncGrantStructure(account, access.token, purpose, now) : { stopRun: false };
    const audit = account.ad_grants || terms.stopRun || structure.stopRun ? { stopRun: false } : await syncAudit(account, access.token, purpose, now);
    const audiences = terms.stopRun || structure.stopRun || audit.stopRun ? { stopRun: false } : await syncAudiences(account, access.token, purpose, now);
    return {
      customerId: account.customer_id,
      status: "ok",
      mode: win.mode,
      rows: rows.length,
      termRows: terms.rows,
      imageRows: 0,
      stopRun: terms.stopRun || structure.stopRun || audit.stopRun || audiences.stopRun,
    };
  } catch (e) {
    if (e instanceof AdsApiError) {
      if (e.kind === "auth") {
        await markNeedsReconnect(account.owner_id, login.id, "Google Ads rejected the saved access.").catch(() => {});
      }
      return finish(statusForKind(e.kind), errorDetail(e));
    }
    console.error("google ads sync:", e instanceof Error ? e.message : e);
    return finish("error", "Saving the synced data failed.");
  }
}

// Search terms for an account whose campaigns just synced: one searchStream
// for Search and Shopping (search_term_view) and one for Performance Max
// (campaign_search_term_view), each only when the account's campaigns of that
// kind got clicks in the window. Its own window and timestamps, so accounts
// synced before this existed still get 90 days. Never fails the campaign
// sync: a problem goes to terms_error, and the same window is tried again.
async function syncSearchTerms(
  account: AdsAccountRow,
  token: string,
  purpose: CallPurpose,
  now: Date
): Promise<{ rows: number; stopRun: boolean }> {
  // The search-term migration hasn't run yet.
  if (!hasTermsColumns(account)) return { rows: 0, stopRun: false };
  const { owner_id: ownerId, customer_id: customerId } = account;
  const win = syncWindow(
    { timeZone: account.time_zone, backfilledAt: account.terms_backfilled_at ?? null, deepSyncedAt: account.terms_deep_synced_at ?? null },
    now
  );
  const call: Call = { kind: "terms", purpose, ownerId, customerId };
  // Google answers a query it can't run (a field the view doesn't allow) with
  // a bad request: the plainer query is tried once.
  const stream = async (query: string, plainer: string) => {
    try {
      return await searchStream(customerId, query, token, account.login_customer_id, call);
    } catch (e) {
      if (!(e instanceof AdsApiError) || e.kind !== "bad_request") throw e;
      return searchStream(customerId, plainer, token, account.login_customer_id, call);
    }
  };
  try {
    const parts = await termParts(ownerId, customerId, win.start, win.end).catch(() => ({ search: true, pmax: true }));
    const search = parts.search
      ? toSearchTermRows(await stream(searchTermQuery(win.start, win.end), searchTermQuery(win.start, win.end, false)))
      : [];
    await replaceSearchTermRows(ownerId, customerId, win.start, win.end, "search", search);
    const pmax = parts.pmax
      ? campaignLevelOnly(
          search,
          toSearchTermRows(await stream(campaignSearchTermQuery(win.start, win.end), campaignSearchTermQuery(win.start, win.end, false)))
        )
      : [];
    await replaceSearchTermRows(ownerId, customerId, win.start, win.end, "pmax", pmax);
    const at = now.toISOString();
    await updateAccount(ownerId, customerId, {
      terms_error: null,
      terms_synced_at: at,
      ...(win.mode === "backfill" ? { terms_backfilled_at: at, terms_deep_synced_at: at } : win.mode === "deep" ? { terms_deep_synced_at: at } : {}),
    });
    return { rows: search.length + pmax.length, stopRun: false };
  } catch (e) {
    if (!(e instanceof AdsApiError)) console.error("google ads search terms:", e instanceof Error ? e.message : e);
    const detail = e instanceof AdsApiError ? errorDetail(e) : e instanceof AdsSetupError ? e.message : "Saving the search terms failed.";
    await updateAccount(ownerId, customerId, { terms_error: detail }).catch(() => {});
    return { rows: 0, stopRun: e instanceof AdsApiError && STOP_RUN.has(statusForKind(e.kind)) };
  }
}

// Audience results for the Audiences page, read-only: audiences added to ad
// groups and to campaigns, age and gender (each for the window, on the same
// 90 / 30 / 3 day schedule as search terms, with its own timestamps), and the
// account's audience lists. Parts one after another; a part Google rejects is
// tried once in its plainer form, and each saves on its own. Never fails the
// campaign sync: problems go to audiences_error, and the window advances only
// once every results part has loaded.
async function syncAudiences(account: AdsAccountRow, token: string, purpose: CallPurpose, now: Date): Promise<{ stopRun: boolean }> {
  if (!hasAudienceColumns(account)) return { stopRun: false };
  const { owner_id: ownerId, customer_id: customerId } = account;
  const win = syncWindow(
    { timeZone: account.time_zone, backfilledAt: account.audiences_backfilled_at ?? null, deepSyncedAt: account.audiences_deep_synced_at ?? null },
    now
  );
  const call: Call = { kind: "audiences", purpose, ownerId, customerId };
  const stream = async (query: string, plainer: string) => {
    try {
      return await searchStream(customerId, query, token, account.login_customer_id, call);
    } catch (e) {
      if (!(e instanceof AdsApiError) || e.kind !== "bad_request") throw e;
      return searchStream(customerId, plainer, token, account.login_customer_id, call);
    }
  };
  const failed: string[] = [];
  let stopRun = false;
  const fail = (what: string, e: unknown) => {
    if (!(e instanceof AdsApiError) && !(e instanceof AdsSetupError)) console.error(`google ads audiences (${what}):`, e instanceof Error ? e.message : e);
    failed.push(`${what}: ${e instanceof AdsApiError ? errorDetail(e).slice(0, 160) : e instanceof AdsSetupError ? e.message : "saving failed"}`);
    if (e instanceof AdsApiError && STOP_RUN.has(statusForKind(e.kind))) stopRun = true;
  };
  for (const part of AUDIENCE_PARTS) {
    if (stopRun) break;
    try {
      const rows = toAudienceRows(part, await stream(audienceQuery(part, win.start, win.end), audienceQuery(part, win.start, win.end, true)));
      await replaceAudienceDaily(ownerId, customerId, win.start, win.end, part, rows);
    } catch (e) {
      fail(part, e);
    }
  }
  const resultsLoaded = failed.length === 0;
  if (!stopRun) {
    try {
      await saveUserLists(ownerId, customerId, toUserLists(await searchStream(customerId, USER_LIST_QUERY, token, account.login_customer_id, call)));
    } catch (e) {
      fail("lists", e);
    }
  }
  const at = now.toISOString();
  await updateAccount(ownerId, customerId, {
    audiences_error: failed.length ? failed.join("; ").slice(0, 600) : null,
    audiences_synced_at: at,
    ...(resultsLoaded
      ? win.mode === "backfill"
        ? { audiences_backfilled_at: at, audiences_deep_synced_at: at }
        : win.mode === "deep"
          ? { audiences_deep_synced_at: at }
          : {}
      : {}),
  }).catch(() => {});
  return { stopRun };
}

// An Ad Grants account's structure, read-only: its enabled Search campaigns,
// ad groups, ads, keywords, sitelinks and location targeting (7 small reads,
// one after another), saved as one snapshot for Ad Grants Health's checks.
// Never fails the campaign sync: a problem is saved as the snapshot's error
// and the last good snapshot stays.
async function syncGrantStructure(account: AdsAccountRow, token: string, purpose: CallPurpose, now: Date): Promise<{ stopRun: boolean }> {
  const { owner_id: ownerId, customer_id: customerId } = account;
  const call: Call = { kind: "grants", purpose, ownerId, customerId };
  try {
    // Throws AdsSetupError before any Google request when the table is missing.
    await grantStructure(ownerId, customerId);
    const parts = {} as Record<StructurePart, Awaited<ReturnType<typeof searchStream>>>;
    for (const part of Object.keys(STRUCTURE_QUERIES) as StructurePart[]) {
      parts[part] = await searchStream(customerId, STRUCTURE_QUERIES[part], token, account.login_customer_id, call);
    }
    await saveGrantStructure(ownerId, customerId, { snapshot: structureSnapshot(parts), at: now.toISOString() });
    return { stopRun: false };
  } catch (e) {
    // The migration hasn't run: nothing to save to.
    if (e instanceof AdsSetupError) return { stopRun: false };
    if (!(e instanceof AdsApiError)) console.error("google ads grant structure:", e instanceof Error ? e.message : e);
    const detail = e instanceof AdsApiError ? errorDetail(e) : "Saving the account structure failed.";
    await saveGrantStructure(ownerId, customerId, { error: detail }).catch(() => {});
    return { stopRun: e instanceof AdsApiError && STOP_RUN.has(statusForKind(e.kind)) };
  }
}

// An account's settings for the Campaign Audit, read-only (10 small reads, one
// after another; the dates read again in a plainer form when Google rejects
// its field names), saved as one snapshot the page scores on read. Never fails
// the campaign sync: a problem is saved as the snapshot's error and the last
// good snapshot stays. Also run from the page's Audit now (interactive).
export async function syncAudit(account: AdsAccountRow, token: string, purpose: CallPurpose, now: Date): Promise<{ stopRun: boolean; error?: string }> {
  const { owner_id: ownerId, customer_id: customerId } = account;
  const call: Call = { kind: "audit", purpose, ownerId, customerId };
  // The read under way, named in the error the page shows.
  let reading: AuditPart | null = null;
  try {
    // Throws AdsSetupError before any Google request when the table is missing.
    await auditSnapshotRow(ownerId, customerId);
    const parts = {} as Record<AuditPart, Awaited<ReturnType<typeof searchStream>>>;
    for (const part of Object.keys(AUDIT_QUERIES) as AuditPart[]) {
      reading = part;
      try {
        parts[part] = await searchStream(customerId, AUDIT_QUERIES[part], token, account.login_customer_id, call);
      } catch (e) {
        const fallback = AUDIT_FALLBACKS[part];
        if (!fallback || !(e instanceof AdsApiError) || e.kind !== "bad_request") throw e;
        parts[part] = await searchStream(customerId, fallback, token, account.login_customer_id, call);
      }
    }
    await saveAuditSnapshot(ownerId, customerId, { snapshot: auditSnapshot(parts), at: now.toISOString() });
    return { stopRun: false };
  } catch (e) {
    if (e instanceof AdsSetupError) return { stopRun: false, error: e.message };
    if (!(e instanceof AdsApiError)) console.error("google ads audit:", e instanceof Error ? e.message : e);
    const detail =
      e instanceof AdsApiError ? `${reading ? `${AUDIT_PART_LABEL[reading]}: ` : ""}${errorDetail(e)}` : "Saving the audit failed.";
    await saveAuditSnapshot(ownerId, customerId, { error: detail }).catch(() => {});
    return { stopRun: e instanceof AdsApiError && STOP_RUN.has(statusForKind(e.kind)), error: detail };
  }
}

// Competitor Ads' area: the places an account's enabled campaigns target, by
// Google's name. Two SELECT-only reads with the account's own login (interactive
// budget); nothing in the account changes.
export async function readCampaignAreas(account: AdsAccountRow): Promise<{ areas: CampaignArea[]; error?: string }> {
  const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
  if (!login) return { areas: [], error: "The Google login for this account was removed." };
  const access = await adsAccess(account.owner_id, login);
  if ("problem" in access || !access.hasAds) return { areas: [], error: "Couldn't reach Google Ads with this account's login." };
  const call: Call = { kind: "audit", purpose: "interactive", ownerId: account.owner_id, customerId: account.customer_id };
  try {
    const targets = areaTargets(await searchStream(account.customer_id, AREAS_QUERY, access.token, account.login_customer_id, call));
    const q = geoNamesQuery(targets.map((t) => t.geo));
    if (!q) return { areas: [] };
    return { areas: campaignAreas(targets, await searchStream(account.customer_id, q, access.token, account.login_customer_id, call)) };
  } catch (e) {
    return { areas: [], error: e instanceof AdsApiError ? errorDetail(e) : "Couldn't read the campaigns' locations." };
  }
}

// Audit now on the page: one account's audit read straight away, with its own
// login (interactive budget).
export async function auditNow(account: AdsAccountRow): Promise<{ error?: string }> {
  const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
  if (!login) return { error: "The Google login for this account was removed. Reconnect it on the Google Ads setup page." };
  const access = await adsAccess(account.owner_id, login);
  if ("problem" in access) return { error: "Couldn't reach Google with this account's login. Check the Google Ads setup page." };
  if (!access.hasAds) return { error: "This account's Google login hasn't allowed Google Ads." };
  const r = await syncAudit(account, access.token, "interactive", new Date());
  return r.error ? { error: r.error } : {};
}

// What each part of the image sync is called in images_error.
const IMAGE_PART_LABEL: Record<ImagePart, string> = {
  catalog: "Image library",
  pmax: "Performance Max results",
  pmax_links: "Performance Max asset groups",
  ads: "Demand Gen and App results",
  account: "Account image assets",
  campaign: "Campaign image assets",
  ad_group: "Ad group image assets",
  display_links: "Display ads",
};
const IMAGE_RESULT_PARTS: ReadonlySet<ImagePart> = new Set(["pmax", "ads", "account", "campaign", "ad_group"]);

// Runs tasks that never throw, at most `limit` at a time.
async function inParallel(tasks: (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

// Image assets for the Media Library, read-only: the account's image library,
// each image's daily results (Performance Max asset groups, Demand Gen and App
// ads, image assets on Search) and where images are set up (Performance Max
// asset groups, Responsive Display ads). Each part only when the account ran
// that kind of campaign in the window or the last 30 days, three requests at
// a time. Parts save on their own, so one Google rejects doesn't lose the
// others; problems go to images_error and the window is tried again until
// every results part has loaded.
async function syncImages(
  account: AdsAccountRow,
  token: string,
  purpose: CallPurpose,
  now: Date
): Promise<{ rows: number; stopRun: boolean }> {
  const { owner_id: ownerId, customer_id: customerId } = account;
  const win = syncWindow(
    { timeZone: account.time_zone, backfilledAt: account.images_backfilled_at ?? null, deepSyncedAt: account.images_deep_synced_at ?? null },
    now
  );
  const call: Call = { kind: "images", purpose, ownerId, customerId };
  // A query Google can't run (a field the view doesn't allow) is tried once
  // more in its plainer form.
  const stream = async (query: string, plainer: string) => {
    try {
      return await searchStream(customerId, query, token, account.login_customer_id, call);
    } catch (e) {
      if (!(e instanceof AdsApiError) || e.kind !== "bad_request") throw e;
      return searchStream(customerId, plainer, token, account.login_customer_id, call);
    }
  };
  const lately = addDays(win.end, -DEEP_DAYS);
  const channels = await imageChannels(ownerId, customerId, win.start < lately ? win.start : lately, win.end).catch(
    () => new Set<string>(IMAGE_PART_CHANNELS)
  );

  const failed = new Map<ImagePart, string>();
  let rows = 0;
  let catalogSaved = false;
  let stopRun = false;
  const runPart = async (part: ImagePart) => {
    if (stopRun) return;
    try {
      if (part === "catalog") {
        const catalog = toImageCatalog(await stream(imageCatalogQuery(), imageCatalogQuery(true)));
        await saveImageCatalog(ownerId, customerId, catalog, catalog.length < MAX_CATALOG_IMAGES);
        catalogSaved = true;
      } else if (part === "pmax_links") {
        await replaceImageLinks(ownerId, customerId, "pmax", toPmaxLinks(await stream(pmaxLinksQuery(), pmaxLinksQuery(true))));
      } else if (part === "display_links") {
        await replaceImageLinks(ownerId, customerId, "display", toDisplayLinks(await stream(displayLinksQuery(), displayLinksQuery(true))));
      } else {
        const results = await stream(imageDailyQuery(part, win.start, win.end), imageDailyQuery(part, win.start, win.end, true));
        const daily = toImageDailyRows(results, part);
        await replaceImageDaily(ownerId, customerId, win.start, win.end, part, daily);
        rows += daily.length;
      }
    } catch (e) {
      if (!(e instanceof AdsApiError) && !(e instanceof AdsSetupError)) {
        console.error(`google ads images (${part}):`, e instanceof Error ? e.message : e);
      }
      const detail = e instanceof AdsApiError ? errorDetail(e).slice(0, 160) : e instanceof AdsSetupError ? e.message : "saving failed";
      failed.set(part, `${IMAGE_PART_LABEL[part]}: ${detail}`);
      if (e instanceof AdsApiError && STOP_RUN.has(statusForKind(e.kind))) stopRun = true;
    }
  };
  await inParallel(
    imagePartsFor(channels).map((part) => () => runPart(part)),
    3
  );

  const at = now.toISOString();
  const resultsLoaded = ![...failed.keys()].some((p) => IMAGE_RESULT_PARTS.has(p));
  await updateAccount(ownerId, customerId, {
    images_error: failed.size ? [...failed.values()].join("; ").slice(0, 600) : null,
    ...(catalogSaved ? { images_synced_at: at } : {}),
    ...(resultsLoaded
      ? win.mode === "backfill"
        ? { images_backfilled_at: at, images_deep_synced_at: at }
        : win.mode === "deep"
          ? { images_deep_synced_at: at }
          : {}
      : {}),
  }).catch(() => {});
  return { rows, stopRun };
}

// The image sync for an account whose campaigns just synced, with the access
// token that sync got (or a fresh one).
async function syncAccountImages(
  account: AdsAccountRow,
  purpose: CallPurpose,
  tokens: Map<string, string>,
  now = new Date()
): Promise<{ rows: number; stopRun: boolean }> {
  let token = account.google_account_id ? tokens.get(account.google_account_id) : undefined;
  if (!token) {
    const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
    const access = login ? await adsAccess(account.owner_id, login) : null;
    if (!access || "problem" in access || !access.hasAds) return { rows: 0, stopRun: false };
    token = access.token;
  }
  return syncImages(account, token, purpose, now);
}

export type NegativeChange = { ok: true; resourceName: string | null } | { ok: false; problem: ChangeProblem; message: string };

// The only changes the app makes in Google Ads, and only when a person clicks
// and confirms: Pause or Undo on the Search Terms page (one negative keyword
// added to, or removed from, one campaign: campaignCriteria:mutate), Fix or
// Undo on the Campaign Audit (one campaign's location option or tracking
// template: campaigns:mutate, admins), Create in Google Ads on a campaign
// plan's Launch tab (a new paused campaign and everything in it, all or
// nothing: googleAds:mutate, admins; createWithGoogleAds), and Turn on or Pause
// there for a campaign Create made (its status only: campaigns:mutate, admins;
// setPlanCampaignStatus). With the account's own login. Not retried after an
// outage, which may have let it through.
async function mutateCampaignCriteria(account: AdsAccountRow, body: unknown) {
  return mutateAds(account, "campaignCriteria", body);
}

// Sets one setting on one campaign (Campaign Audit's Fix and Undo).
export async function updateCampaignSetting(
  account: AdsAccountRow,
  campaignId: string,
  kind: FixKind,
  value: string
): Promise<{ ok: true } | Extract<NegativeChange, { ok: false }>> {
  const r = await mutateAds(account, "campaigns", campaignUpdate(account.customer_id, campaignId, kind, value));
  return r.ok ? { ok: true } : r;
}

async function mutateAds(
  account: AdsAccountRow,
  service: "campaignCriteria" | "campaigns",
  body: unknown
): Promise<{ ok: true; json: unknown } | Extract<NegativeChange, { ok: false }>> {
  const fail = (problem: ChangeProblem, email?: string | null) => ({ ok: false as const, problem, message: changeProblemMessage(problem, email) });
  const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
  if (!login) return fail("needs_reconnect");
  const access = await adsAccess(account.owner_id, login);
  if ("problem" in access) return fail(access.problem === "needs_reconnect" ? "needs_reconnect" : "other", login.email);
  if (!access.hasAds) return fail("missing_scope", login.email);
  try {
    const json = await adsRequest(
      `/customers/${account.customer_id}/${service}:mutate`,
      access.token,
      { loginCustomerId: account.login_customer_id, body, retryTransient: false },
      { kind: "mutate", purpose: "interactive", ownerId: account.owner_id, customerId: account.customer_id }
    );
    return { ok: true, json };
  } catch (e) {
    if (!(e instanceof AdsApiError)) throw e;
    if (e.kind === "auth") await markNeedsReconnect(account.owner_id, login.id, "Google Ads rejected the saved access.").catch(() => {});
    return fail(changeProblem(e), login.email);
  }
}

// Turn on or Pause for a campaign a plan's Create made: its status only.
export async function setPlanCampaignStatus(
  account: AdsAccountRow,
  googleCampaignId: string,
  on: boolean
): Promise<{ ok: true } | Extract<NegativeChange, { ok: false }>> {
  const r = await mutateAds(account, "campaigns", statusUpdate(account.customer_id, googleCampaignId, on));
  return r.ok ? { ok: true } : r;
}

// The status, serving state and budget of campaigns a plan's Create made, and
// the account's conversion actions that are on (for the warning before Turn
// on; null when they couldn't be read), read with the account's own login (two
// SELECTs, interactive budget).
export async function readPlanCampaignStatuses(
  account: AdsAccountRow,
  googleCampaignIds: string[]
): Promise<{ statuses: LiveStatus[]; conversions: LiveConversion[] | null; error?: string }> {
  const q = statusQuery(googleCampaignIds);
  if (!q) return { statuses: [], conversions: null };
  const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
  if (!login) return { statuses: [], conversions: null, error: "The Google login for this account was removed. Reconnect it on Integrations > Google Ads." };
  const access = await adsAccess(account.owner_id, login);
  if ("problem" in access || !access.hasAds) return { statuses: [], conversions: null, error: "Couldn't reach Google Ads with this account's login." };
  const call: Call = { kind: "audit", purpose: "interactive", ownerId: account.owner_id, customerId: account.customer_id };
  let statuses: LiveStatus[];
  try {
    statuses = liveStatuses(await searchStream(account.customer_id, q, access.token, account.login_customer_id, call), googleCampaignIds);
  } catch (e) {
    return { statuses: [], conversions: null, error: e instanceof AdsApiError ? errorDetail(e) : "Couldn't read the campaigns from Google Ads." };
  }
  // Only worth reading while one of them can still be turned on.
  if (!statuses.some((s) => s.status === "PAUSED")) return { statuses, conversions: null };
  const conversions = await searchStream(account.customer_id, CONVERSIONS_QUERY, access.token, account.login_customer_id, call)
    .then(liveConversions)
    .catch(() => null);
  return { statuses, conversions };
}

export type CreateResult =
  | { ok: true; json: unknown }
  | { ok: false; problem: ChangeProblem; message: string; body: unknown };

// Create in Google Ads: one googleAds:mutate request that makes one plan
// campaign (built by lib/campaign-plan-google-ads.ts), or with validateOnly
// only checks it. Google's error body comes back for the route to say which
// part Google turned down.
export async function createWithGoogleAds(account: AdsAccountRow, body: unknown): Promise<CreateResult> {
  const login = await getGoogleAccount(account.owner_id, account.google_account_id).catch(() => null);
  const fail = (problem: ChangeProblem, email?: string | null, errorBody: unknown = null) => ({
    ok: false as const,
    problem,
    message: problem === "other" ? "Google Ads didn't accept the campaign." : changeProblemMessage(problem, email),
    body: errorBody,
  });
  if (!login) return fail("needs_reconnect");
  const access = await adsAccess(account.owner_id, login);
  if ("problem" in access) return fail(access.problem === "needs_reconnect" ? "needs_reconnect" : "other", login.email);
  if (!access.hasAds) return fail("missing_scope", login.email);
  try {
    const json = await adsRequest(
      `/customers/${account.customer_id}/googleAds:mutate`,
      access.token,
      { loginCustomerId: account.login_customer_id, body, retryTransient: false },
      { kind: "mutate", purpose: "interactive", ownerId: account.owner_id, customerId: account.customer_id }
    );
    return { ok: true, json };
  } catch (e) {
    if (!(e instanceof AdsApiError)) throw e;
    if (e.kind === "auth") await markNeedsReconnect(account.owner_id, login.id, "Google Ads rejected the saved access.").catch(() => {});
    const problem = changeProblem(e);
    // A campaign or ad Google turned down reads as "other": the route lists why.
    return fail(problem === "exists" || problem === "not_found" || problem === "invalid_keyword" ? "other" : problem, login.email, e.body);
  }
}

// Adds `keyword` as a negative keyword (exact or phrase) to one campaign.
// resourceName is what Undo removes; null if Google didn't return a usable one.
export async function addNegativeKeyword(
  account: AdsAccountRow,
  campaignId: string,
  keyword: string,
  matchType: NegativeMatch
): Promise<NegativeChange> {
  const r = await mutateCampaignCriteria(account, negativeKeywordCreate(account.customer_id, campaignId, keyword, matchType));
  if (!r.ok) return r;
  const name = mutateResourceNames(r.json)[0] ?? null;
  return { ok: true, resourceName: isCriterionOf(name, account.customer_id, campaignId) ? name : null };
}

// Removes a negative keyword the app added, by its resource name.
export async function removeNegativeKeyword(account: AdsAccountRow, resourceName: string): Promise<NegativeChange> {
  const r = await mutateCampaignCriteria(account, criterionRemove(resourceName));
  return r.ok ? { ok: true, resourceName } : r;
}

// Syncs accounts one at a time, most overdue first, until done, out of time
// (budgetMs) or stopped by a problem every account would hit: campaigns and
// search terms first, then the images of the accounts that synced, with the
// time left (longest since their last image sync first). `remaining` counts
// accounts whose campaigns didn't sync; images left over sync on a later run.
export async function syncAccounts(
  accounts: AdsAccountRow[],
  purpose: CallPurpose,
  budgetMs: number
): Promise<{ outcomes: SyncOutcome[]; remaining: number }> {
  const started = Date.now();
  const ordered = syncOrder(accounts);
  const outcomes: SyncOutcome[] = [];
  const synced = new Map<AdsAccountRow, SyncOutcome>();
  const tokens = new Map<string, string>();
  for (let i = 0; i < ordered.length; i++) {
    if (Date.now() - started > budgetMs) return { outcomes, remaining: ordered.length - i };
    const outcome = await syncAdsAccount(ordered[i], purpose, new Date(), tokens);
    outcomes.push(outcome);
    if (outcome.stopRun) return { outcomes, remaining: ordered.length - i - 1 };
    if (outcome.status === "ok") synced.set(ordered[i], outcome);
  }

  const forImages = [...synced.keys()].filter(hasImageColumns);
  const imageOrder = syncOrder(forImages.map((a) => ({ a, backfilled_at: a.images_synced_at ?? null, last_synced_at: a.images_synced_at ?? null })));
  for (const { a } of imageOrder) {
    if (Date.now() - started > budgetMs) break;
    const images = await syncAccountImages(a, purpose, tokens);
    synced.get(a)!.imageRows = images.rows;
    if (images.stopRun) break;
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
  // Marked as a Google Ad Grants account; null before the 20261216 migration.
  adGrants: boolean | null;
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
    adGrants: "ad_grants" in a ? Boolean(a.ad_grants) : null,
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
