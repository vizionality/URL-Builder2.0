// Form submissions (nonprofit clients): petitions, messages to officials,
// calls, surveys, sign-ups, forms and e-cards from the client's CRM, the same
// way across CRMs (each CRM's reader maps its own form codes to a FormKind).
// Pure and browser-safe, unit-tested.
import { addDays } from "@/lib/dates";
import type { StoredDonation } from "@/lib/donations";

export const FORM_KINDS = ["petition", "message", "call", "survey", "signup", "form", "ecard", "other"] as const;
export type FormKind = (typeof FORM_KINDS)[number];

export const FORM_KIND_LABELS: Record<FormKind, string> = {
  petition: "Petitions",
  message: "Messages to officials",
  call: "Calls to officials",
  survey: "Surveys",
  signup: "Email sign-ups",
  form: "Forms",
  ecard: "E-cards",
  other: "Other",
};

// The CRMs submissions come from.
export const FORM_SOURCES = ["engagingnetworks"] as const;
export type FormSource = (typeof FORM_SOURCES)[number];

// One submission as a CRM reader hands it over (never a name, email or address).
export type Submission = {
  externalId: string;
  submittedAt: string; // ISO timestamp
  kind: FormKind;
  formType: string;
  pageId: string | null;
  pageName: string | null;
  supporterKey: string | null;
  newSupporter: boolean;
  appealCode: string | null;
  utm: { source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null };
};

export type StoredSubmission = {
  submitted_at: string;
  form_kind: FormKind;
  page_name: string | null;
  supporter_key: string | null;
  new_supporter: boolean;
  appeal_code: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
};

export type SubmissionTotals = { submissions: number; supporters: number; newSupporters: number };

export type SubmissionGroup = SubmissionTotals & { key: string; label: string };

export type CampaignGroup = SubmissionGroup & { source: string | null; medium: string | null; tagged: boolean };

export type SubmissionSummary = {
  totals: SubmissionTotals;
  previous: SubmissionTotals;
  daily: { date: string; submissions: number; newSupporters: number }[];
  kinds: SubmissionGroup[];
  pages: SubmissionGroup[];
  campaigns: CampaignGroup[];
};

type Acc = { submissions: number; supporters: Set<string>; newSupporters: Set<string> };
const acc = (): Acc => ({ submissions: 0, supporters: new Set(), newSupporters: new Set() });
const totals = (a: Acc): SubmissionTotals => ({ submissions: a.submissions, supporters: a.supporters.size, newSupporters: a.newSupporters.size });

// Sums for [start, end] (days in UTC) against the period before: by form
// kind, by page, and by campaign (the utm_campaign, else the page name). A
// submission without a supporter code counts as its own supporter.
export function summarizeSubmissions(
  rows: StoredSubmission[],
  o: { start: string; end: string; prevStart: string; prevEnd: string }
): SubmissionSummary {
  const now = acc();
  const before = acc();
  const days = new Map<string, { date: string; submissions: number; newSupporters: number }>();
  for (let d = o.start; d <= o.end; d = addDays(d, 1)) days.set(d, { date: d, submissions: 0, newSupporters: 0 });
  const kinds = new Map<string, Acc & { label: string }>();
  const pages = new Map<string, Acc & { label: string }>();
  const campaigns = new Map<string, Acc & { label: string; source: string | null; medium: string | null; tagged: boolean }>();
  let anon = 0;
  const add = (a: Acc, who: string, isNew: boolean) => {
    a.submissions++;
    a.supporters.add(who);
    if (isNew) a.newSupporters.add(who);
  };
  for (const r of rows) {
    const day = String(r.submitted_at).slice(0, 10);
    const who = r.supporter_key ?? `anon:${anon++}`;
    if (day >= o.prevStart && day <= o.prevEnd) add(before, who, r.new_supporter);
    if (day < o.start || day > o.end) continue;
    add(now, who, r.new_supporter);
    const dd = days.get(day);
    if (dd) {
      dd.submissions++;
      if (r.new_supporter) dd.newSupporters++;
    }
    const kind = FORM_KIND_LABELS[r.form_kind] ? r.form_kind : "other";
    if (!kinds.has(kind)) kinds.set(kind, { ...acc(), label: FORM_KIND_LABELS[kind] });
    add(kinds.get(kind)!, who, r.new_supporter);
    const page = r.page_name || "Unnamed page";
    const pk = page.toLowerCase();
    if (!pages.has(pk)) pages.set(pk, { ...acc(), label: page });
    add(pages.get(pk)!, who, r.new_supporter);
    const tagged = Boolean(r.utm_campaign);
    const label = r.utm_campaign || r.page_name || "Not from a tagged link";
    const ck = `${tagged ? "u" : "p"}:${label.toLowerCase()}`;
    if (!campaigns.has(ck)) campaigns.set(ck, { ...acc(), label, source: r.utm_source, medium: r.utm_medium, tagged });
    add(campaigns.get(ck)!, who, r.new_supporter);
  }
  const sorted = <T extends SubmissionGroup>(list: T[]) => list.sort((a, b) => b.submissions - a.submissions || a.label.localeCompare(b.label));
  return {
    totals: totals(now),
    previous: totals(before),
    daily: [...days.values()],
    kinds: sorted([...kinds].map(([key, a]) => ({ key, label: a.label, ...totals(a) }))),
    pages: sorted([...pages].map(([key, a]) => ({ key, label: a.label, ...totals(a) }))),
    campaigns: sorted([...campaigns].map(([key, a]) => ({ key, label: a.label, source: a.source, medium: a.medium, tagged: a.tagged, ...totals(a) }))),
  };
}

// Submissions in the shape cost per donor reads (lib/donation-roi.ts), so cost
// per sign-up is worked out the same way: each submission is a "donation" of
// nothing, its supporter the donor, first seen the day a new supporter signed.
export function asRoiRows(rows: StoredSubmission[]): { rows: StoredDonation[]; firstSeen: Map<string, string> } {
  const firstSeen = new Map<string, string>();
  const out = rows.map((r): StoredDonation => {
    const day = String(r.submitted_at).slice(0, 10);
    if (r.new_supporter && r.supporter_key && !firstSeen.has(r.supporter_key)) firstSeen.set(r.supporter_key, day);
    return {
      donated_at: r.submitted_at,
      amount: 0,
      currency: null,
      recurring: false,
      donor_key: r.supporter_key,
      campaign: r.page_name,
      utm_source: r.utm_source,
      utm_medium: r.utm_medium,
      utm_campaign: r.utm_campaign,
    };
  });
  return { rows: out, firstSeen };
}
