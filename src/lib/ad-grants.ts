// Google Ad Grants check: an Ad Grants account's months against the program's
// rules, from the synced daily campaign rows only (never a Google Ads request).
// Pure, unit-tested (test/ad-grants.test.ts). Months are calendar months in the
// account's own time zone, as the synced rows' dates are; only complete days
// count (through the day before the last sync), and days before the synced
// data starts are unknown, never zero.
import { addDays } from "@/lib/dates";
import type { AdsStoredRow } from "@/lib/google-ads-report";

// Google's rules (checked December 2026): an account click-through rate of 5%
// each month, two months in a row under it can deactivate the account until
// it's fixed; at least 1 conversion a month; up to $329 a day (about $10,000
// a month) in US dollars.
export const MIN_CTR = 0.05;
export const GRANT_DAILY_USD = 329;
// The current month and the 12 before it.
export const GRANT_MONTHS = 13;

export const GRANT_LINKS = {
  policy: "https://support.google.com/nonprofits/answer/117827",
  ctr: "https://support.google.com/nonprofits/answer/7651240",
  compliance: "https://support.google.com/nonprofits/answer/9314402",
  website: "https://support.google.com/nonprofits/answer/1657899",
  budget: "https://support.google.com/nonprofits/answer/1332166",
  reactivation: "https://support.google.com/grants/contact/Request_for_reactivation_cases_2",
} as const;

// The rules the synced data can't check, for the team to confirm on the page
// (a tick saves who and when). Each is due again `everyDays` after its last
// tick, and one never ticked is due now: the Anomalies tab and the daily email
// remind the team (`checklistDue`, lib/ad-grants-alerts.ts).
export type ManualRuleId = "survey" | "active" | "website" | "conversions";
export const MANUAL_RULES: { id: ManualRuleId; title: string; text: string; href: string; everyDays: number; every: string }[] = [
  {
    id: "survey",
    title: "Yearly program survey",
    text: "Google sends every grantee a program survey once a year. Fill it in when it arrives, or the grant can be paused.",
    href: GRANT_LINKS.compliance,
    everyDays: 365,
    every: "once a year",
  },
  {
    id: "active",
    title: "Keep the account active",
    text: "Log in at least once a month and make a change at least every 90 days, so the account doesn't look abandoned.",
    href: GRANT_LINKS.policy,
    everyDays: 30,
    every: "every month",
  },
  {
    id: "website",
    title: "Website rules",
    text: "Ads must lead to the organization's own website, with clear, useful content about its mission and no commercial focus.",
    href: GRANT_LINKS.website,
    everyDays: 180,
    every: "every 6 months",
  },
  {
    id: "conversions",
    title: "Conversions that mean something",
    text: "Count real actions (donations, sign-ups, contact forms), not page views or time on site, and use conversion-based bidding.",
    href: GRANT_LINKS.policy,
    everyDays: 90,
    every: "every 3 months",
  },
];

export const isManualRuleId = (v: unknown): v is ManualRuleId => MANUAL_RULES.some((r) => r.id === v);

// The last tick of a rule on an account.
export type ChecklistTick = { rule: ManualRuleId; doneOn: string; doneBy: string | null };

export type ChecklistItem = { rule: ManualRuleId; doneOn: string | null; doneBy: string | null; dueOn: string; due: boolean };

// Each rule with its last tick and when it's due again (today when never ticked).
export function checklistDue(ticks: ChecklistTick[], today: string): ChecklistItem[] {
  return MANUAL_RULES.map((r) => {
    const t = ticks.find((x) => x.rule === r.id);
    const dueOn = t ? addDays(t.doneOn, r.everyDays) : today;
    return { rule: r.id, doneOn: t?.doneOn ?? null, doneBy: t?.doneBy ?? null, dueOn, due: dueOn <= today };
  });
}

export type GrantRow = Pick<AdsStoredRow, "date" | "channel_type" | "cost_micros" | "impressions" | "clicks" | "conversions">;

export type GrantMonth = {
  month: string; // YYYY-MM
  daysInMonth: number;
  // The days counted: synced and complete. Null when there are none.
  from: string | null;
  through: string | null;
  daysCounted: number;
  // full: every day of the month; partial: some (the month under way, the
  // month the synced data starts in, or one the last sync hasn't finished);
  // none: unknown.
  coverage: "full" | "partial" | "none";
  current: boolean;
  impressions: number;
  clicks: number;
  // Click-through rate without Smart campaigns, which Google leaves out of
  // the 5% rule. Null without impressions or days.
  ctr: number | null;
  conversions: number;
  spend: number; // in the account's currency
  budget: number; // the grant for the month, in US dollars
  // The month under way at its pace so far.
  projected: number | null;
  // What went or will go unused of the budget; null when unknown.
  unused: number | null;
};

export type CtrStatus = "on_target" | "at_risk" | "under_last_month" | "two_months" | "unknown";
export type ConversionStatus = "ok" | "none_last_month" | "none_yet" | "unknown";

export type GrantCheck = {
  months: GrantMonth[]; // newest first
  ctrStatus: CtrStatus;
  conversionStatus: ConversionStatus;
};

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

export function monthDays(month: string): { first: string; last: string; days: number } {
  const first = `${month}-01`;
  const last = addDays(`${shiftMonth(month, 1)}-01`, -1);
  return { first, last, days: Number(last.slice(8, 10)) };
}

// The first day of the oldest month the check shows.
export function grantFrom(today: string, count = GRANT_MONTHS): string {
  return `${shiftMonth(monthOf(today), -(count - 1))}-01`;
}

const below = (m: GrantMonth | undefined) => Boolean(m && m.ctr !== null && m.ctr < MIN_CTR);

// The months from the one `today` is in back GRANT_MONTHS - 1, newest first,
// with where the account stands. dataStart / dataEnd: the first and last
// complete day of synced data (null before the first sync).
export function grantCheck(
  rows: GrantRow[],
  o: { today: string; dataStart: string | null; dataEnd: string | null; count?: number }
): GrantCheck {
  const thisMonth = monthOf(o.today);
  const months: GrantMonth[] = [];
  const byMonth = new Map<string, GrantMonth & { ctrImpressions: number; ctrClicks: number }>();
  for (let i = 0; i < (o.count ?? GRANT_MONTHS); i++) {
    const month = shiftMonth(thisMonth, -i);
    const { first, last, days } = monthDays(month);
    const from = o.dataStart && o.dataStart > first ? o.dataStart : first;
    const through = o.dataEnd && o.dataEnd < last ? o.dataEnd : last;
    const known = Boolean(o.dataStart && o.dataEnd) && from <= through;
    const m = {
      month,
      daysInMonth: days,
      from: known ? from : null,
      through: known ? through : null,
      daysCounted: known ? Math.round((Date.parse(through) - Date.parse(from)) / 86_400_000) + 1 : 0,
      coverage: !known ? "none" : from === first && through === last ? "full" : "partial",
      current: month === thisMonth,
      impressions: 0,
      clicks: 0,
      ctr: null,
      conversions: 0,
      spend: 0,
      budget: GRANT_DAILY_USD * days,
      projected: null,
      unused: null,
      ctrImpressions: 0,
      ctrClicks: 0,
    } as GrantMonth & { ctrImpressions: number; ctrClicks: number };
    byMonth.set(month, m);
  }

  for (const r of rows) {
    const date = String(r.date).slice(0, 10);
    const m = byMonth.get(monthOf(date));
    if (!m || !m.from || !m.through || date < m.from || date > m.through) continue;
    const impressions = num(r.impressions);
    const clicks = num(r.clicks);
    m.impressions += impressions;
    m.clicks += clicks;
    if (r.channel_type !== "SMART") {
      m.ctrImpressions += impressions;
      m.ctrClicks += clicks;
    }
    m.conversions += num(r.conversions);
    m.spend += num(r.cost_micros) / 1_000_000;
  }

  for (const { ctrImpressions, ctrClicks, ...m } of byMonth.values()) {
    m.ctr = ctrImpressions > 0 ? ctrClicks / ctrImpressions : null;
    if (m.current && m.daysCounted > 0) {
      m.projected = (m.spend / m.daysCounted) * m.daysInMonth;
      m.unused = Math.max(0, m.budget - m.projected);
    } else if (!m.current && m.coverage === "full") {
      m.unused = Math.max(0, m.budget - m.spend);
    }
    months.push(m);
  }

  const [cur, last, before] = months;
  const ctrStatus: CtrStatus =
    below(last) && below(before)
      ? "two_months"
      : below(last)
        ? "under_last_month"
        : below(cur)
          ? "at_risk"
          : cur?.ctr != null || last?.ctr != null
            ? "on_target"
            : "unknown";
  const conversionStatus: ConversionStatus =
    last && last.daysCounted > 0 && last.conversions === 0
      ? "none_last_month"
      : cur && cur.daysCounted > 0 && cur.conversions === 0
        ? "none_yet"
        : (last?.daysCounted ?? 0) > 0 || (cur?.daysCounted ?? 0) > 0
          ? "ok"
          : "unknown";
  return { months, ctrStatus, conversionStatus };
}

export const CTR_STATUS_TEXT: Record<CtrStatus, { label: string; tone: "good" | "warn" | "bad" | "neutral"; text: string }> = {
  on_target: { label: "On target", tone: "good", text: "The account's click-through rate is at or above 5%." },
  at_risk: {
    label: "At risk this month",
    tone: "warn",
    text: "This month's click-through rate is under 5% so far. Pause or improve keywords with a low rate before the month ends.",
  },
  under_last_month: {
    label: "Under 5% last month",
    tone: "bad",
    text: "Last month ended under 5%. Another month under it and Google can deactivate the account until it's fixed.",
  },
  two_months: {
    label: "Under 5% two months in a row",
    tone: "bad",
    text: "Google can deactivate the account now. Fix the low click-through keywords, then ask Google to reactivate it if it was.",
  },
  unknown: { label: "Not known yet", tone: "neutral", text: "There's no synced data with impressions for this month or last month yet." },
};
