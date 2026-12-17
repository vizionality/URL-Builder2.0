// Donations on the monthly report (nonprofit clients): the month's totals
// against the month before and a year earlier, the campaigns that raised the
// most, and cost per donor against Google Ads and Meta spend. Pure and
// browser-safe (lib/client-report-data.ts reads the rows), unit-tested.
import { summarizeDonations, type DonationTotals, type StoredDonation } from "@/lib/donations";
import { summarizeRoi, type RoiRow, type SpendRow } from "@/lib/donation-roi";
import type { Period } from "@/lib/explain";

// The most report campaigns listed.
export const REPORT_DONATION_CAMPAIGNS = 10;

export type ReportDonationCampaign = {
  key: string;
  label: string;
  // From a tagged link (utm_campaign), else the platform's own campaign.
  tagged: boolean;
  raised: number;
  donations: number;
  donors: number;
  firstTime: number;
  // Raised the month before; null when it had no donations then.
  previousRaised: number | null;
};

export type ReportDonations = {
  state: "ok";
  // The currency most donations use; the rest are counted aside.
  currency: string | null;
  otherCurrencies: number;
  current: DonationTotals;
  // Null when there were no donations then.
  previous: DonationTotals | null;
  lastYear: DonationTotals | null;
  campaigns: ReportDonationCampaign[];
  // Cost per donor by channel, this month and the month before; null when the
  // client has neither Google Ads nor Meta linked.
  // `byName`: Bloomerang gifts counted for an ad campaign by their appeal's
  // name (missing on reports cached before it).
  ads: { channels: RoiRow[]; previous: RoiRow[]; notes: string[]; byName?: number } | null;
};

const NEVER = "9999-12-31";

function adsPart(
  rows: StoredDonation[],
  spend: { current: SpendRow[]; previous: SpendRow[]; notes: string[] },
  p: { current: Period; previous: Period },
  firstSeen: Map<string, string>
): NonNullable<ReportDonations["ads"]> {
  const now = summarizeRoi(rows, spend.current, { start: p.current.start, end: p.current.end, firstSeen });
  const before = summarizeRoi(rows, spend.previous, { start: p.previous.start, end: p.previous.end, firstSeen });
  return { channels: now.channels, previous: before.channels, notes: spend.notes, byName: now.byName };
}

// The currency most of the rows use ("" for rows without one).
export function mainCurrency(rows: StoredDonation[]): string {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.currency ?? "", (counts.get(r.currency ?? "") ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
}

export function donationsReport(
  rows: StoredDonation[],
  p: { current: Period; previous: Period; lastYear: Period },
  firstSeen: Map<string, string>,
  spend: { current: SpendRow[]; previous: SpendRow[]; notes: string[] } | null
): ReportDonations {
  const currency = mainCurrency(rows);
  const mine = rows.filter((r) => (r.currency ?? "") === currency);
  const inAny = (q: Period) => rows.some((r) => {
    const d = String(r.donated_at).slice(0, 10);
    return d >= q.start && d <= q.end;
  });
  const now = summarizeDonations(mine, { start: p.current.start, end: p.current.end, prevStart: p.previous.start, prevEnd: p.previous.end, firstSeen });
  const before = summarizeDonations(mine, { start: p.previous.start, end: p.previous.end, prevStart: NEVER, prevEnd: NEVER, firstSeen });
  const ly = summarizeDonations(mine, { start: p.lastYear.start, end: p.lastYear.end, prevStart: NEVER, prevEnd: NEVER, firstSeen });
  const prevRaised = new Map(before.campaigns.map((c) => [c.key, c.raised]));
  const otherCurrencies = rows.filter((r) => {
    const d = String(r.donated_at).slice(0, 10);
    return (r.currency ?? "") !== currency && d >= p.current.start && d <= p.current.end;
  }).length;
  return {
    state: "ok",
    currency: currency || null,
    otherCurrencies,
    current: now.totals,
    previous: inAny(p.previous) ? before.totals : null,
    lastYear: inAny(p.lastYear) ? ly.totals : null,
    campaigns: now.campaigns.slice(0, REPORT_DONATION_CAMPAIGNS).map((c) => ({
      key: c.key,
      label: c.label,
      tagged: c.tagged,
      raised: c.raised,
      donations: c.donations,
      donors: c.donors,
      firstTime: c.firstTime,
      previousRaised: prevRaised.get(c.key) ?? null,
    })),
    ads: spend ? adsPart(mine, spend, p, firstSeen) : null,
  };
}
