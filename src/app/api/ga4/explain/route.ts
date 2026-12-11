import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam } from "@/lib/clients";
import { rateLimit, sweepExpired } from "@/lib/rate-limit";
import { addDays } from "@/lib/indicators/dates";
import { adsLine, isExplainMetric, isIsoDate, periodDays, suggestPeriods } from "@/lib/explain";
import {
  ExplainError,
  explainContext,
  explainFailure,
  explainFilters,
  fetchSeries,
  loadExplain,
  MAX_PERIOD_DAYS,
  parseAsk,
  parseFocus,
  resolveClient,
  todayUtc,
} from "@/lib/explain-ga4";

export const maxDuration = 60;

// Ask AI's free part, GA4 reports only (no AI): the periods worth asking about
// in the dashboard's range (mode=periods), or "What changed" for one period.
// Team members only, never a client share link.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (url.searchParams.has("share")) return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });

  // Each look runs up to 13 GA4 reports, so keep one person from flooding the property.
  sweepExpired();
  const limit = rateLimit(`explain-ga4:${me.sessionUserId}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  try {
    const client = await resolveClient(me.id, clientParam(request));
    const f = await explainFilters(me.id, client, url.searchParams.toString());

    if (url.searchParams.get("mode") === "periods") {
      const metric = url.searchParams.get("metric");
      const start = url.searchParams.get("start");
      const end = url.searchParams.get("end");
      if (!isExplainMetric(metric)) throw new ExplainError(400, "Unknown metric.");
      if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new ExplainError(400, "Pick a start and end date.");
      // Long ranges: look at their last 400 days.
      const from = periodDays({ start, end }) > MAX_PERIOD_DAYS ? addDays(end, -(MAX_PERIOD_DAYS - 1)) : start;
      const ctx = await explainContext(me.id, client, f, request.signal);
      // 28 days before the range give each day its same-weekday baseline.
      const days = await fetchSeries(ctx, metric, addDays(from, -28), end);
      const range = { start: from, end };
      return NextResponse.json({ range, suggestions: suggestPeriods(metric, days, range, todayUtc()) });
    }

    const { metric, period } = parseAsk(url.searchParams.get("metric"), url.searchParams.get("start"), url.searchParams.get("end"));
    const ctx = await explainContext(me.id, client, f, request.signal);
    const data = await loadExplain(ctx, me.id, metric, period, parseFocus(url.searchParams.get("focus"), metric));
    return NextResponse.json({ ...data, adsLine: data.ads ? adsLine(data.ads, data.drivers.baseline) : null });
  } catch (err) {
    const failure = explainFailure(err, request.signal);
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
}
