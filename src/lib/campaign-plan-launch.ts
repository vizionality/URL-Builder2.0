// Campaign plans going live. The launch steps the app lists from a plan (set
// up each campaign, import the Google Ads Editor file, put the tagged links on
// the Meta and LinkedIn ads, and the plan's own checklist), the dated
// reminders (turn a campaign on, pause it after its last day), the team's own
// steps, the Google Ads Editor file and the tagged links. Pure; the store, the
// routes, the daily email and the Launch tab share it.
//
// Nothing here is ever sent to an ad platform: people import the Editor file
// and set the campaigns up themselves.
import { addDays, daysBetween, isIsoDate } from "@/lib/dates";
import { buildUtmUrl } from "@/lib/utm";
import { plainLink } from "@/lib/content-bulk";
import { regularProjects, withNewProject } from "@/lib/social-posts";
import { ASSET_KINDS, ASSET_LABELS, PLATFORMS, SNIPPET_VALUES, adFormatOf, typeSpec, type AssetKind, type Platform } from "@/lib/campaign-plan-specs";
import { readBidding, readPins, readTargeting } from "@/lib/campaign-plan-settings";
import {
  DAYS_PER_MONTH,
  campaignBudget,
  campaignDates,
  cleanLine,
  cleanText,
  newId,
  type Keyword,
  type Plan,
  type PlanAsset,
  type PlanCampaign,
  type PlanStatus,
} from "@/lib/campaign-plans";
import { budgetText, dateRangeText, dayText, planFileName } from "@/lib/campaign-plan-text";
import { toCsv } from "@/lib/csv";
import type { BulkProjectsState, BulkRow } from "@/lib/types";

// ---------- Steps ----------

// editor: import the Editor file. check: a line of the plan's own checklist.
// setup: set a campaign up. links: put the tagged links on its ads. on: turn it
// on (a reminder on its first day). off: pause it (a reminder the day after its
// last). own: a step the team added.
export type StepKind = "editor" | "check" | "setup" | "links" | "on" | "off" | "own";

export type PlanStep = {
  key: string;
  kind: StepKind;
  text: string;
  // What it involves, a short line each.
  details: string[];
  // A reminder's day (YYYY-MM-DD); null: a step without a day.
  date: string | null;
  campaignId: string | null;
};

// What's saved for a step (campaign_plan_steps): its tick (who, when), a note,
// and for the team's own steps their text and day.
export type StepRecord = {
  key: string;
  text: string | null;
  date: string | null;
  note: string;
  doneAt: string | null;
  doneBy: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

// A step on the Launch tab: the plan's, or the team's own, with what's saved
// for it.
export type LaunchItem = PlanStep & {
  own: boolean;
  note: string;
  doneAt: string | null;
  doneBy: string | null;
  addedBy: string | null;
};

// The plans whose reminders count (in the sidebar and the daily email): the
// client approved them, or they're running.
export const LAUNCH_STATUSES: readonly PlanStatus[] = ["approved", "live"];
export const isLaunchStatus = (s: PlanStatus): boolean => LAUNCH_STATUSES.includes(s);

// A reminder this many days late still counts in the sidebar and the email;
// later ones stay on the plan's Launch tab only.
export const REMINDER_LATE_DAYS = 7;

export const STEP_TEXT_CHARS = 300;
export const STEP_NOTE_CHARS = 500;
export const MAX_OWN_STEPS = 100;

const KEY_RE = /^(?:editor|(?:check|setup|links|on|off):[A-Za-z0-9_-]{1,32}|own:[0-9a-f]{12})$/;

export const isStepKey = (v: unknown): v is string => typeof v === "string" && KEY_RE.test(v);
export const isOwnKey = (key: string): boolean => key.startsWith("own:");
export const ownKey = (): string => `own:${newId()}`;

export const cleanStepText = (v: unknown): string => cleanLine(v, STEP_TEXT_CHARS);
export const cleanStepNote = (v: unknown): string => cleanText(v, STEP_NOTE_CHARS);

export function cleanStepDate(v: unknown): string | null {
  if (!isIsoDate(v)) return null;
  const year = Number(v.slice(0, 4));
  return year >= 2000 && year <= 2100 ? v : null;
}

// A campaign's name in a step, or what it is while it has none.
export function campaignName(c: Pick<PlanCampaign, "name" | "platform" | "type">): string {
  return c.name.trim() || `the ${typeSpec(c.platform, c.type).label} campaign without a name`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// "ad group", "ad sets", "campaigns" (LinkedIn's groups).
function groupNoun(c: PlanCampaign, n: number): string {
  const one = typeSpec(c.platform, c.type).groupLabel.toLowerCase();
  return n === 1 ? one : `${one}s`;
}
const groupsWord = (c: PlanCampaign, n: number) => `${n} ${groupNoun(c, n)}`;

function firstLine(s: string, max = 160): string {
  const line = s.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

// The campaigns the Editor file builds: new Google Ads Search campaigns. One
// already running is left out, as an import can't tell its live ad groups,
// keywords and ads from the plan's and would change them.
export function editorCampaigns(plan: Plan): PlanCampaign[] {
  return plan.campaigns.filter((c) => c.platform === "google" && c.type === "search" && !c.existing);
}

const inEditorFile = (c: PlanCampaign) => c.platform === "google" && c.type === "search" && !c.existing;

// "4 sitelinks, 6 callouts"
export function assetsText(c: PlanCampaign): string {
  const counts = new Map<AssetKind, number>();
  for (const a of c.assets) counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1);
  return ASSET_KINDS.filter((k) => counts.has(k))
    .map((k) => plural(counts.get(k) as number, ASSET_LABELS[k].toLowerCase()))
    .join(", ");
}

// What the plan says to set: dates, budget, bidding, locations, goals.
function settingsLines(c: PlanCampaign, plan: Plan): string[] {
  const out: string[] = [];
  const { start, end } = campaignDates(c, plan);
  const dates = dateRangeText(start, end);
  if (dates) out.push(`Dates: ${dates}`);
  if (c.budget !== null) out.push(`Budget: ${budgetText(c, plan.currency)}`);
  if (c.bidding) out.push(`Bidding: ${c.bidding}`);
  if (c.locations) out.push(`Locations: ${firstLine(c.locations)}`);
  if (c.conversionGoals) out.push(`Conversion goals: ${firstLine(c.conversionGoals)}`);
  return out;
}

function counts(c: PlanCampaign) {
  let keywords = 0;
  let ads = 0;
  for (const g of c.groups) {
    keywords += g.keywords.length;
    ads += g.ads.length;
  }
  return { groups: c.groups.length, keywords, ads };
}

function setupStep(c: PlanCampaign, plan: Plan): PlanStep {
  const name = campaignName(c);
  const n = counts(c);
  const assets = assetsText(c);
  const details: string[] = [];
  let text: string;
  if (c.existing) {
    text = n.groups > 0 ? `Add the plan's ${groupNoun(c, n.groups)} to ${name}` : `Update ${name} for the plan`;
    if (n.groups > 0) details.push(`Already running: add the ${groupsWord(c, n.groups)} by hand, paused until the plan starts.`);
    details.push(...settingsLines(c, plan).filter((l) => !l.startsWith("Budget")));
    if (c.budget !== null) details.push(`Its budget for the plan: ${budgetText(c, plan.currency)}`);
  } else if (inEditorFile(c)) {
    text = `Set up ${name} in Google Ads`;
    details.push(
      n.groups > 0
        ? "Create in Google Ads on this tab makes it, paused, with its settings, assets, ad groups, keywords and ads (or import the Editor file)."
        : "Create in Google Ads on this tab makes it, paused, with its settings and assets (or import the Editor file).",
    );
    details.push(
      "Before you turn it on, set its conversion goals. With the Editor file, also set people in its locations and answer Google's EU political ads question in Editor.",
    );
    details.push(...settingsLines(c, plan));
  } else {
    text = c.platform === "other" ? `Set up ${name}` : `Set up ${name} in ${PLATFORMS[c.platform].label}`;
    if (n.groups > 0) details.push(`${groupsWord(c, n.groups)} with ${plural(n.ads, "ad")}.`);
    details.push(...settingsLines(c, plan));
  }
  if (assets) details.push(`Assets: ${assets}`);
  if (c.offer) details.push(`Offer: ${firstLine(c.offer)}`);
  return { key: `setup:${c.id}`, kind: "setup", text, details, date: null, campaignId: c.id };
}

function onStep(c: PlanCampaign, plan: Plan): PlanStep | null {
  const name = campaignName(c);
  const { start } = campaignDates(c, plan);
  const details: string[] = [];
  let text: string;
  if (c.existing) {
    const n = c.groups.length;
    if (n === 0 && c.budget === null) return null;
    text = `Start the plan's changes to ${name}`;
    if (n > 0) details.push(`Turn on the plan's ${groupNoun(c, n)}.`);
    if (c.budget !== null) details.push(`Set its budget to ${budgetText(c, plan.currency)}.`);
  } else if (c.startPaused || inEditorFile(c)) {
    text = `Turn on ${name}`;
    details.push(inEditorFile(c) ? "The Editor file imports it paused." : "It's set up paused.");
  } else {
    return null;
  }
  return { key: `on:${c.id}`, kind: "on", text, details, date: start, campaignId: c.id };
}

function offStep(c: PlanCampaign, plan: Plan): PlanStep | null {
  const { end } = campaignDates(c, plan);
  if (!end) return null;
  const name = campaignName(c);
  const details: string[] = [];
  let text: string;
  if (c.existing) {
    const n = c.groups.length;
    if (n === 0 && c.budget === null) return null;
    text = `End the plan's changes to ${name}`;
    if (n > 0) details.push(`Pause the plan's ${groupNoun(c, n)}.`);
    if (c.budget !== null) details.push("Set its budget back to what it was before the plan.");
    if (c.budgetNote) details.push(`Budget note: ${c.budgetNote}`);
    details.push(`The plan's last day for it was ${dayText(end)}.`);
  } else {
    text = `Pause ${name}`;
    details.push(`Its last day was ${dayText(end)}: pause it if it's still running.`);
  }
  // The day after its last day, so it runs all of it.
  return { key: `off:${c.id}`, kind: "off", text, details, date: addDays(end, 1), campaignId: c.id };
}

// The steps the app lists from the plan, in the plan's order: the Editor
// file, then each campaign's set-up, tagged links and its turn-on and pause
// reminders, then the plan's own checklist.
export function planSteps(plan: Plan): PlanStep[] {
  const out: PlanStep[] = [];
  const editor = editorCampaigns(plan);
  if (editor.length > 0) {
    out.push({
      key: "editor",
      kind: "editor",
      text: "Import the Google Ads Editor file and post it",
      details: [
        `${plural(editor.length, "Search campaign")}, imported paused: download the file below.`,
        "Check Editor's summary before you post: a campaign with the same name already in the account is changed instead of added.",
      ],
      date: null,
      campaignId: null,
    });
  }
  const links = taggedLinks(plan);
  for (const c of plan.campaigns) {
    out.push(setupStep(c, plan));
    const mine = links.filter((l) => l.campaignId === c.id);
    if (mine.length > 0) {
      const ready = mine.filter((l) => l.url).length;
      const lacking = mine.length - ready;
      const details =
        ready === 0
          ? [`${lacking === 1 ? "Its ad" : `Its ${lacking} ads`} can't have a tagged link yet: see why under Tagged links below.`]
          : [`${plural(ready, "tagged link")} under Tagged links below.`, ...(lacking ? [`${plural(lacking, "ad")} can't have one yet: see why there.`] : [])];
      out.push({ key: `links:${c.id}`, kind: "links", text: `Put the tagged links on the ads in ${campaignName(c)}`, details, date: null, campaignId: c.id });
    }
    const on = onStep(c, plan);
    if (on) out.push(on);
    const off = offStep(c, plan);
    if (off) out.push(off);
  }
  for (const line of plan.checklist) {
    out.push({ key: `check:${line.id}`, kind: "check", text: line.text, details: [], date: null, campaignId: null });
  }
  return out;
}

// ---------- The Launch tab ----------

// The plan's steps with what's saved for them, then the team's own (oldest
// first). Saved ticks of steps the plan no longer has are left out.
export function launchItems(plan: Plan, records: StepRecord[]): LaunchItem[] {
  const byKey = new Map(records.map((r) => [r.key, r]));
  const items: LaunchItem[] = planSteps(plan).map((s) => {
    const r = byKey.get(s.key);
    return { ...s, own: false, note: r?.note ?? "", doneAt: r?.doneAt ?? null, doneBy: r?.doneBy ?? null, addedBy: null };
  });
  const own = records.filter((r) => isOwnKey(r.key) && r.text).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const r of own) {
    items.push({
      key: r.key,
      kind: "own",
      text: r.text as string,
      details: [],
      date: r.date,
      campaignId: null,
      own: true,
      note: r.note,
      doneAt: r.doneAt,
      doneBy: r.doneBy,
      addedBy: r.createdBy,
    });
  }
  return items;
}

export type ReminderState = "done" | "late" | "today" | "soon";

export function reminderState(item: Pick<LaunchItem, "date" | "doneAt">, today: string): ReminderState {
  if (item.doneAt) return "done";
  if (!item.date || item.date > today) return "soon";
  return item.date === today ? "today" : "late";
}

// The Launch tab's two lists: reminders (dated, by day) and the other steps (in
// the plan's order).
export function splitLaunch(items: LaunchItem[]): { reminders: LaunchItem[]; steps: LaunchItem[] } {
  const reminders = items.filter((i) => i.date).sort((a, b) => (a.date as string).localeCompare(b.date as string));
  return { reminders, steps: items.filter((i) => !i.date) };
}

// The Launch tab's count: the reminders due by `today` (however late) that
// nobody ticked, while the plan is approved or live.
export function remindersDue(items: LaunchItem[], status: PlanStatus, today: string): number {
  if (!isLaunchStatus(status)) return 0;
  return items.filter((i) => {
    const s = reminderState(i, today);
    return s === "today" || s === "late";
  }).length;
}

export function launchProgress(items: LaunchItem[]): { done: number; total: number } {
  return { done: items.filter((i) => i.doneAt).length, total: items.length };
}

// "Today", "1 day late", "3 days late", "Tomorrow", "In 5 days".
export function whenText(date: string, today: string): string {
  const d = daysBetween(today, date);
  if (d === 0) return "Today";
  if (d === 1) return "Tomorrow";
  if (d > 1) return `In ${d} days`;
  return d === -1 ? "1 day late" : `${-d} days late`;
}

// ---------- Reminders (the sidebar and the daily email) ----------

// A dated step as the plans table keeps it beside the plan (launch_reminders),
// so the sidebar and the daily email don't read whole plans.
export type ReminderEntry = { key: string; date: string; text: string };

export function planReminders(plan: Plan): ReminderEntry[] {
  return planSteps(plan).flatMap((s) => (s.date ? [{ key: s.key, date: s.date, text: s.text }] : []));
}

// The column as saved; null when it hasn't been worked out for this plan yet.
export function cleanReminders(v: unknown): ReminderEntry[] | null {
  if (!Array.isArray(v)) return null;
  return v.flatMap((e) => {
    const o = e && typeof e === "object" ? (e as Record<string, unknown>) : {};
    return isStepKey(o.key) && isIsoDate(o.date) && typeof o.text === "string" ? [{ key: o.key, date: o.date, text: o.text }] : [];
  });
}

export type DueReminder = ReminderEntry & { late: number };

// What's saved for a plan's steps that its reminders need: the keys ticked
// and the team's own dated steps.
export type LaunchState = { done: ReadonlySet<string>; own: ReminderEntry[] };

// A plan's reminders due by `today` (the app's, worked out from the plan, and
// the team's own) that nobody ticked.
export function planDue(reminders: ReminderEntry[], state: LaunchState | undefined, today: string): DueReminder[] {
  return dueReminders([...reminders, ...(state?.own ?? [])], state?.done ?? new Set(), today);
}

// The day reminders count as due by: the browser's own date, when it's within
// a day of UTC's (no time zone is further off), else UTC's.
export function reminderToday(param: string | null, utcToday: string): string {
  return param && isIsoDate(param) && Math.abs(daysBetween(utcToday, param)) <= 1 ? param : utcToday;
}

// The reminders due by `today` (up to `lateDays` late) that nobody has ticked,
// oldest first.
export function dueReminders(entries: ReminderEntry[], done: ReadonlySet<string>, today: string, lateDays = REMINDER_LATE_DAYS): DueReminder[] {
  return entries
    .filter((e) => e.date <= today && !done.has(e.key))
    .map((e) => ({ ...e, late: daysBetween(e.date, today) }))
    .filter((e) => e.late <= lateDays)
    .sort((a, b) => a.date.localeCompare(b.date) || a.text.localeCompare(b.text));
}

// ---------- The Google Ads Editor file ----------

const HEADLINES = 15;
const DESCRIPTIONS = 4;

// Google Ads Editor's own column names, from its help pages' column list (it
// reads headers in English, ignoring case and spaces). One row per campaign,
// location, asset, ad group, keyword and ad, each filling only its own
// columns.
export const EDITOR_COLUMNS = [
  "Campaign",
  "Campaign type",
  "Campaign status",
  "Networks",
  "Budget",
  "Bid strategy type",
  "Maximum CPC bid limit",
  "Target CPA",
  "Language targeting",
  "Start date",
  "End date",
  "Location",
  "Location ID",
  "Link text",
  "Description line 1",
  "Description line 2",
  "Callout text",
  "Header",
  "Snippet Values",
  "Ad group",
  "Ad group status",
  "Keyword",
  "Criterion Type",
  "Ad type",
  ...Array.from({ length: HEADLINES }, (_, i) => `Headline ${i + 1}`),
  ...Array.from({ length: HEADLINES }, (_, i) => `Headline ${i + 1} position`),
  ...Array.from({ length: DESCRIPTIONS }, (_, i) => `Description ${i + 1}`),
  ...Array.from({ length: DESCRIPTIONS }, (_, i) => `Description ${i + 1} position`),
  "Path 1",
  "Path 2",
  "Final URL",
  "Status",
] as const;
type EditorColumn = (typeof EDITOR_COLUMNS)[number];

// Google's structured snippet headers, as Editor names them.
export const SNIPPET_HEADERS = [
  "Amenities",
  "Brands",
  "Courses",
  "Degree programs",
  "Destinations",
  "Featured hotels",
  "Insurance coverage",
  "Models",
  "Neighborhoods",
  "Service catalog",
  "Shows",
  "Styles",
  "Types",
] as const;

// The campaigns' language, which the Launch tab asks before the download (a
// plan has none): Google's language code, or null to set it in Editor.
export type EditorOptions = { language: string | null };

export const EDITOR_LANGUAGES: { code: string; name: string }[] = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "pt", name: "Portuguese" },
  { code: "it", name: "Italian" },
  { code: "nl", name: "Dutch" },
];

const MATCH_NAMES = { exact: "Exact", phrase: "Phrase", broad: "Broad" } as const;

export type EditorFile = {
  rows: Record<string, string>[];
  campaigns: number;
  groups: number;
  keywords: number;
  negatives: number;
  ads: number;
  locations: number;
  sitelinks: number;
  callouts: number;
  snippets: number;
  pins: number;
  // What the file leaves out, and why.
  notes: string[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

// A campaign's budget a day, as Google Ads sets budgets: a monthly one over
// Google's average month, one for the dates over its days. Null: no budget, or
// one for the dates without an end date.
export function dailyBudget(c: PlanCampaign, plan: Pick<Plan, "startDate" | "endDate">): number | null {
  if (c.budget === null) return null;
  if (c.budgetPeriod === "daily") return c.budget;
  if (c.budgetPeriod === "monthly") return round2(c.budget / DAYS_PER_MONTH);
  const { days } = campaignBudget(c, plan);
  return days ? round2(c.budget / days) : null;
}

// A keyword as the file writes it, without the old broad match modifier's "+"
// signs (Google Ads no longer takes them); a negative typed the paste way
// ("-free") loses its "-".
export const keywordText = (k: Keyword, negative: boolean) => {
  const text = k.text.replace(/(^|\s)\+(?=\S)/g, "$1").trim();
  return negative ? text.replace(/^-+\s*/, "") : text;
};

// Text a spreadsheet would run as a formula: the file is a .csv, which Excel
// opens too, so such a cell is left out. "+" and "-" stay: ad text often
// starts with them ("-20% this week").
export const formulaLike = (text: string) => /^[=@]/.test(text);

const formulaNote = (what: string, text: string, where: string, fix: string) =>
  `${what} "${text}"${where ? ` in ${where}` : ""} starts with "${text[0]}", which a spreadsheet would run as a formula, so the file leaves it out: ${fix}.`;

// The plan's new Google Ads Search campaigns as a Google Ads Editor import:
// each campaign paused (so nothing runs until it's turned on) on Google Search
// only, with its budget a day, dates, bidding, language, its countries, its
// negative keywords,
// sitelinks, callouts and structured snippets, then its ad groups, keywords
// and responsive search ads with the pins their notes ask for. What the plan
// words in a way the file can't read for sure (bidding, locations that aren't
// countries, a snippet header Google doesn't have) is left out with a note, as
// are conversion goals and promotions. Editor's column list has no column for
// the location option (people in, or interested in) or for the EU political
// ads question, so the Launch tab says to set those in Editor. `today`: a start date before it is left
// out (a new campaign can't start in the past). Text that would run as a
// formula in a spreadsheet is left out too (`formulaLike`), each with a note.
export function editorFile(plan: Plan, today: string, opts: EditorOptions = { language: "en" }): EditorFile {
  const out: EditorFile = {
    rows: [],
    campaigns: 0,
    groups: 0,
    keywords: 0,
    negatives: 0,
    ads: 0,
    locations: 0,
    sitelinks: 0,
    callouts: 0,
    snippets: 0,
    pins: 0,
    notes: [],
  };
  const row = (cells: Partial<Record<EditorColumn, string>>) => {
    out.rows.push(Object.fromEntries(EDITOR_COLUMNS.map((k) => [k, cells[k] ?? ""])));
  };
  // A campaign's sitelink, callout or structured snippet, as its own row.
  // Promotions and other assets are left to set by hand.
  const assetRow = (a: PlanAsset, name: string) => {
    const text = a.text.trim();
    const label = `${ASSET_LABELS[a.kind]}${text ? ` "${text}"` : ""} in ${name}`;
    if (!text) return;
    const risky = [text, a.detail, a.url].find((v) => v.split("\n").some((l) => formulaLike(l.trim())));
    if (risky !== undefined) {
      out.notes.push(`${label} has text a spreadsheet would run as a formula, so the file leaves it out: reword it.`);
      return;
    }
    if (a.kind === "sitelink") {
      const lines = a.detail.split("\n").map((l) => l.trim()).filter(Boolean);
      if (!a.url) return void out.notes.push(`${label} has no link, so the file leaves it out: add one.`);
      if (lines.length === 1 || lines.length > 2) return void out.notes.push(`${label} needs 2 description lines or none, so the file leaves it out.`);
      row({ Campaign: name, "Link text": text, "Description line 1": lines[0] ?? "", "Description line 2": lines[1] ?? "", "Final URL": a.url });
      out.sitelinks += 1;
    } else if (a.kind === "callout") {
      row({ Campaign: name, "Callout text": text });
      out.callouts += 1;
    } else if (a.kind === "snippet") {
      const header = SNIPPET_HEADERS.find((h) => h.toLowerCase() === text.toLowerCase());
      const values = a.detail.split(/[\n,]/).map((v) => v.trim()).filter(Boolean);
      if (!header) return void out.notes.push(`${label}: "${text}" isn't one of Google's snippet headers, so the file leaves it out: pick one in Editor.`);
      if (values.length < SNIPPET_VALUES.min || values.length > SNIPPET_VALUES.max) {
        return void out.notes.push(`${label} needs ${SNIPPET_VALUES.min} to ${SNIPPET_VALUES.max} values, so the file leaves it out.`);
      }
      row({ Campaign: name, Header: header, "Snippet Values": values.join(";") });
      out.snippets += 1;
    } else {
      out.notes.push(`${label}: the file leaves ${a.kind === "promotion" ? "promotions" : "other assets"} out, so add it in Editor.`);
    }
  };
  for (const c of plan.campaigns) {
    if (c.platform === "google" && c.type === "search" && c.existing) {
      out.notes.push(`${campaignName(c)} is already running, so the file leaves it out: add its new ad groups by hand.`);
    }
  }
  for (const c of editorCampaigns(plan)) {
    const name = c.name.trim();
    if (!name) {
      out.notes.push("A Search campaign without a name is left out: name it first.");
      continue;
    }
    if (formulaLike(name)) {
      out.notes.push(formulaNote("The campaign", name, "", "rename it"));
      continue;
    }
    const { start, end } = campaignDates(c, plan);
    const budget = dailyBudget(c, plan);
    if (budget === null) out.notes.push(`${name} has no budget a day the file can set: set it in Editor.`);
    let startCell = "";
    if (start && start >= today) startCell = start;
    else if (start) out.notes.push(`${name}'s start date (${dayText(start)}) has passed, so the file leaves it out: it starts when it's turned on.`);
    let endCell = "";
    if (end && end >= today && (!start || end >= start)) endCell = end;
    else if (end && end < today) out.notes.push(`${name}'s end date (${dayText(end)}) has passed, so the file leaves it out.`);
    const bidding = readBidding(c.bidding);
    if (!bidding) out.notes.push(`${name}'s bidding isn't one the file can set${c.bidding.trim() ? ` ("${firstLine(c.bidding)}")` : ""}: set it in Editor.`);
    else if (bidding.strategy === "Target CPA" && bidding.target === null) out.notes.push(`${name} bids to a target CPA the plan doesn't give: set it in Editor.`);
    else if (bidding.strategy === "Target ROAS") out.notes.push(`${name} bids to a target ROAS: set the target in Editor.`);
    const targeting = readTargeting(c.locations);
    if (!targeting) {
      out.notes.push(
        `${name}'s locations ${c.locations.trim() ? `("${firstLine(c.locations)}") aren't only countries` : "aren't in the plan"}, so the file leaves them out: set them in Editor before it runs, or it can show anywhere.`,
      );
    }
    if (!opts.language) out.notes.push(`${name} has no language in the file: set it in Editor.`);
    row({
      Campaign: name,
      "Campaign type": "Search",
      "Campaign status": "Paused",
      // Google Search only: no Search Partners, no Display.
      Networks: "Google Search",
      Budget: budget === null ? "" : String(budget),
      "Bid strategy type": bidding?.strategy ?? "",
      "Maximum CPC bid limit": bidding?.maxCpc ? String(bidding.maxCpc) : "",
      "Target CPA": bidding?.strategy === "Target CPA" && bidding.target ? String(bidding.target) : "",
      "Language targeting": opts.language ?? "",
      "Start date": startCell,
      "End date": endCell,
    });
    out.campaigns += 1;
    for (const place of targeting?.countries ?? []) {
      row({ Campaign: name, Location: place.name, "Location ID": String(place.id) });
      out.locations += 1;
    }
    for (const a of c.assets) assetRow(a, name);
    for (const k of c.negatives) {
      const text = keywordText(k, true);
      if (!text) continue;
      if (formulaLike(text)) {
        out.notes.push(formulaNote("The negative keyword", text, name, "reword it"));
        continue;
      }
      row({ Campaign: name, Keyword: text, "Criterion Type": `Campaign Negative ${MATCH_NAMES[k.match]}` });
      out.negatives += 1;
    }
    c.groups.forEach((g, gi) => {
      const group = g.name.trim() || `Ad group ${gi + 1}`;
      if (formulaLike(group)) {
        out.notes.push(formulaNote("The ad group", group, name, "rename it"));
        return;
      }
      row({ Campaign: name, "Ad group": group, "Ad group status": "Enabled" });
      out.groups += 1;
      for (const k of g.keywords) {
        const text = keywordText(k, false);
        if (!text) continue;
        if (text.startsWith("-")) {
          // Written as a negative: adding it as a keyword would target those searches.
          out.notes.push(`"${text}" in ${name} > ${group} starts with "-", so it's left out: move it to the negative keywords.`);
          continue;
        }
        if (formulaLike(text)) {
          out.notes.push(formulaNote("The keyword", text, `${name} > ${group}`, "reword it"));
          continue;
        }
        row({ Campaign: name, "Ad group": group, Keyword: text, "Criterion Type": MATCH_NAMES[k.match], Status: "Enabled" });
        out.keywords += 1;
      }
      for (const k of g.negatives) {
        const text = keywordText(k, true);
        if (!text) continue;
        if (formulaLike(text)) {
          out.notes.push(formulaNote("The negative keyword", text, `${name} > ${group}`, "reword it"));
          continue;
        }
        row({ Campaign: name, "Ad group": group, Keyword: text, "Criterion Type": `Negative ${MATCH_NAMES[k.match]}` });
        out.negatives += 1;
      }
      g.ads.forEach((ad, ai) => {
        const where = `${name} > ${group} > ${ad.name || `Ad ${ai + 1}`}`;
        // Lines that would run as a formula are left out, each with a note;
        // the ad may then be short of lines, which the note below says.
        const keep = (what: string) => (text: string) => {
          if (!formulaLike(text)) return true;
          out.notes.push(formulaNote(what, text, where, "reword it"));
          return false;
        };
        const headlines = (ad.fields.headlines ?? []).map((l) => l.text).filter(Boolean).filter(keep("A headline")).slice(0, HEADLINES);
        const descriptions = (ad.fields.descriptions ?? []).map((l) => l.text).filter(Boolean).filter(keep("A description")).slice(0, DESCRIPTIONS);
        const link = ad.finalUrl || c.finalUrl;
        const url = link && keep("The final URL")(link) ? link : "";
        const [path1, path2] = ad.paths.map((p) => (p && keep("The path")(p) ? p : ""));
        if (headlines.length < 3 || descriptions.length < 2 || !url) {
          // What it lacks, e.g. "2 more headlines and 2 descriptions".
          const lacks = [
            headlines.length < 3 ? `${headlines.length ? `${3 - headlines.length} more` : "3"} ${headlines.length === 2 ? "headline" : "headlines"}` : "",
            descriptions.length < 2 ? `${descriptions.length ? "1 more description" : "2 descriptions"}` : "",
            url ? "" : "a final URL",
          ].filter(Boolean);
          const needs = lacks.length > 1 ? `${lacks.slice(0, -1).join(", ")} and ${lacks.at(-1)}` : lacks[0];
          out.notes.push(`${ad.name || `Ad ${ai + 1}`} in ${name} > ${group} is left out: it needs ${needs}.`);
          return;
        }
        const cells: Partial<Record<EditorColumn, string>> = {
          Campaign: name,
          "Ad group": group,
          "Ad type": "Responsive search ad",
          "Path 1": path1,
          "Path 2": path2,
          "Final URL": url,
          Status: "Enabled",
        };
        headlines.forEach((h, i) => (cells[`Headline ${i + 1}` as EditorColumn] = h));
        descriptions.forEach((d, i) => (cells[`Description ${i + 1}` as EditorColumn] = d));
        // Pins the ad's notes ask for, by each line's number in the ad.
        const pins = readPins(ad.notes);
        for (const [n, position] of pins.headlines) {
          if (n > headlines.length) continue;
          cells[`Headline ${n} position` as EditorColumn] = String(position);
          out.pins += 1;
        }
        for (const [n, position] of pins.descriptions) {
          if (n > descriptions.length) continue;
          cells[`Description ${n} position` as EditorColumn] = String(position);
          out.pins += 1;
        }
        row(cells);
        out.ads += 1;
      });
    });
  }
  return out;
}

// The file's text: tab-separated, each cell as written (the browser saves it
// as UTF-16, the "Unicode Text" Editor reads, with utf16Le from lib/csv.ts).
export function editorText(file: EditorFile): string {
  return toCsv(file.rows, { delimiter: "\t", newline: "\r\n", keepText: true });
}

// "tax-free-week-2026-google-ads-editor.csv", as Editor's own exports are named.
export function editorFileName(title: string): string {
  return planFileName(title, "csv").replace(/\.csv$/, "-google-ads-editor.csv");
}

// ---------- Tagged links (Meta and LinkedIn ads) ----------

// GA4 files a social source with a medium starting "paid" under Paid Social.
export const PAID_SOCIAL_MEDIUM = "paid_social";
export const LINK_SOURCES: Partial<Record<Platform, string>> = { meta: "facebook", linkedin: "linkedin" };
const CONTENT_CHARS = 80;

export type TaggedLink = {
  campaignId: string;
  groupId: string;
  adId: string;
  campaign: string;
  group: string;
  ad: string;
  source: string;
  medium: string;
  content: string;
  // The ad's final URL (else its campaign's), without UTM tags.
  baseUrl: string;
  url: string | null;
  // Why it has no link yet.
  problem: string | null;
};

// Words as a utm_content: lowercase letters, digits and "_" (lib/utm.ts).
export function contentSlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+/, "")
    .slice(0, CONTENT_CHARS)
    .replace(/_+$/, "");
}

// Each Meta and LinkedIn ad's link, tagged so GA4
// knows it: its platform as the source, paid_social, the campaign's name and a
// utm_content of its own (its group's and its name, unique in the plan).
export function taggedLinks(plan: Plan): TaggedLink[] {
  const out: TaggedLink[] = [];
  const used = new Set<string>();
  const unique = (base: string) => {
    let value = base;
    for (let n = 2; used.has(value); n += 1) value = `${base.slice(0, CONTENT_CHARS - String(n).length - 1).replace(/_+$/, "")}_${n}`;
    used.add(value);
    return value;
  };
  for (const c of plan.campaigns) {
    const source = LINK_SOURCES[c.platform];
    if (!source) continue;
    const format = adFormatOf(c.platform, c.type);
    for (const g of c.groups) {
      g.ads.forEach((ad, i) => {
        const label = format.singleAd ? format.adLabel : ad.name || `Ad ${i + 1}`;
        const content = unique(contentSlug(`${g.name} ${ad.name || `ad ${i + 1}`}`) || `ad_${i + 1}`);
        const raw = ad.finalUrl || c.finalUrl;
        const baseUrl = raw ? plainLink(raw) : "";
        let url: string | null = null;
        let problem: string | null = null;
        if (!c.name.trim()) problem = "Its campaign has no name.";
        else if (!baseUrl) problem = "It has no final URL.";
        else {
          const built = buildUtmUrl({ baseUrl, source, medium: PAID_SOCIAL_MEDIUM, campaign: c.name.trim(), content });
          if (built.ok) url = built.url;
          else problem = built.error;
        }
        out.push({
          campaignId: c.id,
          groupId: g.id,
          adId: ad.id,
          campaign: c.name.trim(),
          group: g.name,
          ad: label,
          source,
          medium: PAID_SOCIAL_MEDIUM,
          content,
          baseUrl,
          url,
          problem,
        });
      });
    }
  }
  return out;
}

// ---------- The plan's Bulk Builder project ----------

// The project the plan's links save to: the same one each time, so saving
// again adds only the new links.
export const planProjectId = (planId: string): string => `plan-${planId}`;

export function planProjectName(title: string): string {
  return cleanLine(title, 80) || "Campaign plan";
}

// The links as Bulk Builder rows (`ids` made outside, one a link; `now` is
// when they were built, for Ask AI).
export function linkRows(links: TaggedLink[], ids: string[], now: string): BulkRow[] {
  return links
    .filter((l): l is TaggedLink & { url: string } => l.url !== null)
    .map((l, i) => ({
      id: ids[i] ?? newId(),
      baseUrl: l.baseUrl,
      source: l.source,
      medium: l.medium,
      campaign: l.campaign,
      content: l.content,
      generatedUrl: l.url,
      builtAt: now,
    }));
}

// The rows a project doesn't have yet (by link).
export function newLinkRows(state: BulkProjectsState, projectId: string, rows: BulkRow[]): BulkRow[] {
  const have = new Set(state.projects.find((p) => p.id === projectId)?.rows.map((r) => r.generatedUrl) ?? []);
  return rows.filter((r) => !have.has(r.generatedUrl));
}

// The Bulk Builder with the plan's links in its project: added to it when it's
// there (links it has are skipped), else a new project, unless the others
// already reach `max`. Applied again to the team's latest copy when it saves.
export function withPlanLinks(state: BulkProjectsState, project: { id: string; name: string }, rows: BulkRow[], max: number): BulkProjectsState {
  const existing = state.projects.find((p) => p.id === project.id);
  if (existing) {
    const added = newLinkRows(state, project.id, rows);
    if (added.length === 0) return state;
    return { ...state, projects: state.projects.map((p) => (p.id === project.id ? { ...p, rows: [...p.rows, ...added] } : p)) };
  }
  if (regularProjects(state).length >= max) return state;
  return withNewProject(state, { id: project.id, name: project.name, rows }, max);
}

// Once the save went through, what the account's copy holds says how it went:
// how many of the links (`urls`) the plan's project has, or null when it isn't
// there (the team's latest copy already had the most projects, so
// withPlanLinks left it as it was).
export function savedPlanLinks(state: BulkProjectsState, projectId: string, urls: string[]): number | null {
  const project = state.projects.find((p) => p.id === projectId);
  if (!project) return null;
  const have = new Set(project.rows.map((r) => r.generatedUrl));
  return urls.filter((u) => have.has(u)).length;
}
