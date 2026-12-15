// What Campaign Performance and a campaign plan's Results tab read: the
// client's GA4 property with a token and its bot filter, and the synced
// Google Ads rows of its linked accounts in one currency (never a Google Ads
// request). Server-only.
import type { ResultsState } from "@/lib/content";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { ga4FailureMessage } from "@/lib/ga4-api";
import { parsePageFilters, type PageFilters } from "@/lib/ga4-filters";
import { applyBotFilter } from "@/lib/bot-filter";
import { addDays } from "@/lib/dates";
import { formatCustomerId } from "@/lib/google-ads-core";
import {
  AdsReportTooLargeError,
  AdsSetupError,
  AudiencesTooLargeError,
  audienceRows,
  hasAudienceColumns,
  linkedAccounts,
  reportRows,
  userLists,
} from "@/lib/google-ads-store";
import { adsAudienceRows, type AdsAudiencesState } from "@/lib/ads-audiences";
import { buildAdsReport, pickScope, scopeCoverage, type AdsStoredRow } from "@/lib/google-ads-report";
import type { AdsStatus } from "@/lib/campaign-performance";

export type Range = { startDate: string; endDate: string };
export type Ga4Access = { propertyId: string; token: string; filters: PageFilters };

// The client's GA4 property and a token, with its bot filter; or why not.
export async function ga4Access(ownerId: string, slug: string): Promise<Ga4Access | ResultsState> {
  const conn = await getGa4Connection(ownerId, slug).catch(() => null);
  if (!conn?.refresh_token) return { state: "not_connected" };
  if (!conn.property_id) return { state: "no_property" };
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch {
    return { state: "error", message: "Google auth expired. Reconnect Google Analytics." };
  }
  const filters = parsePageFilters(new URLSearchParams());
  await applyBotFilter(filters, ownerId, slug);
  return { propertyId: conn.property_id, token, filters };
}

// A GA4 read that failed, as the page says it (a stopped request is passed on).
export function ga4Failed(err: unknown, signal: AbortSignal, label: string): ResultsState {
  if (signal.aborted) throw err;
  console.error(`${label}: GA4 failed:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return { state: "error", message: ga4FailureMessage(err) };
}

export type AdsData = {
  status: AdsStatus;
  rows: AdsStoredRow[];
  dataStart: string | null;
  // The accounts' time zones, for the client's last complete day.
  timeZones: string[];
};

// The synced rows summed per campaign and day for the dates (no previous
// period: an empty one).
export function adsReport(ads: Pick<AdsData, "rows" | "dataStart">, range: Range) {
  return buildAdsReport(ads.rows, {
    start: range.startDate,
    end: range.endDate,
    prevStart: range.startDate,
    prevEnd: addDays(range.startDate, -1),
    dataStart: ads.dataStart,
  });
}

// The client's linked accounts in one currency (the one asked for when some
// accounts use it, else the one most of them use: totals never add up
// currencies), and their synced daily rows from the later of the range start
// and the first day all of them have.
export async function readAds(ownerId: string, clientId: string, range: Range, label: string, currency: string | null = null): Promise<AdsData> {
  const without = (status: AdsStatus, timeZones: string[] = []): AdsData => ({ status, rows: [], dataStart: null, timeZones });
  try {
    const linked = await linkedAccounts(ownerId, clientId);
    if (!linked.length) return without({ state: "none" });
    const timeZones = linked.flatMap((a) => (a.time_zone ? [a.time_zone] : []));
    const scope = pickScope(
      linked.map((a) => ({ customerId: a.customer_id, currencyCode: a.currency_code })),
      { currency }
    );
    const inScope = linked.filter((a) => scope.customerIds.includes(a.customer_id));
    const synced = inScope.filter((a) => a.backfilled_at);
    if (!synced.length) return without({ state: "waiting" }, timeZones);
    const { dataStart, dataEnd, updatedAt } = scopeCoverage(
      synced.map((a) => ({ timeZone: a.time_zone, backfilledAt: a.backfilled_at, lastSyncedAt: a.last_synced_at }))
    );
    const from = dataStart && dataStart > range.startDate ? dataStart : range.startDate;
    const rows = from <= range.endDate ? await reportRows(ownerId, synced.map((a) => a.customer_id), from, range.endDate) : [];
    return {
      status: {
        state: "ok",
        currency: scope.currency || null,
        dataStart,
        dataEnd,
        updatedAt,
        accounts: synced.map((a) => ({ customerId: a.customer_id, name: a.name || formatCustomerId(a.customer_id) })),
        waiting: inScope.length - synced.length,
        otherCurrency: linked.length - inScope.length,
      },
      rows,
      dataStart,
      timeZones,
    };
  } catch (e) {
    if (e instanceof AdsSetupError) return without({ state: "setup" });
    if (e instanceof AdsReportTooLargeError) {
      return without({ state: "error", message: "These dates have too much Google Ads data to show at once. Pick a shorter range." });
    }
    console.error(`${label}: Google Ads data skipped:`, e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return without({ state: "error", message: "Google Ads data couldn't load. Try again later." });
  }
}

// Google Ads audience results for the Audiences page: the synced rows only
// (never a Google Ads request), for the linked accounts in the currency most
// of them use, over the days every one of them has audience results for.
export async function readAdsAudiences(ownerId: string, clientId: string, range: Range): Promise<AdsAudiencesState> {
  try {
    const linked = await linkedAccounts(ownerId, clientId);
    if (!linked.length) return { state: "none" };
    if (!hasAudienceColumns(linked[0])) return { state: "setup" };
    const scope = pickScope(linked.map((a) => ({ customerId: a.customer_id, currencyCode: a.currency_code })), { currency: null });
    const inScope = linked.filter((a) => scope.customerIds.includes(a.customer_id));
    const synced = inScope.filter((a) => a.audiences_backfilled_at);
    if (!synced.length) return { state: "waiting" };
    const { dataStart, dataEnd } = scopeCoverage(
      synced.map((a) => ({ timeZone: a.time_zone, backfilledAt: a.audiences_backfilled_at ?? null, lastSyncedAt: a.audiences_synced_at ?? null }))
    );
    const from = dataStart && dataStart > range.startDate ? dataStart : range.startDate;
    const to = dataEnd && dataEnd < range.endDate ? dataEnd : range.endDate;
    const ids = synced.map((a) => a.customer_id);
    const [rows, lists] = await Promise.all([from <= to ? audienceRows(ownerId, ids, from, to) : [], userLists(ownerId, ids)]);
    return {
      state: "ok",
      currency: scope.currency || null,
      dataStart,
      dataEnd,
      accounts: synced.length,
      otherCurrency: linked.length - inScope.length,
      adGrants: synced.some((a) => a.ad_grants),
      audiences: adsAudienceRows(rows, ["ad_group", "campaign"]),
      age: adsAudienceRows(rows, ["age"]),
      gender: adsAudienceRows(rows, ["gender"]),
      lists: lists.map((l) => ({ name: l.name, type: l.list_type, size: l.size_search ?? l.size_display })),
    };
  } catch (e) {
    if (e instanceof AdsSetupError) return { state: "setup" };
    if (e instanceof AudiencesTooLargeError) return { state: "error", message: e.message };
    console.error("Audiences: Google Ads data skipped:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return { state: "error", message: "Google Ads audience data couldn't load. Try again later." };
  }
}
