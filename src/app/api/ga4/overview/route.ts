import { applyBotFilter } from "@/lib/bot-filter";
import { requestUser } from "@/lib/portal";
import { NextResponse } from "next/server";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { dateParam, todayUtc } from "@/lib/dates";
import { comparisonRange, formatYearMonth } from "@/lib/report";
import { exactFilter, pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import {
  batchRunReports,
  breakdownMetricNames,
  detectKeyMetric,
  ga4FailureMessage,
  Ga4Error,
  rowMetricValues,
  runReportWithMeta,
  type RawRow,
} from "@/lib/ga4-api";
import { getClientBySlug } from "@/lib/clients";
import { profileOf } from "@/lib/onboarding";
import { LEADS, mainResultOf, resultMetric } from "@/lib/main-result";


function num(r: RawRow | undefined, i = 0): number {
  return Number(r?.metricValues?.[i]?.value ?? 0);
}

const SCORECARD_METRICS = [
  { name: "screenPageViews" },
  { name: "totalUsers" },
  { name: "newUsers" },
  { name: "sessions" },
  { name: "engagementRate" },
  { name: "averageSessionDuration" },
];

// Metrics the Total Users Overview can switch between (returning users comes
// from its own report).
const MONTHLY_METRICS = ["totalUsers", "newUsers", "sessions", "engagedSessions"] as const;
type MonthValues = Record<(typeof MONTHLY_METRICS)[number] | "returningUsers", number>;

// First day of the month `back` months before the month of `endIso`.
function monthStart(endIso: string, back: number): string {
  const [y, m] = endIso.split("-").map(Number);
  const idx = y * 12 + (m - 1) - back;
  const yy = Math.floor(idx / 12);
  const mm = (idx % 12) + 1;
  return `${yy}-${String(mm).padStart(2, "0")}-01`;
}
function ymKey(y: number, m: number): string {
  return `${y}${String(m).padStart(2, "0")}`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const today = todayUtc();
  const end = dateParam(url.searchParams.get("endDate"), today);
  const defaultStart = `${end.slice(0, 4)}-01-01`;
  const start = dateParam(url.searchParams.get("startDate"), defaultStart);
  const filters = parsePageFilters(url.searchParams);
  // %Δ baseline: "year" = same dates last year, otherwise the previous period.
  const compare = url.searchParams.get("compare") === "year" ? "year" : "period";
  // The medium/campaign dropdown lists don't depend on the filters, so the page
  // asks for them once (options=1) instead of on every filter change.
  const wantOptions = url.searchParams.get("options") === "1";
  // Sections the page's layout shows (summary, monthly, channel, states, geo);
  // absent means all. Reports for hidden widgets aren't run.
  const partsParam = url.searchParams.get("parts");
  const parts = new Set(partsParam == null ? ["summary", "monthly", "channel", "states", "geo"] : partsParam.split(","));

  // Signed in, or a read-only client portal link (share=<token>).
  const { user, clientSlug } = await requestUser(request, { allowShare: true });
  if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });

  const conn = await getGa4Connection(user.id, clientSlug);

  await applyBotFilter(filters, user.id, clientSlug);
  if (!conn) return NextResponse.json({ error: "Google Analytics is not connected." }, { status: 501 });
  if (!conn.property_id) return NextResponse.json({ error: "No GA4 property selected." }, { status: 400 });
  const propertyId = conn.property_id;

  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch (err) {
    console.error("GA4 token refresh failed:", err);
    return NextResponse.json({ error: "Google auth expired. Reconnect Google Analytics." }, { status: 401 });
  }

  const prev = comparisonRange(start, end, compare);
  const filt = pageFilterExpr(filters);
  // Monthly window: 13 displayed months plus 12 more for the prior-year series.
  const displayStart = monthStart(end, 12);
  const windowStart = monthStart(end, 24);

  try {
    // Channel, states and geo carry every switchable metric, so their
    // dropdowns switch instantly. Cached per property after the first call.
    const keyMetric = await detectKeyMetric(propertyId, token, request.signal);
    const allMetrics = breakdownMetricNames(keyMetric);
    const current = [{ startDate: start, endDate: end }];
    const withPrev = [...current, { startDate: prev.start, endDate: prev.end }];
    // Each report is keyed, and only the sections on the page are run.
    const plan: [string, unknown][] = [];
    if (parts.has("summary")) {
      // Scorecards: two date ranges -> GA4 appends a dateRange dimension.
      plan.push(["score", { dateRanges: withPrev, metrics: SCORECARD_METRICS, ...filt }]);
      plan.push(["lead", {
        dateRanges: withPrev,
        metrics: [{ name: "eventCount" }],
        ...pageFilterExpr(filters, [exactFilter("eventName", "generate_lead")]),
      }]);
    }
    if (parts.has("channel")) {
      plan.push(["channel", {
        dateRanges: current,
        dimensions: [{ name: "sessionDefaultChannelGroup" }],
        metrics: allMetrics,
        limit: 25,
        ...filt,
      }]);
    }
    if (parts.has("states")) {
      plan.push(["states", {
        dateRanges: current,
        dimensions: [{ name: "region" }],
        metrics: allMetrics,
        // Enough regions that the top 8 by any metric are present; the page ranks.
        orderBys: [{ desc: true, metric: { metricName: "sessions" } }],
        limit: 100,
        ...filt,
      }]);
    }
    if (parts.has("monthly")) {
      plan.push(["monthly", {
        dateRanges: [{ startDate: windowStart, endDate: end }],
        dimensions: [{ name: "yearMonth" }],
        metrics: MONTHLY_METRICS.map((name) => ({ name })),
        ...filt,
      }]);
      // Returning users by month (GA4's own new/returning split, not total - new).
      plan.push(["returning", {
        dateRanges: [{ startDate: windowStart, endDate: end }],
        dimensions: [{ name: "yearMonth" }],
        metrics: [{ name: "totalUsers" }],
        ...pageFilterExpr(filters, [exactFilter("newVsReturning", "returning")]),
      }]);
    }
    if (parts.has("geo")) {
      // Geo map: every US state (not just the top few).
      plan.push(["geo", {
        dateRanges: current,
        dimensions: [{ name: "region" }],
        metrics: allMetrics,
        limit: 100,
        ...pageFilterExpr(filters, [exactFilter("country", "United States")]),
      }]);
    }
    if (wantOptions) {
      const optionList = (name: string, limit: number) => ({
        dateRanges: current,
        dimensions: [{ name }],
        metrics: [{ name: "sessions" }],
        orderBys: [{ desc: true, metric: { metricName: "sessions" } }],
        limit,
      });
      plan.push(["med", optionList("sessionMedium", 50)]);
      plan.push(["camp", optionList("sessionCampaignName", 100)]);
      plan.push(["src", optionList("sessionSource", 100)]);
      plan.push(["page", optionList("pagePath", 200)]);
    }

    // The Main result and Revenue cards: what counts as the client's main
    // result (its main organization type) and GA4 total revenue. Run on its
    // own, so a donation event that isn't a key event any more can't fail the
    // rest of the page.
    const mainRead = async () => {
      if (!parts.has("summary")) return null;
      const client = await getClientBySlug(user.id, clientSlug).catch(() => null);
      const result = client ? mainResultOf(profileOf(client), client.donation_event) : LEADS;
      const read = await runReportWithMeta(
        propertyId,
        token,
        { dateRanges: withPrev, metrics: [{ name: resultMetric(result, keyMetric) }, { name: "totalRevenue" }], ...filt },
        request.signal
      ).catch(() => null);
      return { result, rows: read?.rows ?? null, currency: read?.currencyCode ?? null };
    };
    // Batch calls of five, two at a time.
    const [results, main] = await Promise.all([
      batchRunReports(propertyId, token, plan.map(([, body]) => body), request.signal),
      mainRead(),
    ]);
    const got = (key: string): RawRow[] => results[plan.findIndex(([k]) => k === key)] ?? [];
    const [scoreRes, leadRes, channelRes, statesRes, monthlyRes, returningRes, geoRes] =
      ["score", "lead", "channel", "states", "monthly", "returning", "geo"].map(got);
    const [medRes, campRes, srcRes, pageRes] = ["med", "camp", "src", "page"].map(got);

    // Scorecards: match rows by their dateRange dimension value.
    const byRange = (rows: RawRow[], range: string) =>
      rows.find((r) => r.dimensionValues?.some((d) => d.value === range));
    const cur = byRange(scoreRes, "date_range_0");
    const pre = byRange(scoreRes, "date_range_1");
    const leadCur = byRange(leadRes, "date_range_0");
    const leadPre = byRange(leadRes, "date_range_1");

    const scorecards = {
      views: { value: num(cur, 0), prev: num(pre, 0) },
      totalUsers: { value: num(cur, 1), prev: num(pre, 1) },
      newUsers: { value: num(cur, 2), prev: num(pre, 2) },
      sessions: { value: num(cur, 3), prev: num(pre, 3) },
      engagementRate: { value: num(cur, 4) * 100, prev: num(pre, 4) * 100 },
      avgSessionDuration: { value: num(cur, 5), prev: num(pre, 5) },
      generateLead: { value: num(leadCur, 0), prev: num(leadPre, 0) },
      // Null when it couldn't be read.
      mainResult: main?.rows
        ? {
            label: main.result.label,
            value: num(byRange(main.rows, "date_range_0"), 0),
            prev: num(byRange(main.rows, "date_range_1"), 0),
          }
        : null,
      revenue: main?.rows
        ? {
            value: num(byRange(main.rows, "date_range_0"), 1),
            prev: num(byRange(main.rows, "date_range_1"), 1),
            currency: main.currency,
          }
        : null,
    };

    const channelGroup = channelRes.map((r) => ({
      channel: r.dimensionValues?.[0]?.value ?? "(other)",
      values: rowMetricValues(r),
    }));

    const topStates = statesRes.map((r) => ({
      region: r.dimensionValues?.[0]?.value ?? "(not set)",
      values: rowMetricValues(r),
    }));

    const geo = geoRes
      .map((r) => ({ region: r.dimensionValues?.[0]?.value ?? "", values: rowMetricValues(r) }))
      .filter((s) => s.region && !s.region.startsWith("("));

    // Monthly: map yearMonth -> each metric, then align current vs prior year.
    const byYm = new Map<string, MonthValues>();
    const at = (ym: string) => {
      let v = byYm.get(ym);
      if (!v) byYm.set(ym, (v = { totalUsers: 0, newUsers: 0, returningUsers: 0, sessions: 0, engagedSessions: 0 }));
      return v;
    };
    for (const r of monthlyRes) {
      const v = at(r.dimensionValues?.[0]?.value ?? "");
      MONTHLY_METRICS.forEach((name, i) => (v[name] = num(r, i)));
    }
    for (const r of returningRes) at(r.dimensionValues?.[0]?.value ?? "").returningUsers = num(r);
    const empty: MonthValues = { totalUsers: 0, newUsers: 0, returningUsers: 0, sessions: 0, engagedSessions: 0 };
    const monthly: { month: string; current: MonthValues; previousYear: MonthValues }[] = [];
    const [sy, sm] = displayStart.split("-").map(Number);
    for (let i = 0; i < 13; i++) {
      const idx = sy * 12 + (sm - 1) + i;
      const y = Math.floor(idx / 12);
      const m = (idx % 12) + 1;
      const key = ymKey(y, m);
      const prevKey = ymKey(y - 1, m);
      monthly.push({
        month: formatYearMonth(key),
        current: byYm.get(key) ?? empty,
        previousYear: byYm.get(prevKey) ?? empty,
      });
    }

    // Each option carries its session count for the search-and-select lists.
    const names = (rows: RawRow[]) =>
      rows
        .map((r) => ({ name: r.dimensionValues?.[0]?.value ?? "", sessions: num(r) }))
        .filter((o) => o.name && o.name !== "(not set)");

    return NextResponse.json({
      scorecards,
      channelGroup,
      topStates,
      geo,
      monthly,
      filters: wantOptions ? { mediums: names(medRes), campaigns: names(campRes), sources: names(srcRes), pages: names(pageRes) } : null,
      range: { startDate: start, endDate: end },
      ranAt: new Date().toISOString(),
    });
  } catch (err) {
    // The browser moved on (filter changed / page left): not a failure.
    if (request.signal.aborted) return new NextResponse(null, { status: 499 });
    console.error("overview: GA4 report failed:", err);
    // 429 quota answers read as 429 so the client can tell them apart.
    const status = err instanceof Ga4Error && err.status === 429 ? 429 : 502;
    return NextResponse.json({ error: ga4FailureMessage(err) }, { status });
  }
}
