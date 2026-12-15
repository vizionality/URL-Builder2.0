// Audiences page: who visits and converts, from GA4. The client's own GA4
// audiences (past donors, newsletter sign-ups) and its visitors by age,
// gender and interest, each with sessions, engagement, key events and
// revenue against the previous period. Pure, unit-tested (test/audiences.test.ts);
// the route reads GA4 (app/api/audiences/route.ts).
import { addDays, daysBetween } from "@/lib/dates";
import { costPerConversion, criterionLabel, ctr, roas, type AdsAudiencesState } from "@/lib/ads-audiences";

export type AudienceMetrics = { users: number; sessions: number; engagedSessions: number; keyEvents: number; revenue: number };

export const EMPTY: AudienceMetrics = { users: 0, sessions: 0, engagedSessions: 0, keyEvents: 0, revenue: 0 };

export type AudienceRow = {
  name: string;
  cur: AudienceMetrics;
  prev: AudienceMetrics;
  // GA4's own placeholders ("(other)", "unknown", "(not set)"): shown, but last.
  placeholder: boolean;
};

export type BreakdownId = "audiences" | "age" | "gender" | "interests";

export const BREAKDOWNS: { id: BreakdownId; dimension: string; label: string; limit: number }[] = [
  { id: "audiences", dimension: "audienceName", label: "Audience", limit: 200 },
  { id: "age", dimension: "userAgeBracket", label: "Age", limit: 20 },
  { id: "gender", dimension: "userGender", label: "Gender", limit: 10 },
  { id: "interests", dimension: "brandingInterest", label: "Interest", limit: 50 },
];

export type AudiencesResponse = {
  startDate: string;
  endDate: string;
  prevStart: string;
  prevEnd: string;
  ga4: { state: "ok" | "not_connected" | "no_property" | "error"; message?: string };
  currency: string | null;
  // Every session in the dates (audiences overlap, so they don't add up to it).
  total: { cur: AudienceMetrics; prev: AudienceMetrics } | null;
  audiences: AudienceRow[];
  age: AudienceRow[];
  gender: AudienceRow[];
  interests: AudienceRow[];
  // Google Ads audience results (synced rows only).
  ads: AdsAudiencesState;
};

// The same number of days just before the range.
export function previousRange(startDate: string, endDate: string): { prevStart: string; prevEnd: string } {
  const days = daysBetween(startDate, endDate) + 1;
  return { prevStart: addDays(startDate, -days), prevEnd: addDays(startDate, -1) };
}

const PLACEHOLDERS = new Set(["(other)", "(not set)", "unknown", "other", ""]);
export const isPlaceholder = (name: string) => PLACEHOLDERS.has(name.trim().toLowerCase());

// A report row as GA4's REST API returns it.
type RawRow = { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] };

const n = (r: RawRow, i: number) => Number(r.metricValues?.[i]?.value ?? 0) || 0;

// Metrics in the order the route asks for them: users, sessions, engaged
// sessions, key events, revenue.
export function metricsOf(r: RawRow): AudienceMetrics {
  return { users: n(r, 0), sessions: n(r, 1), engagedSessions: n(r, 2), keyEvents: n(r, 3), revenue: n(r, 4) };
}

// A report over two date ranges: GA4 adds a last dimension, "date_range_0"
// (the range) or "date_range_1" (the previous one). Rows by name, most
// sessions in the range first, placeholders last.
export function rowsByName(rows: RawRow[]): AudienceRow[] {
  const byName = new Map<string, AudienceRow>();
  for (const r of rows) {
    const name = r.dimensionValues?.[0]?.value ?? "";
    const which = r.dimensionValues?.[1]?.value;
    const row = byName.get(name) ?? { name, cur: { ...EMPTY }, prev: { ...EMPTY }, placeholder: isPlaceholder(name) };
    if (which === "date_range_1") row.prev = metricsOf(r);
    else row.cur = metricsOf(r);
    byName.set(name, row);
  }
  return [...byName.values()]
    .filter((r) => r.cur.sessions > 0 || r.prev.sessions > 0)
    .sort((a, b) => Number(a.placeholder) - Number(b.placeholder) || b.cur.sessions - a.cur.sessions || a.name.localeCompare(b.name));
}

// The totals report (no dimension but the date range).
export function totalsOf(rows: RawRow[]): { cur: AudienceMetrics; prev: AudienceMetrics } {
  const out = { cur: { ...EMPTY }, prev: { ...EMPTY } };
  for (const r of rows) {
    if (r.dimensionValues?.[0]?.value === "date_range_1") out.prev = metricsOf(r);
    else out.cur = metricsOf(r);
  }
  return out;
}

export const engagementRate = (m: AudienceMetrics) => (m.sessions ? m.engagedSessions / m.sessions : null);
export const keyEventRate = (m: AudienceMetrics) => (m.sessions ? m.keyEvents / m.sessions : null);

// Change against the previous period; null when it had none.
export function change(cur: number, prev: number): number | null {
  return prev > 0 ? (cur - prev) / prev : null;
}

// Whether age, gender and interests have anything to show: GA4 only fills
// them with Google signals on, and hides small groups, so a client can have
// only placeholders ("unknown").
export function hasDemographics(rows: AudienceRow[]): boolean {
  return rows.some((r) => !r.placeholder && r.cur.sessions > 0);
}

// The rows for the CSV, every breakdown one after another.
export function audiencesCsv(d: AudiencesResponse): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const pct = (v: number | null) => (v === null ? "" : (v * 100).toFixed(2));
  for (const b of BREAKDOWNS) {
    for (const r of d[b.id]) {
      out.push({
        Breakdown: b.label,
        Name: r.name,
        Users: String(r.cur.users),
        Sessions: String(r.cur.sessions),
        "Sessions (previous period)": String(r.prev.sessions),
        "Engagement rate %": pct(engagementRate(r.cur)),
        "Key events": String(r.cur.keyEvents),
        "Key event rate %": pct(keyEventRate(r.cur)),
        [`Revenue${d.currency ? ` (${d.currency})` : ""}`]: r.cur.revenue.toFixed(2),
      });
    }
  }
  if (d.ads.state === "ok") {
    const money = (v: number | null) => (v === null ? "" : v.toFixed(2));
    const parts: [string, typeof d.ads.audiences][] = [
      ["Google Ads audience", d.ads.audiences],
      ["Google Ads age", d.ads.age],
      ["Google Ads gender", d.ads.gender],
    ];
    for (const [label, rows] of parts) {
      for (const r of rows) {
        out.push({
          Breakdown: label,
          Name: r.name,
          Type: label === "Google Ads audience" ? criterionLabel(r.type) : "",
          [`Spend${d.ads.currency ? ` (${d.ads.currency})` : ""}`]: r.cost.toFixed(2),
          Impressions: String(r.impressions),
          Clicks: String(r.clicks),
          "CTR %": pct(ctr(r)),
          Conversions: r.conversions.toFixed(2),
          "Cost per conversion": money(costPerConversion(r)),
          "Conversion value": r.value.toFixed(2),
          ROAS: money(roas(r)),
        });
      }
    }
  }
  if (d.ads.state === "ok") {
    const money = (v: number | null) => (v === null ? "" : v.toFixed(2));
    const parts: [string, typeof d.ads.audiences][] = [
      ["Google Ads audience", d.ads.audiences],
      ["Google Ads age", d.ads.age],
      ["Google Ads gender", d.ads.gender],
    ];
    for (const [label, rows] of parts) {
      for (const r of rows) {
        out.push({
          Breakdown: label,
          Name: r.name,
          Type: label === "Google Ads audience" ? criterionLabel(r.type) : "",
          [`Spend${d.ads.currency ? ` (${d.ads.currency})` : ""}`]: r.cost.toFixed(2),
          Impressions: String(r.impressions),
          Clicks: String(r.clicks),
          "CTR %": pct(ctr(r)),
          Conversions: r.conversions.toFixed(2),
          "Cost per conversion": money(costPerConversion(r)),
          "Conversion value": r.value.toFixed(2),
          ROAS: money(roas(r)),
        });
      }
    }
  }
  return out;
}

// The names of a client's audiences Claude reads in Campaign Plans (lib/audience-names.ts).
export type AudienceNames = { ga4: string[]; ads: string[] };

// The line Claude reads, or null when there are none.
export function audienceNamesText(n: AudienceNames): string | null {
  const parts = [
    n.ga4.length ? `GA4 audiences: ${n.ga4.join(" | ")}` : null,
    n.ads.length ? `Google Ads audience lists: ${n.ads.join(" | ")}` : null,
  ].filter(Boolean);
  return parts.length
    ? `The client's audiences (names only; suggest them in groups' audience fields where they fit, and don't invent others as if they existed):\n${parts.join("\n")}`
    : null;
}
