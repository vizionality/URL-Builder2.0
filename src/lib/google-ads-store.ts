// Google Ads tables (migration 20261005_google_ads.sql). Server-only: every
// read and write goes through the service role. updated_at has no trigger, so
// every write that changes a row sets it here.
import { createAdminClient } from "@/lib/supabase/admin";
import { adsCallsCutoff, type DailyRow } from "@/lib/google-ads-core";
import type { AdsStoredRow } from "@/lib/google-ads-report";

export type AdsAccountRow = {
  owner_id: string;
  customer_id: string;
  google_account_id: string | null;
  login_customer_id: string | null;
  name: string | null;
  currency_code: string | null;
  time_zone: string | null;
  status: string;
  last_error: string | null;
  backfilled_at: string | null;
  deep_synced_at: string | null;
  last_synced_at: string | null;
  // When it was first linked (read with select *).
  created_at?: string | null;
};

// An Ads account picked on the setup page, as the picker listed it.
export type LinkInput = {
  customerId: string;
  loginCustomerId: string | null;
  name: string;
  currencyCode: string | null;
  timeZone: string | null;
};

// The Google Ads tables don't exist yet: the migration hasn't been run.
export class AdsSetupError extends Error {
  constructor() {
    super("Google Ads tables are missing. Run supabase/migrations/20261005_google_ads.sql in Supabase.");
    this.name = "AdsSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new AdsSetupError();
  throw error;
}

// The Ads accounts a client's dashboard shows.
export async function linkedAccounts(ownerId: string, clientId: string): Promise<AdsAccountRow[]> {
  const admin = createAdminClient();
  const { data: links, error } = await admin.from("google_ads_client_links").select("customer_id").eq("client_id", clientId);
  check(error);
  const ids = (links ?? []).map((l) => l.customer_id as string);
  if (!ids.length) return [];
  const { data, error: e2 } = await admin.from("google_ads_accounts").select("*").eq("owner_id", ownerId).in("customer_id", ids);
  check(e2);
  return ((data ?? []) as AdsAccountRow[]).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

// Every account at least one client shows (the nightly job's list).
export async function accountsToSync(): Promise<AdsAccountRow[]> {
  const admin = createAdminClient();
  const { data: links, error } = await admin.from("google_ads_client_links").select("owner_id, customer_id").limit(10000);
  check(error);
  const keys = new Set((links ?? []).map((l) => `${l.owner_id}:${l.customer_id}`));
  if (!keys.size) return [];
  const { data, error: e2 } = await admin.from("google_ads_accounts").select("*").limit(10000);
  check(e2);
  return ((data ?? []) as AdsAccountRow[]).filter((a) => keys.has(`${a.owner_id}:${a.customer_id}`));
}

// Sets which Ads accounts a client shows, read with one Google login. keepIds
// are linked accounts the login can't list but that stay linked as they are.
// Existing accounts keep their synced data; an account no client shows anymore
// is deleted with its data (linking it again refills it).
export async function saveClientAccounts(
  ownerId: string,
  clientId: string,
  loginId: string,
  accounts: LinkInput[],
  keepIds: string[] = []
): Promise<void> {
  const admin = createAdminClient();
  const now = new Date().toISOString();
  if (accounts.length) {
    const { error } = await admin.from("google_ads_accounts").upsert(
      accounts.map((a) => ({
        owner_id: ownerId,
        customer_id: a.customerId,
        google_account_id: loginId,
        login_customer_id: a.loginCustomerId,
        name: a.name,
        currency_code: a.currencyCode,
        time_zone: a.timeZone,
        updated_at: now,
      })),
      { onConflict: "owner_id,customer_id" }
    );
    check(error);
  }

  const { data: current, error: e2 } = await admin.from("google_ads_client_links").select("customer_id").eq("client_id", clientId);
  check(e2);
  const keep = new Set([...accounts.map((a) => a.customerId), ...keepIds]);
  const removed = (current ?? []).map((r) => r.customer_id as string).filter((id) => !keep.has(id));
  if (removed.length) {
    const { error } = await admin.from("google_ads_client_links").delete().eq("client_id", clientId).in("customer_id", removed);
    check(error);
  }
  if (accounts.length) {
    const { error } = await admin
      .from("google_ads_client_links")
      .upsert(
        accounts.map((a) => ({ client_id: clientId, owner_id: ownerId, customer_id: a.customerId })),
        { onConflict: "client_id,customer_id", ignoreDuplicates: true }
      );
    check(error);
  }

  for (const id of removed) {
    const { count } = await admin
      .from("google_ads_client_links")
      .select("client_id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("customer_id", id);
    if (count === 0) await admin.from("google_ads_accounts").delete().eq("owner_id", ownerId).eq("customer_id", id);
  }
}

export async function updateAccount(ownerId: string, customerId: string, fields: Partial<AdsAccountRow>): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("google_ads_accounts")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId);
  check(error);
}

// Replaces an account's days in [start, end] with freshly pulled rows, so
// late conversion changes (and deleted rows) come through exactly.
export async function replaceDailyRows(ownerId: string, customerId: string, start: string, end: string, rows: DailyRow[]): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("google_ads_campaign_daily")
    .delete()
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .gte("date", start)
    .lte("date", end);
  check(error);
  const now = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, owner_id: ownerId, customer_id: customerId, updated_at: now }));
    const { error: e2 } = await admin
      .from("google_ads_campaign_daily")
      .upsert(chunk, { onConflict: "owner_id,customer_id,date,campaign_id" });
    check(e2);
  }
}

// ---------- Reading for the Google Ads tab ----------

const REPORT_COLUMNS =
  "customer_id, date, campaign_id, campaign_name, campaign_status, channel_type, cost_micros, impressions, clicks, conversions, conversions_value";
// Far more than a client's accounts normally hold for any range (rows only
// exist for campaigns with activity that day).
export const MAX_REPORT_ROWS = 100_000;

export class AdsReportTooLargeError extends Error {
  constructor() {
    super("This range has too much Google Ads data to show at once. Pick a shorter range or one account.");
    this.name = "AdsReportTooLargeError";
  }
}

// Daily campaign rows of some of an owner's accounts in [start, end]. Supabase
// returns a limited number of rows per request, so this reads every page (a
// few at a time) in a fixed order.
export async function reportRows(ownerId: string, customerIds: string[], start: string, end: string): Promise<AdsStoredRow[]> {
  if (!customerIds.length || start > end) return [];
  const admin = createAdminClient();
  const page = (from: number, to: number, withCount = false) =>
    admin
      .from("google_ads_campaign_daily")
      .select(REPORT_COLUMNS, withCount ? { count: "exact" } : undefined)
      .eq("owner_id", ownerId)
      .in("customer_id", customerIds)
      .gte("date", start)
      .lte("date", end)
      .order("customer_id")
      .order("date")
      .order("campaign_id")
      .range(from, to);

  const first = await page(0, 999, true);
  check(first.error);
  const rows = (first.data ?? []) as AdsStoredRow[];
  const total = first.count ?? rows.length;
  if (total > MAX_REPORT_ROWS) throw new AdsReportTooLargeError();
  const size = rows.length;
  if (!size || size >= total) return rows;
  const offsets: number[] = [];
  for (let from = size; from < total; from += size) offsets.push(from);
  for (let i = 0; i < offsets.length; i += 4) {
    const pages = await Promise.all(offsets.slice(i, i + 4).map((from) => page(from, from + size - 1)));
    for (const p of pages) {
      check(p.error);
      rows.push(...((p.data ?? []) as AdsStoredRow[]));
    }
  }
  return rows;
}

// ---------- API call log (the daily operation limit) ----------

export async function callsInLast24h(now = Date.now()): Promise<number> {
  const admin = createAdminClient();
  const { count, error } = await admin
    .from("google_ads_api_calls")
    .select("id", { count: "exact", head: true })
    .gte("at", new Date(now - 86_400_000).toISOString());
  check(error);
  return count ?? 0;
}

// One row per request to Google Ads. Never tokens: just what was called,
// for whom, and how it went.
export async function logAdsCall(entry: {
  kind: string;
  ownerId?: string | null;
  customerId?: string | null;
  httpStatus: number;
  errorCode: string | null;
  requestId: string | null;
}): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.from("google_ads_api_calls").insert({
    kind: entry.kind,
    owner_id: entry.ownerId ?? null,
    customer_id: entry.customerId ?? null,
    http_status: entry.httpStatus,
    error_code: entry.errorCode?.slice(0, 120) ?? null,
    request_id: entry.requestId?.slice(0, 120) ?? null,
  });
  if (error) console.error("google_ads_api_calls insert:", error.message);
}

// Deletes request log rows older than 30 days; returns how many went.
export async function pruneAdsCalls(now = Date.now()): Promise<number> {
  const admin = createAdminClient();
  const { count, error } = await admin.from("google_ads_api_calls").delete({ count: "exact" }).lt("at", adsCallsCutoff(now));
  check(error);
  return count ?? 0;
}
