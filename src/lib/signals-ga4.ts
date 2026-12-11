// GA4 reads shared by the Signals and Anomalies routes (server-only): one
// runReport call, the key event metric name the property accepts, and the
// dense daily series the indicator engine expects.
import type { Point, RateSample } from "@/lib/indicators/types";
import { addDays } from "@/lib/indicators/dates";

const DATA_API = "https://analyticsdata.googleapis.com/v1beta";

// How many days of history to pull. The engine needs at least 56 days for
// seasonal factors; 400 gives room for slow moving averages and long baselines
// while staying inside GA4's standard retention.
export const LOOKBACK_DAYS = 400;

export function todayUtcIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export type RawRow = { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] };

// A failed runReport, with Google's HTTP status (403: the login lost access).
export class Ga4ReportError extends Error {
  readonly status: number;
  constructor(status: number, detail: string) {
    super(`GA4 runReport ${status}: ${detail}`);
    this.name = "Ga4ReportError";
    this.status = status;
  }
}

// The rows plus the property's time zone, which GA4's dates are in.
export async function runReportWithMeta(
  propertyId: string,
  token: string,
  body: unknown
): Promise<{ rows: RawRow[]; timeZone: string | null }> {
  const res = await fetch(`${DATA_API}/properties/${propertyId}:runReport`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Ga4ReportError(res.status, await res.text());
  const data = await res.json();
  const timeZone = typeof data?.metadata?.timeZone === "string" ? (data.metadata.timeZone as string) : null;
  return { rows: (data.rows ?? []) as RawRow[], timeZone };
}

export async function runReport(propertyId: string, token: string, body: unknown): Promise<RawRow[]> {
  return (await runReportWithMeta(propertyId, token, body)).rows;
}

// GA4 renamed `conversions` to `keyEvents`; probe which the property accepts.
export async function detectKeyMetric(propertyId: string, token: string): Promise<string> {
  for (const name of ["keyEvents", "conversions"]) {
    try {
      const res = await fetch(`${DATA_API}/properties/${propertyId}:runReport`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          dateRanges: [{ startDate: "7daysAgo", endDate: "yesterday" }],
          metrics: [{ name }],
        }),
      });
      if (res.ok) return name;
    } catch {
      // try next
    }
  }
  return "keyEvents";
}

// Fill every day in [start, end] so the engine sees a dense series (GA4 omits
// zero-traffic days). Missing days become value 0 / zero samples.
export function densify(
  start: string,
  end: string,
  byDate: Map<string, { value: number; successes: number; trials: number }>
): { series: Point[]; samples: RateSample[] } {
  const series: Point[] = [];
  const samples: RateSample[] = [];
  let d = start;
  while (d <= end) {
    const hit = byDate.get(d) ?? { value: 0, successes: 0, trials: 0 };
    series.push({ date: d, value: hit.value });
    samples.push({ date: d, successes: hit.successes, trials: hit.trials });
    d = addDays(d, 1);
  }
  return { series, samples };
}
