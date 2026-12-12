import { applyBotFilter } from "@/lib/bot-filter";
import { parsePageFilters, pageFilterExpr } from "@/lib/ga4-filters";
import { getAppUser } from "@/lib/team";
import { clientParam } from "@/lib/clients";
import { NextResponse } from "next/server";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { addDays, todayIn, todayUtc } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import {
  screen,
  settledThrough,
  SCREEN_DEFAULTS,
  type ScreenCondition,
  type ScreenItem,
} from "@/lib/indicators/screen";
import type { Point } from "@/lib/indicators/types";
import { LOOKBACK_DAYS } from "@/lib/signals-ga4";
import { detectKeyMetric, ga4FailureMessage, runReportWithMeta, type RawRow } from "@/lib/ga4-api";

const TOP_N = 100; // cap values scanned per run to bound GA4 cost

// Dimension the UI can scan, mapped to its GA4 API name.
const DIMENSIONS = {
  campaign: "sessionCampaignName",
  source: "sessionSource",
  medium: "sessionMedium",
  landingPage: "landingPage",
} as const;
type DimensionId = keyof typeof DIMENSIONS;

const METRICS = { sessions: "sessions", conversions: "conversions" } as const;
type MetricId = keyof typeof METRICS;

function isDimension(v: string): v is DimensionId {
  return v in DIMENSIONS;
}
function isMetric(v: string): v is MetricId {
  return v in METRICS;
}
function parseConditions(raw: string | null): ScreenCondition[] {
  if (!raw) return SCREEN_DEFAULTS.conditions;
  const all: ScreenCondition[] = ["cusum", "pctBaseline", "crossover"];
  const picked = raw.split(",").filter((c): c is ScreenCondition => all.includes(c as ScreenCondition));
  return picked.length ? picked : SCREEN_DEFAULTS.conditions;
}

function numParam(raw: string | null, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const dimParam = url.searchParams.get("dimension") ?? "campaign";
  const metricParam = url.searchParams.get("metric") ?? "sessions";
  if (!isDimension(dimParam)) {
    return NextResponse.json({ error: `Unknown dimension "${dimParam}".` }, { status: 400 });
  }
  if (!isMetric(metricParam)) {
    return NextResponse.json({ error: `Unknown metric "${metricParam}".` }, { status: 400 });
  }
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });

  const conn = await getGa4Connection(user.id, clientParam(request));
  // Leave out the client's bot filter traffic.
  const filters = parsePageFilters(new URLSearchParams(url.searchParams.get("nobots") === "1" ? "nobots=1" : ""));
  await applyBotFilter(filters, user.id, clientParam(request));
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

  const config = {
    conditions: parseConditions(url.searchParams.get("conditions")),
    withinDays: numParam(url.searchParams.get("withinDays"), SCREEN_DEFAULTS.withinDays),
    thresholdPct: numParam(url.searchParams.get("thresholdPct"), SCREEN_DEFAULTS.thresholdPct),
    withinBars: numParam(url.searchParams.get("withinBars"), SCREEN_DEFAULTS.withinBars),
    minVolume: numParam(url.searchParams.get("minVolume"), SCREEN_DEFAULTS.minVolume),
  };

  const metricName =
    metricParam === "conversions" ? await detectKeyMetric(propertyId, token) : "sessions";

  let rows: RawRow[];
  let timeZone: string | null;
  try {
    // Relative dates are read in the property's time zone, so the report ends
    // on the property's own today.
    ({ rows, timeZone } = await runReportWithMeta(propertyId, token, {
      dateRanges: [{ startDate: `${LOOKBACK_DAYS - 1}daysAgo`, endDate: "today" }],
      dimensions: [{ name: "date" }, { name: DIMENSIONS[dimParam] }],
      metrics: [{ name: metricName }],
      limit: 200000,
      ...pageFilterExpr(filters),
    }));
  } catch (err) {
    console.error("screen: GA4 report failed:", err);
    return NextResponse.json({ error: ga4FailureMessage(err) }, { status: 502 });
  }

  // The property's today (GA4's dates are in its time zone). Without the time
  // zone, assume the property is a day behind UTC, so no unfinished day is
  // ever judged as settled.
  const end = timeZone ? todayIn(timeZone) : addDays(todayUtc(), -1);
  const start = addDays(end, -(LOOKBACK_DAYS - 1));

  // Group into per-value daily maps plus a running total for ranking and floor.
  const byValue = new Map<string, { days: Map<string, number>; total: number }>();
  for (const r of rows) {
    const raw = r.dimensionValues?.[0]?.value ?? "";
    if (!/^\d{8}$/.test(raw)) continue;
    const date = parseGa4Date(raw);
    if (date < start || date > end) continue;
    const value = (r.dimensionValues?.[1]?.value ?? "").trim();
    if (!value || value.startsWith("(")) continue; // skip (not set) / (direct) etc.
    const n = Number(r.metricValues?.[0]?.value ?? 0);
    const entry = byValue.get(value) ?? { days: new Map(), total: 0 };
    entry.days.set(date, (entry.days.get(date) ?? 0) + n);
    entry.total += n;
    byValue.set(value, entry);
  }

  const totalValues = byValue.size;
  // Keep the top values by total metric to bound how many series we scan.
  const top = [...byValue.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, TOP_N);

  const items: ScreenItem[] = top.map(([value, entry]) => {
    const series: Point[] = [];
    let d = start;
    while (d <= end) {
      series.push({ date: d, value: entry.days.get(d) ?? 0 });
      d = addDays(d, 1);
    }
    return { value, series, total: entry.total };
  });

  const result = screen(items, config);

  return NextResponse.json({
    ...result,
    dimension: dimParam,
    metric: metricParam,
    metricName,
    totalValues,
    capped: totalValues > TOP_N,
    topN: TOP_N,
    range: { startDate: start, endDate: end },
    // The last day the scan judged: the days after it are still being filled in.
    checkedThrough: settledThrough(end),
    ranAt: new Date().toISOString(),
  });
}
