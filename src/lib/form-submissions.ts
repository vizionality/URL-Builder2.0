// Form submissions (nonprofit clients): petitions, messages to officials,
// calls, surveys, sign-ups, forms and e-cards from the client's CRM, the same
// way across CRMs (each CRM's reader maps its own form codes to a FormKind).
// Pure and browser-safe, unit-tested.
import { addDays } from "@/lib/dates";
import { parseDelimited } from "@/lib/bulk-import";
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
export const FORM_SOURCES = ["engagingnetworks", "everyaction", "actionnetwork"] as const;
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

// ---------- Engaging Networks' export files (browser-safe) ----------

// Engaging Networks' form codes read here, and the shared kind each one is.
export const EN_FORM_TYPES: Record<string, FormKind> = {
  PET: "petition",
  ETT: "message",
  TWT: "message",
  CTT: "call",
  SVY: "survey",
  EMS: "signup",
  DCF: "form",
  ECF: "ecard",
};

// The cells of one form row that are kept long enough to make a submission
// (the email only becomes a supporter code on the server).
export type EnRow = {
  supporterId: string;
  email: string;
  created: string;
  pageId: string;
  type: string;
  page: string;
  date: string;
  time: string;
  appeal: string;
  utm: string[];
};

// The most form rows one import takes.
export const MAX_EN_IMPORT_ROWS = 100_000;

// The delimiter the header line uses most (comma unless the account changed it).
export function delimiterOf(text: string): string {
  const nl = text.indexOf("\n");
  const head = nl < 0 ? text : text.slice(0, nl);
  let best = ",";
  let most = 0;
  for (const d of [",", "\t", "|", ";"]) {
    const n = head.split(d).length - 1;
    if (n > most) {
      best = d;
      most = n;
    }
  }
  return best;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

// An Engaging Networks transaction export (the Bulk Export API's file, or a
// query-builder export with the same column names): the form rows, how many
// rows it had, whether it has the UTM columns, and the columns it lacks.
export function readEnRows(text: string): { rows: EnRow[]; seen: number; utmColumns: boolean; missing: string[]; tooMany: boolean } {
  const table = parseDelimited(text.replace(/^\uFEFF/, ""), delimiterOf(text));
  if (!table.length) return { rows: [], seen: 0, utmColumns: false, missing: ["Campaign Type", "Campaign Date"], tooMany: false };
  const header = table[0].cells.map(norm);
  const col = (name: string) => header.indexOf(norm(name));
  const c = {
    supporterId: col("Supporter ID"),
    email: col("Supporter Email"),
    created: col("Date Created"),
    pageId: col("Campaign Number"),
    type: col("Campaign Type"),
    page: col("Campaign ID"),
    date: col("Campaign Date"),
    time: col("Campaign Time"),
    appeal: col("Campaign Data 35"),
    utm: [1, 2, 3, 4, 5].map((n) => col(`External Reference ${n}`)),
  };
  const missing = [
    ["Campaign Type", c.type],
    ["Campaign Date", c.date],
  ].flatMap(([name, i]) => (i === -1 ? [name as string] : []));
  const rows: EnRow[] = [];
  let tooMany = false;
  if (!missing.length) {
    for (const r of table.slice(1)) {
      const at = (i: number) => (i >= 0 ? (r.cells[i] ?? "").trim() : "");
      const type = at(c.type).toUpperCase();
      if (!EN_FORM_TYPES[type]) continue;
      if (rows.length >= MAX_EN_IMPORT_ROWS) {
        tooMany = true;
        break;
      }
      rows.push({
        supporterId: at(c.supporterId),
        email: at(c.email),
        created: at(c.created),
        pageId: at(c.pageId),
        type,
        page: at(c.page),
        date: at(c.date),
        time: at(c.time),
        appeal: at(c.appeal),
        utm: c.utm.map(at),
      });
    }
  }
  return { rows, seen: Math.max(0, table.length - 1), utmColumns: c.utm.some((i) => i >= 0), missing, tooMany };
}
