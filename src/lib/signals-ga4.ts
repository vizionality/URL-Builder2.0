// What the Signals, Screener and Anomalies routes share on top of the GA4
// reads in lib/ga4-api.ts: how far back they look, and the dense daily series
// the indicator engine expects.
import type { Point, RateSample } from "@/lib/indicators/types";
import { addDays } from "@/lib/dates";

// How many days of history to pull. The engine needs at least 56 days for
// seasonal factors; 400 gives room for slow moving averages and long baselines
// while staying inside GA4's standard retention.
export const LOOKBACK_DAYS = 400;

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
