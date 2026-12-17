// Form submissions on the monthly report (nonprofit clients): the month's
// totals against the month before and a year earlier, by kind of form, the
// campaigns that brought the most, and cost per sign-up against Google Ads and
// Meta spend. Pure and browser-safe (lib/client-report-data.ts reads the
// rows), unit-tested.
import { asRoiRows, summarizeSubmissions, type StoredSubmission, type SubmissionTotals } from "@/lib/form-submissions";
import { summarizeRoi, type RoiRow, type SpendRow } from "@/lib/donation-roi";
import type { Period } from "@/lib/explain";

export const REPORT_FORM_CAMPAIGNS = 10;

export type ReportFormGroup = SubmissionTotals & {
  key: string;
  label: string;
  // Submissions the month before; null when it had none.
  previous: number | null;
  tagged?: boolean;
};

export type ReportForms = {
  state: "ok";
  current: SubmissionTotals;
  // Null when there were no submissions then.
  previous: SubmissionTotals | null;
  lastYear: SubmissionTotals | null;
  kinds: ReportFormGroup[];
  campaigns: ReportFormGroup[];
  // Cost per sign-up by channel, this month and the month before; null
  // without Google Ads or Meta linked.
  ads: { channels: RoiRow[]; previous: RoiRow[]; notes: string[]; currency: string | null } | null;
};

const NEVER = "9999-12-31";

export function formsReport(
  rows: StoredSubmission[],
  p: { current: Period; previous: Period; lastYear: Period },
  spend: { current: SpendRow[]; previous: SpendRow[]; notes: string[]; currency: string | null } | null
): ReportForms {
  const sum = (q: Period, before?: Period) => summarizeSubmissions(rows, { start: q.start, end: q.end, prevStart: before?.start ?? NEVER, prevEnd: before?.end ?? NEVER });
  const inAny = (q: Period) => rows.some((r) => {
    const d = String(r.submitted_at).slice(0, 10);
    return d >= q.start && d <= q.end;
  });
  const now = sum(p.current, p.previous);
  const before = sum(p.previous);
  const ly = sum(p.lastYear);
  const was = (list: { key: string; submissions: number }[]) => new Map(list.map((g) => [g.key, g.submissions]));
  const kindsBefore = was(before.kinds);
  const campaignsBefore = was(before.campaigns);
  const roi = asRoiRows(rows);
  return {
    state: "ok",
    current: now.totals,
    previous: inAny(p.previous) ? now.previous : null,
    lastYear: inAny(p.lastYear) ? ly.totals : null,
    kinds: now.kinds.map((k) => ({ ...k, previous: kindsBefore.get(k.key) ?? null })),
    campaigns: now.campaigns.slice(0, REPORT_FORM_CAMPAIGNS).map((c) => ({
      key: c.key,
      label: c.label,
      tagged: c.tagged,
      submissions: c.submissions,
      supporters: c.supporters,
      newSupporters: c.newSupporters,
      previous: campaignsBefore.get(c.key) ?? null,
    })),
    ads: spend
      ? {
          channels: summarizeRoi(roi.rows, spend.current, { start: p.current.start, end: p.current.end, firstSeen: roi.firstSeen }).channels,
          previous: summarizeRoi(roi.rows, spend.previous, { start: p.previous.start, end: p.previous.end, firstSeen: roi.firstSeen }).channels,
          notes: spend.notes,
          currency: spend.currency,
        }
      : null,
  };
}
