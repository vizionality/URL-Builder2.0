import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { batchRunReports, detectKeyMetric, runReportWithMeta } from "@/lib/ga4-api";
import { pageFilterExpr } from "@/lib/ga4-filters";
import { daysBetween, isIsoDate } from "@/lib/dates";
import { ga4Access, ga4Failed, readAdsAudiences } from "@/lib/campaign-data";
import { BREAKDOWNS, previousRange, rowsByName, totalsOf, type AudiencesResponse } from "@/lib/audiences";

export const maxDuration = 60;

const MAX_DAYS = 1096;

// Audiences: the client's GA4 audiences and its visitors by age, gender and
// interest, and its Google Ads audience results (synced rows only, never a
// Google Ads request), each with users, sessions, engaged sessions, key events and
// revenue for the dates and the period before, with the client's bot filter.
// One GA4 report each plus the totals; computed on read, never stored. Any
// team member who can see the client; not on shared links.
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
  const { prevStart, prevEnd } = previousRange(startDate, endDate);
  const empty = { audiences: [], age: [], gender: [], interests: [], total: null, currency: null };
  const base = { startDate, endDate, prevStart, prevEnd };
  const noStore = { headers: { "cache-control": "no-store" } };

  const adsP = readAdsAudiences(me.id, client.id, { startDate, endDate });
  const access = await ga4Access(me.id, client.slug);
  if ("state" in access) return NextResponse.json({ ...base, ...empty, ga4: access, ads: await adsP } satisfies AudiencesResponse, noStore);
  try {
    const keyMetric = await detectKeyMetric(access.propertyId, access.token, req.signal);
    const metrics = ["totalUsers", "sessions", "engagedSessions", keyMetric, "totalRevenue"].map((name) => ({ name }));
    const dateRanges = [
      { startDate, endDate },
      { startDate: prevStart, endDate: prevEnd },
    ];
    const filter = pageFilterExpr(access.filters);
    const [totals, reports] = await Promise.all([
      runReportWithMeta(access.propertyId, access.token, { dateRanges, metrics, ...filter }, req.signal),
      batchRunReports(
        access.propertyId,
        access.token,
        BREAKDOWNS.map((b) => ({
          dateRanges,
          dimensions: [{ name: b.dimension }],
          metrics,
          orderBys: [{ desc: true, metric: { metricName: "sessions" } }],
          // Each name has a row per date range.
          limit: b.limit * 2,
          ...filter,
        })),
        req.signal
      ),
    ]);
    const parts = BREAKDOWNS.map((b, i) => rowsByName(reports[i] ?? []).slice(0, b.limit));
    const body: AudiencesResponse = {
      ...base,
      ga4: { state: "ok" },
      currency: totals.currencyCode,
      total: totalsOf(totals.rows),
      audiences: parts[0],
      age: parts[1],
      gender: parts[2],
      interests: parts[3],
      ads: await adsP,
    };
    return NextResponse.json(body, noStore);
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    return NextResponse.json({ ...base, ...empty, ga4: ga4Failed(err, req.signal, "Audiences"), ads: await adsP } satisfies AudiencesResponse, noStore);
  }
}
