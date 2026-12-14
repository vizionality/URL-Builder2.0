import { NextResponse } from "next/server";
import { MAX_DRAFTS_PER_CLIENT, resultsFrom, type ResultsState } from "@/lib/content";
import type { SocialReportResponse } from "@/lib/social-report";
import { contentContext } from "@/lib/content-api";
import { ContentSetupError, postedInRange } from "@/lib/content-store";
import { readClientData } from "@/lib/client-data-store";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { batchRunReportsWithMeta, detectKeyMetric, ga4FailureMessage, type RawRow } from "@/lib/ga4-api";
import { pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import { applyBotFilter } from "@/lib/bot-filter";
import { addDays, daysBetween, isIsoDate } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import { previousPeriod } from "@/lib/report";
import {
  SOCIAL_CHANNELS,
  SOCIAL_ROW_LIMIT,
  bulkSocialPosts,
  contentSocialPosts,
  networkRows,
  postsForResults,
  socialDays,
  socialPostResults,
  socialTotals,
  type ChannelRow,
  type SocialMetrics,
  type SocialPost,
  type SourceDayRow,
} from "@/lib/social-report";

export const maxDuration = 60;

// The longest range the tab reads: its daily report has a row per day and source.
const MAX_DAYS = 1096;
// Landing pages listed.
const MAX_PAGES = 25;

// The Dashboard's Social Media tab: social traffic from GA4 (Organic Social
// and Paid Social) by network with the client's bot filter, and the posts
// that went out (Content's posted drafts, the Bulk Builder's Social posts rows)
// with the sessions their links brought in. Computed on read, never stored.
// Any team member who can see the client; not on shared links.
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
  const prev = previousPeriod(startDate, endDate);
  const from = addDays(prev.start, -1);
  const to = addDays(endDate, 1);

  let content: SocialReportResponse["content"] = "ok";
  const [drafts, bulkValue] = await Promise.all([
    postedInRange(me.id, client.id, `${from}T00:00:00Z`, `${addDays(to, 1)}T00:00:00Z`, MAX_DRAFTS_PER_CLIENT).catch((err) => {
      content = err instanceof ContentSetupError ? "setup" : "error";
      if (content === "error") console.error("Social report: Content posts skipped:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      return [];
    }),
    readClientData(me.id, client.slug, "bulkProjects").catch((err) => {
      console.error("Social report: Social posts rows skipped:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      return null;
    }),
  ]);
  const posts = [...contentSocialPosts(drafts), ...bulkSocialPosts(bulkValue).filter((p) => p.postedAt >= from && p.postedAt <= to)];

  try {
    const report = await ga4Report(me.id, client.slug, { startDate, endDate, prev }, postsForResults(posts, startDate, endDate), req.signal);
    const body: SocialReportResponse = {
      startDate,
      endDate,
      previous: { startDate: prev.start, endDate: prev.end },
      ...report,
      posts,
      content,
    };
    return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    console.error("Social report: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the social report. Try again." }, { status: 500 });
  }
}

type Ga4Part = Pick<SocialReportResponse, "ga4" | "totals" | "previousTotals" | "days" | "networks" | "pages" | "results" | "cut">;

const none = (ga4: ResultsState): Ga4Part => ({
  ga4,
  totals: null,
  previousTotals: null,
  days: [],
  networks: [],
  pages: [],
  results: {},
  cut: { days: false, results: false },
});

const num = (r: RawRow, i: number) => Number(r.metricValues?.[i]?.value ?? 0) || 0;
const dim = (r: RawRow, i: number) => r.dimensionValues?.[i]?.value ?? "";
// sessions, engaged sessions, key events, new users (in that order in every report).
const metricsOf = (r: RawRow, from: number): SocialMetrics => ({
  sessions: num(r, from),
  engagedSessions: num(r, from + 1),
  keyEvents: num(r, from + 2),
  newUsers: num(r, from + 3),
});

async function ga4Report(
  ownerId: string,
  slug: string,
  range: { startDate: string; endDate: string; prev: { start: string; end: string } },
  resultPosts: SocialPost[],
  signal: AbortSignal
): Promise<Ga4Part> {
  const conn = await getGa4Connection(ownerId, slug).catch(() => null);
  if (!conn?.refresh_token) return none({ state: "not_connected" });
  if (!conn.property_id) return none({ state: "no_property" });
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch {
    return none({ state: "error", message: "Google auth expired. Reconnect Google Analytics." });
  }
  const filters = parsePageFilters(new URLSearchParams());
  await applyBotFilter(filters, ownerId, slug);
  const social = { filter: { fieldName: "sessionDefaultChannelGroup", inListFilter: { values: SOCIAL_CHANNELS } } };
  const { startDate, endDate, prev } = range;

  try {
    const keyMetric = await detectKeyMetric(conn.property_id, token, signal);
    const metrics = ["sessions", "engagedSessions", keyMetric, "newUsers"].map((name) => ({ name }));
    const byChannel = (s: string, e: string) => ({
      dateRanges: [{ startDate: s, endDate: e }],
      dimensions: [{ name: "sessionDefaultChannelGroup" }],
      metrics,
      limit: 1000,
      ...pageFilterExpr(filters),
    });
    const bodies: unknown[] = [
      byChannel(startDate, endDate),
      byChannel(prev.start, prev.end),
      {
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }, { name: "sessionSource" }],
        metrics,
        limit: SOCIAL_ROW_LIMIT,
        ...pageFilterExpr(filters, [social]),
      },
      {
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: "landingPage" }],
        metrics,
        orderBys: [{ desc: true, metric: { metricName: "sessions" } }],
        limit: MAX_PAGES,
        ...pageFilterExpr(filters, [social]),
      },
    ];
    // Each post's results, from the day before it went out to today.
    const values = [...new Set(resultPosts.map((p) => p.utmContent.toLowerCase()))];
    if (values.length) {
      bodies.push({
        dateRanges: [{ startDate: resultPosts.map((p) => resultsFrom(p.postedAt)).reduce((a, b) => (b < a ? b : a)), endDate: "today" }],
        dimensions: [{ name: "date" }, { name: "sessionManualAdContent" }],
        metrics: metrics.slice(0, 3),
        limit: SOCIAL_ROW_LIMIT,
        ...pageFilterExpr(filters, [{ filter: { fieldName: "sessionManualAdContent", inListFilter: { values, caseSensitive: false } } }]),
      });
    }
    const [current, previous, daily, pages, posted] = await batchRunReportsWithMeta(conn.property_id, token, bodies, signal);
    // GA4 has more rows than it returned: the report stopped at its limit.
    const isCut = (r: { rows: RawRow[]; rowCount: number } | undefined) => !!r && r.rowCount > r.rows.length;

    const channelRows = (rows: RawRow[] | undefined): ChannelRow[] => (rows ?? []).map((r) => ({ channel: dim(r, 0), ...metricsOf(r, 0) }));
    const dayRows: SourceDayRow[] = [];
    for (const r of daily?.rows ?? []) {
      const raw = dim(r, 0);
      if (!/^\d{8}$/.test(raw)) continue;
      dayRows.push({ date: parseGa4Date(raw), channel: dim(r, 1), source: dim(r, 2), ...metricsOf(r, 0) });
    }
    const postRows: { date: string; key: string; sessions: number; engagedSessions: number; keyEvents: number }[] = [];
    for (const r of posted?.rows ?? []) {
      const raw = dim(r, 0);
      if (!/^\d{8}$/.test(raw)) continue;
      postRows.push({ date: parseGa4Date(raw), key: dim(r, 1), sessions: num(r, 0), engagedSessions: num(r, 1), keyEvents: num(r, 2) });
    }
    return {
      ga4: { state: "ok" },
      totals: socialTotals(channelRows(current?.rows)),
      previousTotals: socialTotals(channelRows(previous?.rows)),
      days: socialDays(dayRows, startDate, endDate),
      networks: networkRows(dayRows),
      pages: (pages?.rows ?? []).map((r) => ({ page: dim(r, 0), ...metricsOf(r, 0) })),
      results: socialPostResults(postRows, resultPosts),
      cut: { days: isCut(daily), results: isCut(posted) },
    };
  } catch (err) {
    if (signal.aborted) throw err;
    console.error("Social report: GA4 failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return none({ state: "error", message: ga4FailureMessage(err) });
  }
}
