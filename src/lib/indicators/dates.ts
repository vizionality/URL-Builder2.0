// GA4 date formats and ISO weeks for the indicator engine. Plain date math
// (addDays, daysBetween, weekdayOf) lives in lib/dates.ts.
import { addDays, daysBetween, weekdayOf } from "@/lib/dates";

/** GA4 returns dates as "yyyymmdd"; normalize to ISO "yyyy-mm-dd". */
export function parseGa4Date(raw: string): string {
  if (!/^\d{8}$/.test(raw)) {
    throw new Error(`Invalid GA4 date "${raw}" (expected yyyymmdd).`);
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

/** ISO "yyyy-mm-dd" back to GA4 "yyyymmdd". */
export function toGa4Date(iso: string): string {
  return iso.replace(/-/g, "");
}

// ISO 8601 week: weeks start Monday, week 1 is the week containing the first
// Thursday of the year. Two functions matter for candles: the Monday a date
// belongs to, and a stable sortable week key.

/** The Monday (UTC) of the ISO week containing `iso`, as "yyyy-mm-dd". */
export function isoWeekMonday(iso: string): string {
  const wd = weekdayOf(iso); // 0=Sun..6=Sat
  // Days since Monday: Mon->0, Sun->6.
  const sinceMonday = (wd + 6) % 7;
  return addDays(iso, -sinceMonday);
}

/** Sortable ISO week key, e.g. "2026-W07". */
export function isoWeekKey(iso: string): string {
  // Anchor on the Thursday of this week: its calendar year is the ISO year.
  const thursday = addDays(isoWeekMonday(iso), 3);
  const isoYear = Number(thursday.slice(0, 4));
  // Week 1 is the week containing the first Thursday of the ISO year; find that
  // week's Thursday and count whole weeks from it.
  const firstThursday = addDays(isoWeekMonday(`${isoYear}-01-04`), 3);
  const week = Math.floor(daysBetween(firstThursday, thursday) / 7) + 1;
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}
