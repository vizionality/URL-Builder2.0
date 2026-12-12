// Calendar dates as "YYYY-MM-DD" strings, shared by every route, report and
// page. All arithmetic is UTC, so adding 7 days always lands on the same
// weekday and a daylight saving change can never shift a day.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

// A real calendar date: "2026-02-28" yes, "2026-02-31" and "2026-2-3" no.
export function isIsoDate(v: unknown): v is string {
  const m = typeof v === "string" ? ISO_DATE.exec(v) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

// A date from a query parameter, or `fallback` when it's missing or not a
// real calendar date.
export function dateParam(v: string | null | undefined, fallback: string): string {
  return isIsoDate(v) ? v : fallback;
}

function toUtcMs(iso: string): number {
  const m = ISO_DATE.exec(iso);
  if (!m) throw new Error(`Invalid ISO date "${iso}" (expected yyyy-mm-dd).`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

// `n` days after `iso` (before it when n is negative).
export function addDays(iso: string, n: number): string {
  return new Date(toUtcMs(iso) + n * DAY_MS).toISOString().slice(0, 10);
}

// Whole days from a to b (b - a).
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

// 0 = Sunday ... 6 = Saturday.
export function weekdayOf(iso: string): number {
  return new Date(toUtcMs(iso)).getUTCDay();
}

// Today in UTC.
export function todayUtc(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

// Today in a time zone ("America/New_York"): GA4 properties and Google Ads
// accounts report each day in their own zone. A missing or unknown zone is UTC.
export function todayIn(timeZone: string | null | undefined, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return todayUtc(now);
  }
}

// Today on this device's clock, for date pickers: the day the person means by
// "today", which a server's UTC day can be a day ahead of or behind.
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// A moment in the viewer's own time zone, short: "Oct 3, 4:05 PM". "" when
// it's missing or not a date.
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
