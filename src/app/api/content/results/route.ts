import { NextResponse } from "next/server";
import { postResults, resultsFrom, type PostResult, type ResultsState } from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import { postedDrafts } from "@/lib/content-store";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { batchRunReports, detectKeyMetric, ga4FailureMessage } from "@/lib/ga4-api";
import { pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import { applyBotFilter } from "@/lib/bot-filter";

export const maxDuration = 60;

// Posted drafts from the last year, newest first, up to this many.
const MAX_POSTS = 250;
const DAYS = 365;

// What each posted draft brought in: GA4 sessions, engaged sessions and key
// events from links tagged with its utm_content (matched ignoring case), from
// the day before it was posted to today, with the client's bot filter.
// Computed on read, never stored. Any team member who can see the client.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const headers = { "cache-control": "no-store" };
  try {
    const posted = await postedDrafts(me.id, client.id, new Date(Date.now() - DAYS * 86_400_000).toISOString(), MAX_POSTS);
    if (!posted.length) return NextResponse.json({ ga4: { state: "ok" }, results: {} }, { headers });
    const { ga4, rows } = await ga4Rows(me.id, client.slug, posted, req.signal);
    return NextResponse.json({ ga4, results: ga4.state === "ok" ? postResults(rows, posted) : ({} as Record<string, PostResult>) }, { headers });
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    return contentFailure(err, "load the posts' results");
  }
}

type Row = { date: string; key: string; sessions: number; engagedSessions: number; keyEvents: number };

async function ga4Rows(
  ownerId: string,
  slug: string,
  posted: { utmContent: string; postedAt: string }[],
  signal: AbortSignal
): Promise<{ ga4: ResultsState; rows: Row[] }> {
  const conn = await getGa4Connection(ownerId, slug).catch(() => null);
  if (!conn?.refresh_token) return { ga4: { state: "not_connected" }, rows: [] };
  if (!conn.property_id) return { ga4: { state: "no_property" }, rows: [] };
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch {
    return { ga4: { state: "error", message: "Google auth expired. Reconnect Google Analytics." }, rows: [] };
  }
  const filters = parsePageFilters(new URLSearchParams());
  await applyBotFilter(filters, ownerId, slug);
  const startDate = posted.map((p) => resultsFrom(p.postedAt)).reduce((a, b) => (b < a ? b : a));
  const values = [...new Set(posted.map((p) => p.utmContent.toLowerCase()))];
  try {
    const keyMetric = await detectKeyMetric(conn.property_id, token, signal);
    const [report] = await batchRunReports(
      conn.property_id,
      token,
      [
        {
          dateRanges: [{ startDate, endDate: "today" }],
          dimensions: [{ name: "date" }, { name: "sessionManualAdContent" }],
          metrics: [{ name: "sessions" }, { name: "engagedSessions" }, { name: keyMetric }],
          limit: 100000,
          ...pageFilterExpr(filters, [{ filter: { fieldName: "sessionManualAdContent", inListFilter: { values, caseSensitive: false } } }]),
        },
      ],
      signal
    );
    const rows: Row[] = [];
    for (const row of report ?? []) {
      // GA4 dates are YYYYMMDD.
      const raw = row.dimensionValues?.[0]?.value ?? "";
      if (!/^\d{8}$/.test(raw)) continue;
      const n = (i: number) => Number(row.metricValues?.[i]?.value ?? 0) || 0;
      rows.push({
        date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
        key: row.dimensionValues?.[1]?.value ?? "",
        sessions: n(0),
        engagedSessions: n(1),
        keyEvents: n(2),
      });
    }
    return { ga4: { state: "ok" }, rows };
  } catch (err) {
    if (signal.aborted) throw err;
    console.error("Content results: GA4 report failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { ga4: { state: "error", message: ga4FailureMessage(err) }, rows: [] };
  }
}
