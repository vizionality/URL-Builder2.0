import { NextResponse } from "next/server";
import type { ResultsState } from "@/lib/content";
import { contentContext } from "@/lib/content-api";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { batchRunReports, detectKeyMetric, ga4FailureMessage, runReportWithMeta, type RawRow } from "@/lib/ga4-api";
import { pageFilterExpr, parsePageFilters, type PageFilters } from "@/lib/ga4-filters";
import { applyBotFilter } from "@/lib/bot-filter";
import { addDays, daysBetween, isIsoDate } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import { formatCustomerId } from "@/lib/google-ads-core";
import { AdsReportTooLargeError, AdsSetupError, linkedAccounts, reportRows } from "@/lib/google-ads-store";
import { buildAdsReport, pickScope, scopeCoverage, type AdsStoredRow } from "@/lib/google-ads-report";
import {
  EMPTY_METRICS,
  adsByName,
  campaignKey,
  fillDays,
  mergeGa4Campaigns,
  type AdsStatus,
  type CampaignDetailResponse,
  type CampaignMetrics,
  type CampaignPerformanceResponse,
  type DayRow,
} from "@/lib/campaign-performance";

export const maxDuration = 60;

// The longest range: one campaign's daily report has a row per day.
const MAX_DAYS = 1096;
// Campaigns listed, most sessions first (GA4's totals still count the rest).
const MAX_CAMPAIGNS = 10_000;
// One campaign's spellings (GA4 keeps each case apart).
const MAX_SPELLINGS = 20;
const MAX_NAME = 500;

// Campaign Performance: GA4 sessions, engaged sessions, key events and revenue
// for each campaign (sessionCampaignName) with the client's bot filter, and
// the spend of the client's Google Ads campaigns from the synced rows (never
// a Google Ads request), which the page joins by campaign name. With
// `campaign` (repeated for each spelling of one name), that campaign's
// breakdowns instead. Computed on read, never stored. Any team member who can
// see the client; not on shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const params = new URL(req.url).searchParams;
  const startDate = params.get("startDate") ?? "";
  const endDate = params.get("endDate") ?? "";
  if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate > endDate) {
    return NextResponse.json({ error: "Invalid date range." }, { status: 400 });
  }
  if (daysBetween(startDate, endDate) >= MAX_DAYS) {
    return NextResponse.json({ error: "Pick a range of 3 years or less." }, { status: 400 });
  }
  // Spellings are matched as GA4 stores them, stray spaces included.
  const names = [...new Set(params.getAll("campaign").filter((n) => n.trim()))];
  const key = names.length ? campaignKey(names[0]) : null;
  if (names.length > MAX_SPELLINGS || names.some((n) => n.length > MAX_NAME || campaignKey(n) !== key)) {
    return NextResponse.json({ error: "Invalid campaign." }, { status: 400 });
  }
  const range = { startDate, endDate };
  const noStore = { headers: { "cache-control": "no-store" } };

  try {
    if (!key) {
      const [ga4, ads] = await Promise.all([tableGa4(me.id, client.slug, range, req.signal), readAds(me.id, client.id, range)]);
      const body: CampaignPerformanceResponse = { ...range, ...ga4, ads: ads.status, adsCampaigns: adsByName(adsReport(ads, range).campaigns) };
      return NextResponse.json(body, noStore);
    }
    const [ga4, ads] = await Promise.all([detailGa4(me.id, client.slug, range, names, req.signal), readAds(me.id, client.id, range)]);
    // This name's Google Ads campaigns, and their days.
    const mine = adsReport(ads, range).campaigns.filter((c) => campaignKey(c.name) === key);
    const ids = new Set(mine.map((c) => `${c.customerId}:${c.campaignId}`));
    const adsDays = mine.length ? adsReport({ ...ads, rows: ads.rows.filter((r) => ids.has(`${r.customer_id}:${r.campaign_id}`)) }, range).daily : [];
    const body: CampaignDetailResponse = { ...range, ...ga4, ads: ads.status, adsCampaigns: mine, adsDays };
    return NextResponse.json(body, noStore);
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    console.error("Campaign performance: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load campaign performance. Try again." }, { status: 500 });
  }
}

// ---------- GA4 ----------

type Range = { startDate: string; endDate: string };
type TablePart = Pick<CampaignPerformanceResponse, "ga4" | "currency" | "all" | "notCampaign" | "campaigns" | "truncated">;
type DetailPart = Pick<CampaignDetailResponse, "ga4" | "contents" | "sourceMedium" | "pages" | "days">;
type Access = { propertyId: string; token: string; filters: PageFilters };

const num = (r: RawRow, i: number) => Number(r.metricValues?.[i]?.value ?? 0) || 0;
const dim = (r: RawRow, i: number) => r.dimensionValues?.[i]?.value ?? "";
// sessions, engaged sessions, key events, revenue (in that order in every report).
const metricsOf = (r: RawRow): CampaignMetrics => ({ sessions: num(r, 0), engagedSessions: num(r, 1), keyEvents: num(r, 2), revenue: num(r, 3) });
const metricsFor = (keyMetric: string) => ["sessions", "engagedSessions", keyMetric, "totalRevenue"].map((name) => ({ name }));
const bySessions = [{ desc: true, metric: { metricName: "sessions" } }];

// The client's GA4 property and a token, with its bot filter; or why not.
async function ga4Access(ownerId: string, slug: string): Promise<Access | ResultsState> {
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

function failed(err: unknown, signal: AbortSignal): ResultsState {
  if (signal.aborted) throw err;
  console.error("Campaign performance: GA4 failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return { state: "error", message: ga4FailureMessage(err) };
}

// Every campaign in the dates, with GA4's totals over all sessions.
async function tableGa4(ownerId: string, slug: string, range: Range, signal: AbortSignal): Promise<TablePart> {
  const none = (ga4: ResultsState): TablePart => ({ ga4, currency: null, all: null, notCampaign: null, campaigns: [], truncated: false });
  const access = await ga4Access(ownerId, slug);
  if ("state" in access) return none(access);
  try {
    const keyMetric = await detectKeyMetric(access.propertyId, access.token, signal);
    const { rows, currencyCode, rowCount, totals } = await runReportWithMeta(
      access.propertyId,
      access.token,
      {
        dateRanges: [range],
        dimensions: [{ name: "sessionCampaignName" }],
        metrics: metricsFor(keyMetric),
        orderBys: bySessions,
        limit: MAX_CAMPAIGNS,
        metricAggregations: ["TOTAL"],
        ...pageFilterExpr(access.filters),
      },
      signal
    );
    const { campaigns, notCampaign } = mergeGa4Campaigns(rows.map((r) => ({ name: dim(r, 0), ...metricsOf(r) })));
    return {
      ga4: { state: "ok" },
      currency: currencyCode,
      // GA4 leaves the totals out when the report has no rows.
      all: totals[0] ? metricsOf(totals[0]) : { ...EMPTY_METRICS },
      notCampaign,
      campaigns,
      truncated: rowCount > rows.length,
    };
  } catch (err) {
    return none(failed(err, signal));
  }
}

// One campaign (each of its spellings, ignoring case): by utm_content, source
// / medium, landing page and day.
async function detailGa4(ownerId: string, slug: string, range: Range, names: string[], signal: AbortSignal): Promise<DetailPart> {
  const none = (ga4: ResultsState): DetailPart => ({ ga4, contents: [], sourceMedium: [], pages: [], days: [] });
  const access = await ga4Access(ownerId, slug);
  if ("state" in access) return none(access);
  try {
    const keyMetric = await detectKeyMetric(access.propertyId, access.token, signal);
    const only = { filter: { fieldName: "sessionCampaignName", inListFilter: { values: names, caseSensitive: false } } };
    const body = (dimensions: string[], limit: number, ordered = true) => ({
      dateRanges: [range],
      dimensions: dimensions.map((name) => ({ name })),
      metrics: metricsFor(keyMetric),
      ...(ordered ? { orderBys: bySessions } : {}),
      limit,
      ...pageFilterExpr(access.filters, [only]),
    });
    const [contents, sourceMedium, pages, daily] = await batchRunReports(
      access.propertyId,
      access.token,
      [
        body(["sessionManualAdContent"], 1000),
        body(["sessionSource", "sessionMedium"], 250),
        body(["landingPage"], 25),
        body(["date"], MAX_DAYS + 10, false),
      ],
      signal
    );
    const days: DayRow[] = [];
    for (const r of daily ?? []) {
      const raw = dim(r, 0);
      if (/^\d{8}$/.test(raw)) days.push({ date: parseGa4Date(raw), ...metricsOf(r) });
    }
    return {
      ga4: { state: "ok" },
      contents: (contents ?? []).map((r) => ({ content: dim(r, 0), ...metricsOf(r) })),
      sourceMedium: (sourceMedium ?? []).map((r) => ({ source: dim(r, 0), medium: dim(r, 1), ...metricsOf(r) })),
      pages: (pages ?? []).map((r) => ({ page: dim(r, 0), ...metricsOf(r) })),
      days: fillDays(days, range.startDate, range.endDate),
    };
  } catch (err) {
    return none(failed(err, signal));
  }
}

// ---------- Google Ads (synced rows only) ----------

type AdsData = { status: AdsStatus; rows: AdsStoredRow[]; dataStart: string | null };

// The synced rows summed per campaign and day for the dates (no previous
// period: an empty one).
function adsReport(ads: AdsData, range: Range) {
  return buildAdsReport(ads.rows, {
    start: range.startDate,
    end: range.endDate,
    prevStart: range.startDate,
    prevEnd: addDays(range.startDate, -1),
    dataStart: ads.dataStart,
  });
}

// The client's linked accounts in the currency most of them use (totals never
// add up currencies), and their synced daily rows from the later of the range
// start and the first day all of them have.
async function readAds(ownerId: string, clientId: string, range: Range): Promise<AdsData> {
  const without = (status: AdsStatus): AdsData => ({ status, rows: [], dataStart: null });
  try {
    const linked = await linkedAccounts(ownerId, clientId);
    if (!linked.length) return without({ state: "none" });
    const scope = pickScope(
      linked.map((a) => ({ customerId: a.customer_id, currencyCode: a.currency_code })),
      {}
    );
    const inScope = linked.filter((a) => scope.customerIds.includes(a.customer_id));
    const synced = inScope.filter((a) => a.backfilled_at);
    if (!synced.length) return without({ state: "waiting" });
    const { dataStart, updatedAt } = scopeCoverage(
      synced.map((a) => ({ timeZone: a.time_zone, backfilledAt: a.backfilled_at, lastSyncedAt: a.last_synced_at }))
    );
    const from = dataStart && dataStart > range.startDate ? dataStart : range.startDate;
    const rows = from <= range.endDate ? await reportRows(ownerId, synced.map((a) => a.customer_id), from, range.endDate) : [];
    return {
      status: {
        state: "ok",
        currency: scope.currency || null,
        dataStart,
        updatedAt,
        accounts: synced.map((a) => ({ customerId: a.customer_id, name: a.name || formatCustomerId(a.customer_id) })),
        waiting: inScope.length - synced.length,
        otherCurrency: linked.length - inScope.length,
      },
      rows,
      dataStart,
    };
  } catch (e) {
    if (e instanceof AdsSetupError) return without({ state: "setup" });
    if (e instanceof AdsReportTooLargeError) {
      return without({ state: "error", message: "These dates have too much Google Ads data to show at once. Pick a shorter range." });
    }
    console.error("Campaign performance: Google Ads data skipped:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return without({ state: "error", message: "Google Ads data couldn't load. Try again later." });
  }
}
