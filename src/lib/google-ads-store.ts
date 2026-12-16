// Google Ads tables (migrations 20261005_google_ads.sql,
// 20261009_google_ads_search_terms.sql, 20261010_media_library.sql, 20261216_ad_grants.sql,
// 20261217_ad_grants_structure.sql, 20261218_ad_grants_checklist.sql and 20261220_ads_audiences.sql).
// Server-only: every read and write goes through the service role. updated_at
// has no trigger, so every write that changes a row sets it here.
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, todayUtc } from "@/lib/dates";
import {
  IMAGE_PART_CHANNELS,
  adsCallsCutoff,
  type DailyRow,
  type ImageCatalogRow,
  type ImageDailyRow,
  type ImageLinkRow,
  type ImageSource,
  type NegativeMatch,
  type SearchTermRow,
} from "@/lib/google-ads-core";
import type { AdsStoredRow } from "@/lib/google-ads-report";
import type { AuditSnapshot, FixKind } from "@/lib/campaign-audit";
import type { StoredImage, StoredImageDaily, StoredImageLink } from "@/lib/media-library";
import { containsPhrase, type Negative, type StoredTermRow } from "@/lib/search-term-waste";
import type { StructureSnapshot } from "@/lib/ad-grants-structure";
import type { ChecklistTick } from "@/lib/ad-grants";
import type { AudienceDailyRow, AudiencePart, StoredAudienceRow, UserListRow } from "@/lib/ads-audiences";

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
  // The search-term sync (20261009 migration; absent before it runs).
  terms_backfilled_at?: string | null;
  terms_deep_synced_at?: string | null;
  terms_synced_at?: string | null;
  terms_error?: string | null;
  // The image sync (20261010 migration; absent before it runs).
  images_backfilled_at?: string | null;
  images_deep_synced_at?: string | null;
  images_synced_at?: string | null;
  images_error?: string | null;
  // A Google Ad Grants account (20261216 migration; absent before it runs).
  ad_grants?: boolean;
  // The audience sync (20261220 migration; absent before it runs).
  audiences_backfilled_at?: string | null;
  audiences_deep_synced_at?: string | null;
  audiences_synced_at?: string | null;
  audiences_error?: string | null;
};

// Rows are read with select *, so the search-term columns are present exactly
// when the 20261009 migration has run.
export function hasTermsColumns(a: AdsAccountRow): boolean {
  return "terms_backfilled_at" in a;
}

// An Ads account picked on the setup page, as the picker listed it.
export type LinkInput = {
  customerId: string;
  loginCustomerId: string | null;
  name: string;
  currencyCode: string | null;
  timeZone: string | null;
};

export const ADS_MIGRATION = "20261005_google_ads.sql";
export const TERMS_MIGRATION = "20261009_google_ads_search_terms.sql";
export const GRANTS_MIGRATION = "20261216_ad_grants.sql";

// The Google Ads tables don't exist yet: the migration hasn't been run.
export class AdsSetupError extends Error {
  constructor(readonly migration: string = ADS_MIGRATION) {
    super(`Google Ads tables are missing. Run supabase/migrations/${migration} in Supabase.`);
    this.name = "AdsSetupError";
  }
}

function check(error: { code?: string } | null, migration = ADS_MIGRATION): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new AdsSetupError(migration);
  throw error;
}

// The replace functions below write the fresh rows first, each stamped with
// this run's updated_at, and only then delete the rows in their scope that the
// run didn't write. A run cut off midway (a timeout, a failed write) keeps the
// earlier rows instead of leaving days with none, which would read as spending
// that stopped.
async function upsertInChunks(table: string, rows: object[], onConflict: string, migration?: string): Promise<void> {
  const admin = createAdminClient();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from(table).upsert(rows.slice(i, i + 500), { onConflict });
    check(error, migration);
  }
}

type Page = { data: unknown[] | null; error: { code?: string } | null; count?: number | null };

// Every row of a query, page by page (Supabase returns a limited number of
// rows per request): the first page with its count, then the rest a few at a
// time. `page` must order the rows the same way on every call.
async function readAllPages<T>(
  page: (from: number, to: number, withCount: boolean) => PromiseLike<Page>,
  max: number,
  tooLarge: () => Error,
  migration = ADS_MIGRATION
): Promise<T[]> {
  const first = await page(0, 999, true);
  check(first.error, migration);
  const rows = (first.data ?? []) as T[];
  const total = first.count ?? rows.length;
  if (total > max) throw tooLarge();
  const size = rows.length;
  if (!size || size >= total) return rows;
  const offsets: number[] = [];
  for (let from = size; from < total; from += size) offsets.push(from);
  for (let i = 0; i < offsets.length; i += 4) {
    const pages = await Promise.all(offsets.slice(i, i + 4).map((from) => page(from, from + size - 1, false)));
    for (const p of pages) {
      check(p.error, migration);
      rows.push(...((p.data ?? []) as T[]));
    }
  }
  return rows;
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

// Marks an account as a Google Ad Grants account, or not. Only the app's own
// row changes: nothing is sent to Google Ads.
export async function setAdGrants(ownerId: string, customerId: string, on: boolean): Promise<void> {
  const { error } = await createAdminClient()
    .from("google_ads_accounts")
    .update({ ad_grants: on, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId);
  check(error, GRANTS_MIGRATION);
}

// Replaces an account's days in [start, end] with freshly pulled rows, so
// late conversion changes (and deleted rows) come through exactly.
export async function replaceDailyRows(ownerId: string, customerId: string, start: string, end: string, rows: DailyRow[]): Promise<void> {
  const at = new Date().toISOString();
  await upsertInChunks(
    "google_ads_campaign_daily",
    rows.map((r) => ({ ...r, owner_id: ownerId, customer_id: customerId, updated_at: at })),
    "owner_id,customer_id,date,campaign_id"
  );
  const { error } = await createAdminClient()
    .from("google_ads_campaign_daily")
    .delete()
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .gte("date", start)
    .lte("date", end)
    .lt("updated_at", at);
  check(error);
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
  return readAllPages<AdsStoredRow>(
    (from, to, withCount) =>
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
        .range(from, to),
    MAX_REPORT_ROWS,
    () => new AdsReportTooLargeError()
  );
}

// ---------- Search terms (the Search Terms page) ----------

// Days kept: the nightly cron deletes older ones (the first sync pulls 90).
export const TERMS_RETENTION_DAYS = 120;
// A big account can have thousands of search terms a day.
export const MAX_TERM_ROWS = 150_000;

// Which parts of the search-term sync an account needs, from the campaigns
// that got clicks in the window: Search and Shopping (search_term_view) and
// Performance Max (campaign_search_term_view). Saves a Google Ads request for
// each part an account doesn't use.
export async function termParts(ownerId: string, customerId: string, start: string, end: string): Promise<{ search: boolean; pmax: boolean }> {
  const admin = createAdminClient();
  const has = async (types: string[]) => {
    const { data, error } = await admin
      .from("google_ads_campaign_daily")
      .select("campaign_id")
      .eq("owner_id", ownerId)
      .eq("customer_id", customerId)
      .in("channel_type", types)
      .gte("date", start)
      .lte("date", end)
      .gt("clicks", 0)
      .limit(1);
    check(error);
    return (data ?? []).length > 0;
  };
  const [search, pmax] = await Promise.all([has(["SEARCH", "SHOPPING"]), has(["PERFORMANCE_MAX"])]);
  return { search, pmax };
}

// Replaces one part of an account's search terms for the days in [start, end]:
// "search" rows always have an ad group, Performance Max ("pmax") rows don't,
// so a part that failed to load keeps its earlier rows.
export async function replaceSearchTermRows(
  ownerId: string,
  customerId: string,
  start: string,
  end: string,
  part: "search" | "pmax",
  rows: SearchTermRow[]
): Promise<void> {
  const at = new Date().toISOString();
  await upsertInChunks(
    "google_ads_search_terms",
    rows
      .filter((r) => (part === "pmax") === (r.ad_group_id === ""))
      .map((r) => ({ ...r, owner_id: ownerId, customer_id: customerId, updated_at: at })),
    "owner_id,customer_id,date,campaign_id,ad_group_id,search_term,match_type",
    TERMS_MIGRATION
  );
  const del = createAdminClient()
    .from("google_ads_search_terms")
    .delete()
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .gte("date", start)
    .lte("date", end)
    .lt("updated_at", at);
  const { error } = await (part === "pmax" ? del.eq("ad_group_id", "") : del.neq("ad_group_id", ""));
  check(error, TERMS_MIGRATION);
}

const TERM_COLUMNS =
  "customer_id, date, campaign_id, campaign_name, channel_type, ad_group_id, search_term, match_type, term_status, cost_micros, impressions, clicks, conversions, conversions_value";

export class TermsTooLargeError extends Error {
  constructor() {
    super("This range has too many search terms to show at once. Pick a shorter range or one account.");
    this.name = "TermsTooLargeError";
  }
}

// Daily search-term rows of some of an owner's accounts in [start, end].
export async function searchTermRows(ownerId: string, customerIds: string[], start: string, end: string): Promise<StoredTermRow[]> {
  if (!customerIds.length || start > end) return [];
  const admin = createAdminClient();
  return readAllPages<StoredTermRow>(
    (from, to, withCount) =>
      admin
        .from("google_ads_search_terms")
        .select(TERM_COLUMNS, withCount ? { count: "exact" } : undefined)
        .eq("owner_id", ownerId)
        .in("customer_id", customerIds)
        .gte("date", start)
        .lte("date", end)
        .order("customer_id")
        .order("date")
        .order("campaign_id")
        .order("ad_group_id")
        .order("search_term")
        .order("match_type")
        .range(from, to),
    MAX_TERM_ROWS,
    () => new TermsTooLargeError(),
    TERMS_MIGRATION
  );
}

// Which of an account's campaigns have search terms in the kept days that the
// negative keyword would block: the term itself when exact, else terms with
// the phrase in them. Pause only ever targets what the page showed.
export async function termCampaigns(
  ownerId: string,
  customerId: string,
  campaignIds: string[],
  keyword: string,
  exact: boolean
): Promise<{ campaignId: string; campaignName: string; channelType: string | null; terms: string[] }[]> {
  const admin = createAdminClient();
  const since = addDays(todayUtc(), -TERMS_RETENTION_DAYS);
  const escaped = keyword.replace(/[\\%_]/g, (c) => `\\${c}`);
  const found = await Promise.all(
    campaignIds.map(async (campaignId) => {
      const q = admin
        .from("google_ads_search_terms")
        .select("campaign_name, channel_type, search_term")
        .eq("owner_id", ownerId)
        .eq("customer_id", customerId)
        .eq("campaign_id", campaignId)
        .gte("date", since)
        .order("date", { ascending: false })
        .limit(1000);
      const { data, error } = await (exact ? q.eq("search_term", keyword) : q.like("search_term", `%${escaped}%`));
      check(error, TERMS_MIGRATION);
      const rows = ((data ?? []) as { campaign_name: string; channel_type: string | null; search_term: string }[]).filter(
        (r) => exact || containsPhrase(r.search_term, keyword)
      );
      if (!rows.length) return null;
      return {
        campaignId,
        campaignName: rows[0].campaign_name,
        channelType: rows[0].channel_type,
        terms: [...new Set(rows.map((r) => r.search_term))],
      };
    })
  );
  return found.filter((c) => c !== null);
}

// Deletes search-term days older than TERMS_RETENTION_DAYS; returns how many rows went.
export async function pruneSearchTerms(now = new Date()): Promise<number> {
  const admin = createAdminClient();
  const cutoff = addDays(todayUtc(now), -TERMS_RETENTION_DAYS);
  const { count, error } = await admin.from("google_ads_search_terms").delete({ count: "exact" }).lt("date", cutoff);
  check(error, TERMS_MIGRATION);
  return count ?? 0;
}

// ---------- Images (the Media Library) ----------

export const IMAGES_MIGRATION = "20261010_media_library.sql";
// Days of image results kept: the nightly cron deletes older ones.
export const IMAGES_RETENTION_DAYS = 120;
// Far more than a client's accounts normally hold for any range.
export const MAX_IMAGE_ROWS = 300_000;
const MAX_IMAGE_LIST_ROWS = 100_000;

// Rows are read with select *, so the image columns are present exactly when
// the 20261010 migration has run.
export function hasImageColumns(a: AdsAccountRow): boolean {
  return "images_backfilled_at" in a;
}

export class ImagesTooLargeError extends Error {
  constructor() {
    super("This range has too many image results to show at once. Pick a shorter range.");
    this.name = "ImagesTooLargeError";
  }
}

// The campaign types (of IMAGE_PART_CHANNELS) with impressions in [start, end].
export async function imageChannels(ownerId: string, customerId: string, start: string, end: string): Promise<Set<string>> {
  const admin = createAdminClient();
  const found = await Promise.all(
    IMAGE_PART_CHANNELS.map(async (type) => {
      const { data, error } = await admin
        .from("google_ads_campaign_daily")
        .select("campaign_id")
        .eq("owner_id", ownerId)
        .eq("customer_id", customerId)
        .eq("channel_type", type)
        .gte("date", start)
        .lte("date", end)
        .gt("impressions", 0)
        .limit(1);
      check(error);
      return (data ?? []).length > 0 ? type : null;
    })
  );
  return new Set(found.filter((t): t is (typeof IMAGE_PART_CHANNELS)[number] => t !== null));
}

// Saves an account's image library. When Google listed all of it (fewer than
// the cap), images it no longer lists are deleted: every saved row gets this
// run's updated_at, so older ones weren't listed.
export async function saveImageCatalog(ownerId: string, customerId: string, rows: ImageCatalogRow[], complete: boolean): Promise<void> {
  const admin = createAdminClient();
  const at = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, owner_id: ownerId, customer_id: customerId, updated_at: at }));
    const { error } = await admin.from("google_ads_images").upsert(chunk, { onConflict: "owner_id,customer_id,asset_id" });
    check(error, IMAGES_MIGRATION);
  }
  if (!complete) return;
  const { error } = await admin.from("google_ads_images").delete().eq("owner_id", ownerId).eq("customer_id", customerId).lt("updated_at", at);
  check(error, IMAGES_MIGRATION);
}

// Replaces where an account's images are set up, for one source.
export async function replaceImageLinks(ownerId: string, customerId: string, source: "pmax" | "display", rows: ImageLinkRow[]): Promise<void> {
  const at = new Date().toISOString();
  await upsertInChunks(
    "google_ads_image_links",
    rows.filter((r) => r.source === source).map((r) => ({ ...r, owner_id: ownerId, customer_id: customerId, updated_at: at })),
    "owner_id,customer_id,asset_id,source,campaign_id,group_id,ad_id,field_type",
    IMAGES_MIGRATION
  );
  const { error } = await createAdminClient()
    .from("google_ads_image_links")
    .delete()
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .eq("source", source)
    .lt("updated_at", at);
  check(error, IMAGES_MIGRATION);
}

// Replaces one source's image results for the days in [start, end], so a
// source that failed to load keeps its earlier rows.
export async function replaceImageDaily(
  ownerId: string,
  customerId: string,
  start: string,
  end: string,
  source: ImageSource,
  rows: ImageDailyRow[]
): Promise<void> {
  const at = new Date().toISOString();
  await upsertInChunks(
    "google_ads_image_daily",
    rows.filter((r) => r.source === source).map((r) => ({ ...r, owner_id: ownerId, customer_id: customerId, updated_at: at })),
    "owner_id,customer_id,date,asset_id,source,campaign_id,field_type",
    IMAGES_MIGRATION
  );
  const { error } = await createAdminClient()
    .from("google_ads_image_daily")
    .delete()
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .eq("source", source)
    .gte("date", start)
    .lte("date", end)
    .lt("updated_at", at);
  check(error, IMAGES_MIGRATION);
}

const IMAGE_COLUMNS =
  "customer_id, asset_id, name, url, width, height, file_size, mime_type, source, approval_status, review_status, first_seen_at";
const IMAGE_LINK_COLUMNS = "customer_id, asset_id, source, campaign_id, group_id, ad_id, field_type, campaign_name, group_name, status";
const IMAGE_DAILY_COLUMNS =
  "customer_id, date, asset_id, source, campaign_id, field_type, campaign_name, channel_type, impressions, clicks, cost_micros, conversions, conversions_value";

// The image libraries of some of an owner's accounts.
export async function imageCatalogRows(ownerId: string, customerIds: string[]): Promise<StoredImage[]> {
  if (!customerIds.length) return [];
  const admin = createAdminClient();
  return readAllPages<StoredImage>(
    (from, to, withCount) =>
      admin
        .from("google_ads_images")
        .select(IMAGE_COLUMNS, withCount ? { count: "exact" } : undefined)
        .eq("owner_id", ownerId)
        .in("customer_id", customerIds)
        .order("customer_id")
        .order("asset_id")
        .range(from, to),
    MAX_IMAGE_LIST_ROWS,
    () => new ImagesTooLargeError(),
    IMAGES_MIGRATION
  );
}

// Where the images of some of an owner's accounts are set up.
export async function imageLinkRows(ownerId: string, customerIds: string[]): Promise<StoredImageLink[]> {
  if (!customerIds.length) return [];
  const admin = createAdminClient();
  return readAllPages<StoredImageLink>(
    (from, to, withCount) =>
      admin
        .from("google_ads_image_links")
        .select(IMAGE_LINK_COLUMNS, withCount ? { count: "exact" } : undefined)
        .eq("owner_id", ownerId)
        .in("customer_id", customerIds)
        .order("customer_id")
        .order("asset_id")
        .order("source")
        .order("campaign_id")
        .order("group_id")
        .order("ad_id")
        .order("field_type")
        .range(from, to),
    MAX_IMAGE_LIST_ROWS,
    () => new ImagesTooLargeError(),
    IMAGES_MIGRATION
  );
}

// Daily image results of some of an owner's accounts in [start, end].
export async function imageDailyRows(ownerId: string, customerIds: string[], start: string, end: string): Promise<StoredImageDaily[]> {
  if (!customerIds.length || start > end) return [];
  const admin = createAdminClient();
  return readAllPages<StoredImageDaily>(
    (from, to, withCount) =>
      admin
        .from("google_ads_image_daily")
        .select(IMAGE_DAILY_COLUMNS, withCount ? { count: "exact" } : undefined)
        .eq("owner_id", ownerId)
        .in("customer_id", customerIds)
        .gte("date", start)
        .lte("date", end)
        .order("customer_id")
        .order("date")
        .order("asset_id")
        .order("source")
        .order("campaign_id")
        .order("field_type")
        .range(from, to),
    MAX_IMAGE_ROWS,
    () => new ImagesTooLargeError(),
    IMAGES_MIGRATION
  );
}

export type ImageId = { customerId: string; assetId: string };

const idKey = (customerId: string, assetId: string) => `${customerId}:${assetId}`;

// Some images' library rows (an Impact Test's images).
export async function imagesByIds(ownerId: string, ids: ImageId[]): Promise<StoredImage[]> {
  if (!ids.length) return [];
  const { data, error } = await createAdminClient()
    .from("google_ads_images")
    .select(IMAGE_COLUMNS)
    .eq("owner_id", ownerId)
    .in("customer_id", [...new Set(ids.map((i) => i.customerId))])
    .in("asset_id", [...new Set(ids.map((i) => i.assetId))]);
  check(error, IMAGES_MIGRATION);
  const wanted = new Set(ids.map((i) => idKey(i.customerId, i.assetId)));
  return ((data ?? []) as StoredImage[]).filter((r) => wanted.has(idKey(r.customer_id, r.asset_id)));
}

// Some images' daily results in [start, end].
export async function imageDailyFor(ownerId: string, ids: ImageId[], start: string, end: string): Promise<StoredImageDaily[]> {
  if (!ids.length || start > end) return [];
  const admin = createAdminClient();
  const rows = await readAllPages<StoredImageDaily>(
    (from, to, withCount) =>
      admin
        .from("google_ads_image_daily")
        .select(IMAGE_DAILY_COLUMNS, withCount ? { count: "exact" } : undefined)
        .eq("owner_id", ownerId)
        .in("customer_id", [...new Set(ids.map((i) => i.customerId))])
        .in("asset_id", [...new Set(ids.map((i) => i.assetId))])
        .gte("date", start)
        .lte("date", end)
        .order("customer_id")
        .order("date")
        .order("asset_id")
        .order("source")
        .order("campaign_id")
        .order("field_type")
        .range(from, to),
    MAX_IMAGE_ROWS,
    () => new ImagesTooLargeError(),
    IMAGES_MIGRATION
  );
  const wanted = new Set(ids.map((i) => idKey(i.customerId, i.assetId)));
  return rows.filter((r) => wanted.has(idKey(r.customer_id, r.asset_id)));
}

// Deletes image result days older than IMAGES_RETENTION_DAYS; returns how many rows went.
export async function pruneImageDaily(now = new Date()): Promise<number> {
  const admin = createAdminClient();
  const cutoff = addDays(todayUtc(now), -IMAGES_RETENTION_DAYS);
  const { count, error } = await admin.from("google_ads_image_daily").delete({ count: "exact" }).lt("date", cutoff);
  check(error, IMAGES_MIGRATION);
  return count ?? 0;
}

// ---------- Negative keywords added from the Search Terms page ----------

export type NegativeRow = {
  id: string;
  owner_id: string;
  client_id: string | null;
  customer_id: string;
  campaign_id: string;
  campaign_name: string | null;
  keyword: string;
  match_type: NegativeMatch;
  source: "term" | "pattern";
  resource_name: string | null;
  // active: added by the app; existing: already in Google Ads (nothing added);
  // removed: undone.
  status: "active" | "existing" | "removed";
  added_by: string | null;
  added_at: string;
  removed_by: string | null;
  removed_at: string | null;
};

// As the page gets it.
export function toNegative(n: NegativeRow): Negative {
  return {
    id: n.id,
    customerId: n.customer_id,
    campaignId: n.campaign_id,
    campaignName: n.campaign_name,
    keyword: n.keyword,
    matchType: n.match_type,
    source: n.source,
    status: n.status === "existing" ? "existing" : "active",
    addedBy: n.added_by,
    addedAt: n.added_at,
  };
}

const NEGATIVE_COLUMNS =
  "id, owner_id, client_id, customer_id, campaign_id, campaign_name, keyword, match_type, source, resource_name, status, added_by, added_at, removed_by, removed_at";

// The negatives in place (active or existing) in some of an owner's accounts.
export async function liveNegatives(ownerId: string, customerIds: string[]): Promise<NegativeRow[]> {
  if (!customerIds.length) return [];
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("google_ads_negatives")
    .select(NEGATIVE_COLUMNS)
    .eq("owner_id", ownerId)
    .in("customer_id", customerIds)
    .neq("status", "removed")
    .order("added_at", { ascending: false })
    .limit(5000);
  check(error, TERMS_MIGRATION);
  return (data ?? []) as NegativeRow[];
}

export async function getNegatives(ownerId: string, ids: string[]): Promise<NegativeRow[]> {
  if (!ids.length) return [];
  const admin = createAdminClient();
  const { data, error } = await admin.from("google_ads_negatives").select(NEGATIVE_COLUMNS).eq("owner_id", ownerId).in("id", ids);
  check(error, TERMS_MIGRATION);
  return (data ?? []) as NegativeRow[];
}

// Records a negative in place. Null when the same one is already recorded as
// in place (two clicks at once: the unique index keeps one).
export async function insertNegative(row: {
  owner_id: string;
  client_id: string | null;
  customer_id: string;
  campaign_id: string;
  campaign_name: string | null;
  keyword: string;
  match_type: NegativeMatch;
  source: "term" | "pattern";
  resource_name: string | null;
  status: "active" | "existing";
  added_by: string;
}): Promise<NegativeRow | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("google_ads_negatives").insert(row).select(NEGATIVE_COLUMNS).single();
  if (error?.code === "23505") return null;
  check(error, TERMS_MIGRATION);
  return data as NegativeRow;
}

export async function updateNegative(
  ownerId: string,
  id: string,
  fields: Partial<Pick<NegativeRow, "status" | "resource_name" | "removed_by" | "removed_at" | "source" | "added_by" | "added_at">>
): Promise<NegativeRow | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("google_ads_negatives")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("id", id)
    .select(NEGATIVE_COLUMNS)
    .maybeSingle();
  check(error, TERMS_MIGRATION);
  return (data as NegativeRow | null) ?? null;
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

// ---------- Ad Grants structure (20261217 migration) ----------

export const STRUCTURE_MIGRATION = "20261217_ad_grants_structure.sql";

export type GrantStructureRow = { snapshot: StructureSnapshot | null; read_at: string | null; error: string | null };

// The last structure read of an Ad Grants account; null before the first.
export async function grantStructure(ownerId: string, customerId: string): Promise<GrantStructureRow | null> {
  const { data, error } = await createAdminClient()
    .from("google_ads_grant_structure")
    .select("snapshot, read_at, error")
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .maybeSingle();
  check(error, STRUCTURE_MIGRATION);
  return (data as GrantStructureRow | null) ?? null;
}

// Saves a fresh snapshot, or only the error of a read that failed (the last
// good snapshot stays).
export async function saveGrantStructure(
  ownerId: string,
  customerId: string,
  r: { snapshot: StructureSnapshot; at: string } | { error: string }
): Promise<void> {
  const now = new Date().toISOString();
  const fields = "snapshot" in r ? { snapshot: r.snapshot, read_at: r.at, error: null } : { error: r.error };
  const { error } = await createAdminClient()
    .from("google_ads_grant_structure")
    .upsert({ owner_id: ownerId, customer_id: customerId, ...fields, updated_at: now }, { onConflict: "owner_id,customer_id" });
  check(error, STRUCTURE_MIGRATION);
}

// ---------- Campaign Audit (20261221 migration) ----------

export const AUDIT_MIGRATION = "20261221_campaign_audit.sql";

export type AuditRow = { snapshot: AuditSnapshot | null; read_at: string | null; error: string | null };

// The last audit read of an account; null before the first.
export async function auditSnapshotRow(ownerId: string, customerId: string): Promise<AuditRow | null> {
  const { data, error } = await createAdminClient()
    .from("google_ads_audit")
    .select("snapshot, read_at, error")
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .maybeSingle();
  check(error, AUDIT_MIGRATION);
  return (data as AuditRow | null) ?? null;
}

// Saves a fresh snapshot, or only the error of a read that failed (the last
// good snapshot stays).
export async function saveAuditSnapshot(
  ownerId: string,
  customerId: string,
  r: { snapshot: AuditSnapshot; at: string } | { error: string }
): Promise<void> {
  const now = new Date().toISOString();
  const fields = "snapshot" in r ? { snapshot: r.snapshot, read_at: r.at, error: null } : { error: r.error };
  const { error } = await createAdminClient()
    .from("google_ads_audit")
    .upsert({ owner_id: ownerId, customer_id: customerId, ...fields, updated_at: now }, { onConflict: "owner_id,customer_id" });
  check(error, AUDIT_MIGRATION);
}

// ---------- Campaign Audit fixes (20261222 migration) ----------

export const AUDIT_FIX_MIGRATION = "20261222_campaign_audit_fixes.sql";

export type AuditFixRow = {
  id: string;
  customer_id: string;
  campaign_id: string;
  campaign_name: string | null;
  kind: FixKind;
  from_value: string;
  to_value: string;
  status: "applied" | "undone";
  applied_by_email: string | null;
  applied_at: string;
  undone_by_email: string | null;
  undone_at: string | null;
};

const FIX_COLUMNS =
  "id, customer_id, campaign_id, campaign_name, kind, from_value, to_value, status, applied_by_email, applied_at, undone_by_email, undone_at";

// The newest changes made from the Campaign Audit on an account.
export async function auditFixes(ownerId: string, customerId: string, limit = 100): Promise<AuditFixRow[]> {
  const { data, error } = await createAdminClient()
    .from("google_ads_audit_fixes")
    .select(FIX_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .order("applied_at", { ascending: false })
    .limit(limit);
  check(error, AUDIT_FIX_MIGRATION);
  return (data ?? []) as AuditFixRow[];
}

export async function auditFix(ownerId: string, id: string): Promise<AuditFixRow | null> {
  const { data, error } = await createAdminClient().from("google_ads_audit_fixes").select(FIX_COLUMNS).eq("owner_id", ownerId).eq("id", id).maybeSingle();
  check(error, AUDIT_FIX_MIGRATION);
  return (data as AuditFixRow | null) ?? null;
}

export async function insertAuditFix(row: {
  owner_id: string;
  customer_id: string;
  campaign_id: string;
  campaign_name: string;
  kind: FixKind;
  from_value: string;
  to_value: string;
  applied_by: string;
  applied_by_email: string | null;
}): Promise<void> {
  const { error } = await createAdminClient().from("google_ads_audit_fixes").insert(row);
  check(error, AUDIT_FIX_MIGRATION);
}

export async function markAuditFixUndone(ownerId: string, id: string, email: string | null): Promise<void> {
  const { error } = await createAdminClient()
    .from("google_ads_audit_fixes")
    .update({ status: "undone", undone_by_email: email, undone_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("id", id);
  check(error, AUDIT_FIX_MIGRATION);
}

// ---------- Ad Grants checklist (20261218 migration) ----------

export const CHECKLIST_MIGRATION = "20261218_ad_grants_checklist.sql";

// The last tick of each hand-checked rule on an Ad Grants account.
export async function grantChecklist(ownerId: string, customerId: string): Promise<ChecklistTick[]> {
  const { data, error } = await createAdminClient()
    .from("google_ads_grant_checklist")
    .select("rule, done_on, done_by_email")
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId);
  check(error, CHECKLIST_MIGRATION);
  return ((data ?? []) as { rule: ChecklistTick["rule"]; done_on: string; done_by_email: string | null }[]).map((r) => ({
    rule: r.rule,
    doneOn: String(r.done_on).slice(0, 10),
    doneBy: r.done_by_email,
  }));
}

// Ticks a rule as checked on `doneOn` (replacing the last tick).
export async function tickGrantChecklist(
  ownerId: string,
  customerId: string,
  rule: ChecklistTick["rule"],
  doneOn: string,
  by: { id: string; email: string | null }
): Promise<void> {
  const { error } = await createAdminClient()
    .from("google_ads_grant_checklist")
    .upsert(
      {
        owner_id: ownerId,
        customer_id: customerId,
        rule,
        done_on: doneOn,
        done_by: by.id,
        done_by_email: by.email,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "owner_id,customer_id,rule" }
    );
  check(error, CHECKLIST_MIGRATION);
}

// ---------- Audiences (20261220 migration) ----------

export const AUDIENCES_MIGRATION = "20261220_ads_audiences.sql";
// Days of audience results kept: the nightly cron deletes older ones.
export const AUDIENCES_RETENTION_DAYS = 120;
// Rows one Audiences report may read.
const MAX_AUDIENCE_ROWS = 200_000;

// Rows are read with select *, so the audience columns are present exactly
// when the 20261220 migration has run.
export function hasAudienceColumns(a: AdsAccountRow): boolean {
  return "audiences_backfilled_at" in a;
}

// Replaces one part's days in [start, end] with freshly pulled rows (new rows
// first, then the old ones the run didn't write).
export async function replaceAudienceDaily(
  ownerId: string,
  customerId: string,
  start: string,
  end: string,
  part: AudiencePart,
  rows: AudienceDailyRow[]
): Promise<void> {
  const at = new Date().toISOString();
  await upsertInChunks(
    "google_ads_audience_daily",
    rows.map((r) => ({ ...r, owner_id: ownerId, customer_id: customerId, updated_at: at })),
    "owner_id,customer_id,part,date,campaign_id,ad_group_id,criterion_id",
    AUDIENCES_MIGRATION
  );
  const { error } = await createAdminClient()
    .from("google_ads_audience_daily")
    .delete()
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .eq("part", part)
    .gte("date", start)
    .lte("date", end)
    .lt("updated_at", at);
  check(error, AUDIENCES_MIGRATION);
}

// Replaces an account's audience lists.
export async function saveUserLists(ownerId: string, customerId: string, lists: UserListRow[]): Promise<void> {
  const at = new Date().toISOString();
  await upsertInChunks(
    "google_ads_user_lists",
    lists.map((l) => ({ ...l, owner_id: ownerId, customer_id: customerId, updated_at: at })),
    "owner_id,customer_id,list_id",
    AUDIENCES_MIGRATION
  );
  const { error } = await createAdminClient()
    .from("google_ads_user_lists")
    .delete()
    .eq("owner_id", ownerId)
    .eq("customer_id", customerId)
    .lt("updated_at", at);
  check(error, AUDIENCES_MIGRATION);
}

export class AudiencesTooLargeError extends Error {
  constructor() {
    super("These dates have too much Google Ads audience data to show at once. Pick a shorter range.");
    this.name = "AudiencesTooLargeError";
  }
}

const AUDIENCE_COLUMNS =
  "customer_id, part, date, campaign_id, criterion_id, criterion_type, name, cost_micros, impressions, clicks, conversions, conversions_value";

export async function audienceRows(ownerId: string, customerIds: string[], start: string, end: string): Promise<StoredAudienceRow[]> {
  if (!customerIds.length || start > end) return [];
  const admin = createAdminClient();
  return readAllPages<StoredAudienceRow>(
    (from, to, withCount) =>
      admin
        .from("google_ads_audience_daily")
        .select(AUDIENCE_COLUMNS, withCount ? { count: "exact" } : undefined)
        .eq("owner_id", ownerId)
        .in("customer_id", customerIds)
        .gte("date", start)
        .lte("date", end)
        .order("customer_id")
        .order("part")
        .order("date")
        .order("campaign_id")
        .order("ad_group_id")
        .order("criterion_id")
        .range(from, to),
    MAX_AUDIENCE_ROWS,
    () => new AudiencesTooLargeError(),
    AUDIENCES_MIGRATION
  );
}

// Deletes audience result days older than AUDIENCES_RETENTION_DAYS; returns how many rows went.
export async function pruneAudienceDaily(now = new Date()): Promise<number> {
  const cutoff = addDays(todayUtc(now), -AUDIENCES_RETENTION_DAYS);
  const { count, error } = await createAdminClient().from("google_ads_audience_daily").delete({ count: "exact" }).lt("date", cutoff);
  check(error, AUDIENCES_MIGRATION);
  return count ?? 0;
}

// The audience lists of some accounts (names, types and sizes), as the last sync read them.
export async function userLists(ownerId: string, customerIds: string[]): Promise<(UserListRow & { customer_id: string })[]> {
  if (!customerIds.length) return [];
  const { data, error } = await createAdminClient()
    .from("google_ads_user_lists")
    .select("customer_id, list_id, name, list_type, status, size_search, size_display")
    .eq("owner_id", ownerId)
    .in("customer_id", customerIds)
    .order("customer_id")
    .order("list_id")
    .limit(5000);
  check(error, AUDIENCES_MIGRATION);
  return (data ?? []) as (UserListRow & { customer_id: string })[];
}
