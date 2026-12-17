// Campaign plans: what a plan holds, cleaning what the browser sends, the
// edits the editor makes (ops), budget math and the summary the list shows.
// Pure; the store, the routes and the editor share it. Ad text limits live in
// lib/campaign-plan-specs.ts and the checks in lib/campaign-plan-checks.ts.

import { daysBetween, isIsoDate } from "@/lib/dates";
import {
  AD_FIELD_KEYS,
  ASSET_KINDS,
  CAMPAIGN_TYPES,
  PLATFORM_IDS,
  PLATFORMS,
  isCampaignType,
  isPlatform,
  type AdFieldKey,
  type AssetKind,
  type Platform,
} from "@/lib/campaign-plan-specs";

// ---------- Statuses ----------

export const PLAN_STATUSES = ["draft", "with_client", "changes_requested", "approved", "live", "ended"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const STATUS_LABELS: Record<PlanStatus, string> = {
  draft: "Draft",
  with_client: "With client",
  changes_requested: "Changes requested",
  approved: "Approved",
  live: "Live",
  ended: "Ended",
};

export function isPlanStatus(v: unknown): v is PlanStatus {
  return typeof v === "string" && (PLAN_STATUSES as readonly string[]).includes(v);
}

// ---------- The plan ----------

export type Line = { id: string; text: string };
export type MatchType = "exact" | "phrase" | "broad";
export type Keyword = { id: string; text: string; match: MatchType };
export type BudgetPeriod = "daily" | "monthly" | "total";
export const BUDGET_PERIODS: BudgetPeriod[] = ["daily", "monthly", "total"];
export const BUDGET_PERIOD_LABELS: Record<BudgetPeriod, string> = { daily: "a day", monthly: "a month", total: "for the dates" };

export type PlanAd = {
  id: string;
  name: string;
  finalUrl: string;
  // Display path 1 and 2 (search ads).
  paths: [string, string];
  fields: Partial<Record<AdFieldKey, Line[]>>;
  cta: string;
  // The image or video the ad runs: a file name or a link.
  creative: string;
  notes: string;
};

// An image from the client's Media Library that Claude picked for a group:
// `ref` is "u:<upload id>", "g:<customer id>:<asset id>" or "m:<ad account id>:<image hash>"; the image's name
// when it was picked, and why it fits.
export type ImagePick = { id: string; ref: string; name: string; why: string };

export type PlanGroup = {
  id: string;
  name: string;
  focus: string;
  audience: string;
  locations: string;
  keywords: Keyword[];
  negatives: Keyword[];
  searchThemes: Line[];
  images: Line[];
  // Images Claude picked from the Media Library; null until it looked.
  picks: ImagePick[] | null;
  videos: Line[];
  notes: string;
  ads: PlanAd[];
};

export type PlanAsset = { id: string; kind: AssetKind; text: string; detail: string; url: string };

export type PlanCampaign = {
  id: string;
  platform: Platform;
  type: string;
  name: string;
  // A campaign already running in the account (the plan adds to it).
  existing: boolean;
  subtype: string;
  // Empty: the plan's dates.
  startDate: string | null;
  endDate: string | null;
  startPaused: boolean;
  budget: number | null;
  budgetPeriod: BudgetPeriod;
  budgetNote: string;
  bidding: string;
  conversionGoals: string;
  finalUrl: string;
  locations: string;
  offer: string;
  negatives: Keyword[];
  assets: PlanAsset[];
  notes: string;
  groups: PlanGroup[];
};

export type Plan = {
  title: string;
  subtitle: string;
  startDate: string | null;
  endDate: string | null;
  currency: string;
  summary: string;
  objectives: Line[];
  measurement: string;
  checklistTitle: string;
  checklist: Line[];
  // For the team only: never printed or shown to the client.
  internalNotes: string;
  // What Claude was asked for when it drafted the plan, and the past plan it
  // took the format from: Claude writes the copy from them. Team only.
  brief: string;
  examplePlanId: string | null;
  campaigns: PlanCampaign[];
};

export type PlanDetails = Omit<Plan, "campaigns">;
export type CampaignSettings = Omit<PlanCampaign, "groups">;

// ---------- Limits ----------

export const MAX_PLANS_PER_CLIENT = 500;
export const MAX_PLAN_BYTES = 500_000;
export const MAX_CAMPAIGNS = 50;
export const MAX_GROUPS = 100;
export const MAX_ADS = 20;
export const MAX_LIST = 500;
export const MAX_ASSETS = 100;
// The most picked images a group keeps (the largest platform maximum,
// `maxImagesFor` in campaign-plan-images.ts).
export const MAX_PICKS = 20;
export const PICK_WHY_CHARS = 200;
export const TITLE_CHARS = 200;

const SUBTITLE_CHARS = 300;
const BIG_TEXT = 20_000;
const TEXT = 10_000;
const LINE = 1_000;
const LONG_LINE = 5_000;
const KEYWORD = 200;
const NAME = 200;
const SHORT = 300;
const URL_CHARS = 2_048;
const PATH_CHARS = 100;
const MAX_BUDGET = 100_000_000;

// ---------- Cleaning ----------

const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const BRIEF_CHARS = 10_000;
// Control characters (Postgres can't store \u0000 in jsonb) and lone
// surrogates (which JSON can't carry either).
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function newId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Characters as people count them (an emoji is one).
export function charCount(text: string): number {
  return Array.from(text).length;
}

// The first `max` characters as people count them, so an emoji is never cut
// in two (half of one is text Postgres refuses).
export function capChars(s: string, max: number): string {
  if (s.length <= max) return s;
  return Array.from(s).slice(0, max).join("");
}

function scrub(s: string): string {
  return s.replace(LONE_SURROGATE_RE, "").replace(CONTROL_RE, "");
}

// Text that can run over several lines.
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return capChars(scrub(v.replace(/\r\n?/g, "\n")).replace(/[ \t]+\n/g, "\n").trim(), max);
}

// One line: newlines and runs of spaces become one space.
export function cleanLine(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return capChars(scrub(v).replace(/\s+/g, " ").trim(), max);
}

function cleanDate(v: unknown): string | null {
  if (!isIsoDate(v)) return null;
  const year = Number(v.slice(0, 4));
  return year >= 2000 && year <= 2100 ? v : null;
}

function cleanBudget(v: unknown): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[$,\s]/g, "")) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  return Math.round(Math.min(n, MAX_BUDGET) * 100) / 100;
}

export function cleanCurrency(v: unknown): string {
  return typeof v === "string" && /^[A-Za-z]{3}$/.test(v.trim()) ? v.trim().toUpperCase() : "USD";
}

function takeId(v: unknown, seen: Set<string>): string {
  let id = typeof v === "string" && ID_RE.test(v) ? v : "";
  while (!id || seen.has(id)) id = newId();
  seen.add(id);
  return id;
}

function cleanLines(v: unknown, chars: number, max: number, seen: Set<string>): Line[] {
  if (!Array.isArray(v)) return [];
  const out: Line[] = [];
  for (const item of v) {
    if (out.length >= max) break;
    const raw = typeof item === "string" ? { text: item } : isObj(item) ? item : null;
    const text = raw ? cleanLine(raw.text, chars) : "";
    if (text) out.push({ id: takeId(raw?.id, seen), text });
  }
  return out;
}

const MATCH_TYPES: MatchType[] = ["exact", "phrase", "broad"];

// A keyword as people paste it: [exact], "phrase" (straight or curly quotes)
// or broad.
export function parseKeyword(raw: string): { text: string; match: MatchType } {
  const s = cleanLine(raw, KEYWORD);
  const exact = /^\[(.*)\]$/.exec(s);
  if (exact) return { text: exact[1].trim(), match: "exact" };
  const phrase = /^["“”](.*)["“”]$/.exec(s);
  if (phrase) return { text: phrase[1].trim(), match: "phrase" };
  return { text: s, match: "broad" };
}

// Google Ads' paste format.
export function formatKeyword(k: { text: string; match: MatchType }): string {
  return k.match === "exact" ? `[${k.text}]` : k.match === "phrase" ? `"${k.text}"` : k.text;
}

function cleanKeywords(v: unknown, seen: Set<string>): Keyword[] {
  if (!Array.isArray(v)) return [];
  const out: Keyword[] = [];
  for (const item of v) {
    if (out.length >= MAX_LIST) break;
    let text = "";
    let match: MatchType = "broad";
    let id: unknown;
    if (typeof item === "string") {
      ({ text, match } = parseKeyword(item));
    } else if (isObj(item)) {
      const m = item.match;
      if (typeof m === "string" && (MATCH_TYPES as string[]).includes(m)) {
        text = cleanLine(item.text, KEYWORD);
        match = m as MatchType;
      } else {
        ({ text, match } = parseKeyword(typeof item.text === "string" ? item.text : ""));
      }
      id = item.id;
    }
    if (text) out.push({ id: takeId(id, seen), text, match });
  }
  return out;
}

// Lines pasted as a list: one per line, list markers ("1.", "-", bullets)
// dropped, and from a spreadsheet only the first cell.
export function splitLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const cell = raw.includes("\t") ? (raw.split("\t").find((c) => c.trim() !== "") ?? "") : raw;
    const line = cell.replace(/^\s*(?:[-*•‣◦▪●]|\d{1,3}[.)])\s+/, "").trim();
    if (line) out.push(line);
  }
  return out;
}

// A list edited as text, one line each: lines that stay keep their ids, so
// the checks' notes and the editor's state follow them.
export function linesFromText(text: string, existing: Line[] = []): Line[] {
  const ids = new Map<string, string[]>();
  for (const l of existing) ids.set(l.text, [...(ids.get(l.text) ?? []), l.id]);
  return splitLines(text)
    .map((s) => cleanLine(s, LONG_LINE))
    .filter(Boolean)
    .map((t) => ({ id: ids.get(t)?.shift() ?? newId(), text: t }));
}

// Keywords edited as text in Google Ads' paste format, one a line.
export function keywordsFromText(text: string, existing: Keyword[] = []): Keyword[] {
  const ids = new Map<string, string[]>();
  for (const k of existing) ids.set(`${k.match}:${k.text}`, [...(ids.get(`${k.match}:${k.text}`) ?? []), k.id]);
  const out: Keyword[] = [];
  for (const line of splitLines(text)) {
    const k = parseKeyword(line);
    if (k.text) out.push({ id: ids.get(`${k.match}:${k.text}`)?.shift() ?? newId(), ...k });
  }
  return out;
}

// An upload's id, or a Google Ads customer and asset id.
export const PICK_REF_RE = /^(?:u:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|g:\d{1,20}:\d{1,20}|m:\d{1,30}:[0-9a-f]{16,64})$/;

// Not an array: Claude hasn't looked for this group yet.
export function cleanPicks(v: unknown, seen: Set<string> = new Set()): ImagePick[] | null {
  if (!Array.isArray(v)) return null;
  const out: ImagePick[] = [];
  const refs = new Set<string>();
  for (const item of v) {
    if (out.length >= MAX_PICKS) break;
    if (!isObj(item) || typeof item.ref !== "string") continue;
    const ref = item.ref.toLowerCase();
    if (!PICK_REF_RE.test(ref) || refs.has(ref)) continue;
    refs.add(ref);
    out.push({ id: takeId(item.id, seen), ref, name: cleanLine(item.name, NAME) || "Image", why: cleanLine(item.why, PICK_WHY_CHARS) });
  }
  return out;
}

function cleanAd(v: unknown, seen: Set<string>): PlanAd {
  const o = isObj(v) ? v : {};
  const fieldsIn = isObj(o.fields) ? o.fields : {};
  const fields: Partial<Record<AdFieldKey, Line[]>> = {};
  for (const key of AD_FIELD_KEYS) {
    const lines = cleanLines(fieldsIn[key], key === "primaryText" ? LONG_LINE : LINE, 50, seen);
    if (lines.length > 0) fields[key] = lines;
  }
  const paths = Array.isArray(o.paths) ? o.paths : [];
  return {
    id: takeId(o.id, seen),
    name: cleanLine(o.name, NAME),
    finalUrl: cleanLine(o.finalUrl, URL_CHARS),
    paths: [cleanLine(paths[0], PATH_CHARS), cleanLine(paths[1], PATH_CHARS)],
    fields,
    cta: cleanLine(o.cta, PATH_CHARS),
    creative: cleanText(o.creative, LINE * 2),
    notes: cleanText(o.notes, LONG_LINE),
  };
}

export function cleanGroup(v: unknown, seen: Set<string> = new Set()): PlanGroup {
  const o = isObj(v) ? v : {};
  const ads = Array.isArray(o.ads) ? o.ads.slice(0, MAX_ADS) : [];
  return {
    id: takeId(o.id, seen),
    name: cleanLine(o.name, NAME),
    focus: cleanText(o.focus, LINE * 2),
    audience: cleanText(o.audience, LONG_LINE),
    locations: cleanText(o.locations, TEXT),
    keywords: cleanKeywords(o.keywords, seen),
    negatives: cleanKeywords(o.negatives, seen),
    searchThemes: cleanLines(o.searchThemes, SHORT, MAX_LIST, seen),
    images: cleanLines(o.images, LINE, MAX_LIST, seen),
    picks: cleanPicks(o.picks, seen),
    videos: cleanLines(o.videos, LINE, MAX_LIST, seen),
    notes: cleanText(o.notes, TEXT),
    ads: ads.map((a) => cleanAd(a, seen)),
  };
}

function cleanAssets(v: unknown, seen: Set<string>): PlanAsset[] {
  if (!Array.isArray(v)) return [];
  const out: PlanAsset[] = [];
  for (const item of v) {
    if (out.length >= MAX_ASSETS) break;
    if (!isObj(item)) continue;
    const text = cleanLine(item.text, SHORT);
    const detail = cleanText(item.detail, LINE);
    const url = cleanLine(item.url, URL_CHARS);
    if (!text && !detail && !url) continue;
    const kind = typeof item.kind === "string" && (ASSET_KINDS as readonly string[]).includes(item.kind) ? (item.kind as AssetKind) : "other";
    out.push({ id: takeId(item.id, seen), kind, text, detail, url });
  }
  return out;
}

export function cleanCampaignSettings(v: unknown, seen: Set<string> = new Set()): CampaignSettings {
  const o = isObj(v) ? v : {};
  const platform: Platform = isPlatform(o.platform) ? o.platform : "other";
  const type = isCampaignType(platform, o.type) ? o.type : CAMPAIGN_TYPES[platform][0].id;
  const period = typeof o.budgetPeriod === "string" && (BUDGET_PERIODS as string[]).includes(o.budgetPeriod) ? (o.budgetPeriod as BudgetPeriod) : "daily";
  return {
    id: takeId(o.id, seen),
    platform,
    type,
    name: cleanLine(o.name, NAME),
    existing: o.existing === true,
    subtype: cleanLine(o.subtype, NAME),
    startDate: cleanDate(o.startDate),
    endDate: cleanDate(o.endDate),
    startPaused: o.startPaused === true,
    budget: cleanBudget(o.budget),
    budgetPeriod: period,
    budgetNote: cleanLine(o.budgetNote, LINE),
    bidding: cleanLine(o.bidding, SHORT),
    conversionGoals: cleanText(o.conversionGoals, LINE * 2),
    finalUrl: cleanLine(o.finalUrl, URL_CHARS),
    locations: cleanText(o.locations, TEXT),
    offer: cleanText(o.offer, LINE * 2),
    negatives: cleanKeywords(o.negatives, seen),
    assets: cleanAssets(o.assets, seen),
    notes: cleanText(o.notes, TEXT),
  };
}

export function cleanCampaign(v: unknown, seen: Set<string> = new Set()): PlanCampaign {
  const o = isObj(v) ? v : {};
  const settings = cleanCampaignSettings(o, seen);
  const groups = Array.isArray(o.groups) ? o.groups.slice(0, MAX_GROUPS) : [];
  return { ...settings, groups: groups.map((g) => cleanGroup(g, seen)) };
}

export function cleanDetails(v: unknown, seen: Set<string> = new Set()): PlanDetails {
  const o = isObj(v) ? v : {};
  return {
    title: cleanLine(o.title, TITLE_CHARS),
    subtitle: cleanLine(o.subtitle, SUBTITLE_CHARS),
    startDate: cleanDate(o.startDate),
    endDate: cleanDate(o.endDate),
    currency: cleanCurrency(o.currency),
    summary: cleanText(o.summary, BIG_TEXT),
    objectives: cleanLines(o.objectives, LINE, 100, seen),
    measurement: cleanText(o.measurement, BIG_TEXT),
    checklistTitle: cleanLine(o.checklistTitle, NAME),
    checklist: cleanLines(o.checklist, LINE, 200, seen),
    internalNotes: cleanText(o.internalNotes, BIG_TEXT),
    brief: cleanText(o.brief, BRIEF_CHARS),
    examplePlanId: typeof o.examplePlanId === "string" && UUID_RE.test(o.examplePlanId) ? o.examplePlanId.toLowerCase() : null,
  };
}

// Any value to a plan: never throws, and cleaning a clean plan changes
// nothing. Ids repeated anywhere in the plan get new ones (the first keeps it).
export function cleanPlan(v: unknown): Plan {
  const o = isObj(v) ? v : {};
  const seen = new Set<string>();
  const details = cleanDetails(o, seen);
  const campaigns = Array.isArray(o.campaigns) ? o.campaigns.slice(0, MAX_CAMPAIGNS) : [];
  return { ...details, campaigns: campaigns.map((c) => cleanCampaign(c, seen)) };
}

export function emptyPlan(details: Partial<PlanDetails> = {}): Plan {
  return cleanPlan({ ...details, campaigns: [] });
}

export function planDetails(plan: Plan): PlanDetails {
  return cleanDetails(plan);
}

export function campaignSettings(c: PlanCampaign): CampaignSettings {
  return cleanCampaignSettings(c);
}

// UTF-8 bytes of the plan as saved.
export function planBytes(plan: Plan): number {
  return new TextEncoder().encode(JSON.stringify(plan)).length;
}

// ---------- New pieces ----------

export function blankAd(name = ""): PlanAd {
  return { id: newId(), name, finalUrl: "", paths: ["", ""], fields: {}, cta: "", creative: "", notes: "" };
}

// Nothing filled in yet (the editor leaves such ads out when it saves).
export function isBlankAd(ad: PlanAd): boolean {
  const filled = [ad.name, ad.finalUrl, ad.paths[0], ad.paths[1], ad.cta, ad.creative, ad.notes].some((s) => s.trim() !== "");
  return !filled && Object.values(ad.fields).every((lines) => !lines || lines.every((l) => l.text.trim() === ""));
}

export function blankGroup(name = ""): PlanGroup {
  return {
    id: newId(),
    name,
    focus: "",
    audience: "",
    locations: "",
    keywords: [],
    negatives: [],
    searchThemes: [],
    images: [],
    picks: null,
    videos: [],
    notes: "",
    ads: [],
  };
}

export function blankCampaign(platform: Platform, type?: string): PlanCampaign {
  return cleanCampaign({ id: newId(), platform, type: type ?? CAMPAIGN_TYPES[platform][0].id, groups: [] });
}

// A copy with new ids throughout.
function reId<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reId) as T;
  if (isObj(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = k === "id" && typeof v === "string" ? newId() : reId(v);
    return out as T;
  }
  return value;
}

export function copyOfName(name: string): string {
  return name ? capChars(`${name} (copy)`, NAME) : "";
}

// A copied plan's title: next year's version moves the years in it on (else
// "(copy)", as it does without).
export function copyTitle(title: string, nextYear: boolean): string {
  const bumped = nextYear ? bumpTitleYears(title, 1) : title;
  return bumped !== title ? bumped : copyOfName(title);
}

export function duplicateCampaign(c: PlanCampaign): PlanCampaign {
  return { ...reId(c), name: copyOfName(c.name) };
}

export function duplicateGroup(g: PlanGroup): PlanGroup {
  return { ...reId(g), name: copyOfName(g.name) };
}

// ---------- Dates ----------

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// The same day `years` later (Feb 29 becomes Feb 28 in other years).
export function shiftYear(iso: string, years: number): string {
  const y = Number(iso.slice(0, 4)) + years;
  const month = Number(iso.slice(5, 7));
  const day = Math.min(Number(iso.slice(8, 10)), daysInMonth(y, month));
  return `${y}-${iso.slice(5, 7)}-${String(day).padStart(2, "0")}`;
}

// Years in a title moved on for next year's copy: "Tax Free Week 2026" to
// "Tax Free Week 2027".
export function bumpTitleYears(title: string, years: number): string {
  return title.replace(/\b(20\d\d)\b/g, (y) => String(Number(y) + years));
}

// Every date in the plan moved by whole years, for next year's copy.
export function shiftPlanYears(plan: Plan, years: number): Plan {
  const move = (d: string | null) => (d ? shiftYear(d, years) : null);
  return cleanPlan({
    ...plan,
    startDate: move(plan.startDate),
    endDate: move(plan.endDate),
    campaigns: plan.campaigns.map((c) => ({ ...c, startDate: move(c.startDate), endDate: move(c.endDate) })),
  });
}

// The dates a campaign runs: its own, else the plan's.
export function campaignDates(c: Pick<PlanCampaign, "startDate" | "endDate">, plan: Pick<Plan, "startDate" | "endDate">) {
  return { start: c.startDate ?? plan.startDate, end: c.endDate ?? plan.endDate };
}

// The plan's dates: its own, else the earliest start and latest end of its
// campaigns (only when every campaign has one).
export function planDates(plan: Plan): { start: string | null; end: string | null } {
  let start = plan.startDate;
  let end = plan.endDate;
  if (!start || !end) {
    const runs = plan.campaigns.map((c) => campaignDates(c, plan));
    if (!start && runs.length > 0 && runs.every((r) => r.start)) start = runs.map((r) => r.start as string).sort()[0];
    if (!end && runs.length > 0 && runs.every((r) => r.end)) end = runs.map((r) => r.end as string).sort().at(-1) ?? null;
  }
  return { start, end };
}

// ---------- Budget ----------

// Google Ads' average month: a daily budget can spend 30.4 times itself in a month.
export const DAYS_PER_MONTH = 30.4;

// How many months a range covers, each calendar month counted by the share
// of its days in the range: Dec 1 to 31 is 1, Jul 20 to Aug 10 is 12/31 + 10/31.
export function monthsCovered(start: string, end: string): number {
  if (!isIsoDate(start) || !isIsoDate(end) || end < start) return 0;
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const lastYear = Number(end.slice(0, 4));
  const lastMonth = Number(end.slice(5, 7));
  let total = 0;
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    const len = daysInMonth(year, month);
    const prefix = `${year}-${String(month).padStart(2, "0")}-`;
    const from = start > `${prefix}01` ? start : `${prefix}01`;
    const to = end < `${prefix}${len}` ? end : `${prefix}${len}`;
    total += (daysBetween(from, to) + 1) / len;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return total;
}

export type CampaignBudget = {
  // What it spends in an average month, and over its dates (null when it
  // has no budget, or no end date to count to).
  monthly: number | null;
  flight: number | null;
  days: number | null;
};

export function campaignBudget(c: PlanCampaign, plan: Pick<Plan, "startDate" | "endDate">): CampaignBudget {
  const { start, end } = campaignDates(c, plan);
  const ranged = start && end && end >= start;
  const days = ranged ? daysBetween(start, end) + 1 : null;
  const months = ranged ? monthsCovered(start, end) : 0;
  const b = c.budget;
  if (b === null) return { monthly: null, flight: null, days };
  if (c.budgetPeriod === "daily") return { monthly: b * DAYS_PER_MONTH, flight: days ? b * days : null, days };
  if (c.budgetPeriod === "monthly") return { monthly: b, flight: months ? b * months : null, days };
  return { monthly: months ? b / months : null, flight: b, days };
}

export type BudgetTotals = {
  campaigns: number;
  withBudget: number;
  monthly: number | null;
  monthlyCount: number;
  flight: number | null;
  flightCount: number;
};

export type BudgetSummary = {
  byPlatform: ({ platform: Platform; label: string } & BudgetTotals)[];
  total: BudgetTotals;
};

function addTotals(t: BudgetTotals, b: CampaignBudget, hasBudget: boolean): void {
  t.campaigns += 1;
  if (hasBudget) t.withBudget += 1;
  if (b.monthly !== null) {
    t.monthly = (t.monthly ?? 0) + b.monthly;
    t.monthlyCount += 1;
  }
  if (b.flight !== null) {
    t.flight = (t.flight ?? 0) + b.flight;
    t.flightCount += 1;
  }
}

const noTotals = (): BudgetTotals => ({ campaigns: 0, withBudget: 0, monthly: null, monthlyCount: 0, flight: null, flightCount: 0 });

export function budgetSummary(plan: Plan): BudgetSummary {
  const total = noTotals();
  const by = new Map<Platform, BudgetTotals>();
  for (const c of plan.campaigns) {
    const b = campaignBudget(c, plan);
    const t = by.get(c.platform) ?? noTotals();
    by.set(c.platform, t);
    addTotals(t, b, c.budget !== null);
    addTotals(total, b, c.budget !== null);
  }
  const byPlatform = PLATFORM_IDS.filter((p) => by.has(p)).map((p) => ({ platform: p, label: PLATFORMS[p].label, ...(by.get(p) as BudgetTotals) }));
  return { byPlatform, total };
}

// ---------- Summary (the list's columns) ----------

export type PlanChannel = { platform: Platform; count: number };

export type PlanSummary = {
  title: string;
  startDate: string | null;
  endDate: string | null;
  channels: PlanChannel[];
  campaignCount: number;
  budgetMonthly: number | null;
  budgetFlight: number | null;
  currency: string;
};

const round2 = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);

export function planSummary(plan: Plan): PlanSummary {
  const counts = new Map<Platform, number>();
  for (const c of plan.campaigns) counts.set(c.platform, (counts.get(c.platform) ?? 0) + 1);
  const { start, end } = planDates(plan);
  const budget = budgetSummary(plan).total;
  return {
    title: plan.title,
    startDate: start,
    endDate: end,
    channels: PLATFORM_IDS.filter((p) => counts.has(p)).map((p) => ({ platform: p, count: counts.get(p) as number })),
    campaignCount: plan.campaigns.length,
    budgetMonthly: round2(budget.monthly),
    budgetFlight: round2(budget.flight),
    currency: plan.currency,
  };
}

// ---------- Edits ----------

// What the editor sends. Each "set" carries the section as the editor read
// it: when someone has changed that section since, the edit is refused
// (conflict) instead of overwriting theirs. Edits to different sections
// never collide.
export type PlanOp =
  | { op: "details"; value: unknown; expected: unknown }
  | { op: "campaign.add"; value: unknown; index?: number }
  | { op: "campaign.set"; id: string; value: unknown; expected: unknown }
  | { op: "campaign.remove"; id: string }
  | { op: "campaign.move"; id: string; index: number }
  | { op: "group.add"; campaignId: string; value: unknown; index?: number }
  | { op: "group.set"; campaignId: string; id: string; value: unknown; expected: unknown }
  | { op: "group.remove"; campaignId: string; id: string }
  | { op: "group.move"; campaignId: string; id: string; index: number };

export type OpResult =
  | { ok: true; plan: Plan }
  | { ok: false; code: "conflict" | "gone" | "limit" | "invalid"; error: string };

const OP_NAMES = ["details", "campaign.add", "campaign.set", "campaign.remove", "campaign.move", "group.add", "group.set", "group.remove", "group.move"];

const idOk = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);
const indexOk = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

// The op in a request body, or null when it isn't one.
export function parsePlanOp(v: unknown): PlanOp | null {
  if (!isObj(v) || typeof v.op !== "string" || !OP_NAMES.includes(v.op)) return null;
  const o = v as Record<string, unknown> & { op: PlanOp["op"] };
  const optIndex = o.index === undefined || indexOk(o.index);
  switch (o.op) {
    case "details":
      return isObj(o.value) && isObj(o.expected) ? { op: o.op, value: o.value, expected: o.expected } : null;
    case "campaign.add":
      return isObj(o.value) && optIndex ? { op: o.op, value: o.value, index: o.index as number | undefined } : null;
    case "campaign.set":
      return idOk(o.id) && isObj(o.value) && isObj(o.expected) ? { op: o.op, id: o.id, value: o.value, expected: o.expected } : null;
    case "campaign.remove":
      return idOk(o.id) ? { op: o.op, id: o.id } : null;
    case "campaign.move":
      return idOk(o.id) && indexOk(o.index) ? { op: o.op, id: o.id, index: o.index } : null;
    case "group.add":
      return idOk(o.campaignId) && isObj(o.value) && optIndex ? { op: o.op, campaignId: o.campaignId, value: o.value, index: o.index as number | undefined } : null;
    case "group.set":
      return idOk(o.campaignId) && idOk(o.id) && isObj(o.value) && isObj(o.expected)
        ? { op: o.op, campaignId: o.campaignId, id: o.id, value: o.value, expected: o.expected }
        : null;
    case "group.remove":
      return idOk(o.campaignId) && idOk(o.id) ? { op: o.op, campaignId: o.campaignId, id: o.id } : null;
    case "group.move":
      return idOk(o.campaignId) && idOk(o.id) && indexOk(o.index) ? { op: o.op, campaignId: o.campaignId, id: o.id, index: o.index } : null;
  }
}

// JSON with sorted keys, so the same content compares equal whatever order
// its keys were stored in (Postgres jsonb reorders them).
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (isObj(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);

function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(Math.min(to, next.length), 0, item);
  return next;
}

function insertAt<T>(list: T[], item: T, index: number | undefined): T[] {
  const next = list.slice();
  next.splice(index === undefined ? next.length : Math.min(index, next.length), 0, item);
  return next;
}

const CONFLICT = "Someone else changed this since you opened it.";

// Apply one edit. The result is cleaned again, so ids stay unique.
export function applyPlanOp(plan: Plan, op: PlanOp): OpResult {
  const done = (next: Plan): OpResult => ({ ok: true, plan: cleanPlan(next) });
  switch (op.op) {
    case "details": {
      if (!same(cleanDetails(op.expected), planDetails(plan))) return { ok: false, code: "conflict", error: CONFLICT };
      const value = cleanDetails(op.value);
      if (!value.title) return { ok: false, code: "invalid", error: "Give the plan a title." };
      return done({ ...plan, ...value, campaigns: plan.campaigns });
    }
    case "campaign.add": {
      if (plan.campaigns.length >= MAX_CAMPAIGNS) return { ok: false, code: "limit", error: `A plan holds up to ${MAX_CAMPAIGNS} campaigns.` };
      return done({ ...plan, campaigns: insertAt(plan.campaigns, cleanCampaign(op.value), op.index) });
    }
    case "campaign.set": {
      const i = plan.campaigns.findIndex((c) => c.id === op.id);
      if (i < 0) return { ok: false, code: "gone", error: "Someone else removed this campaign." };
      if (!same(cleanCampaignSettings(op.expected), campaignSettings(plan.campaigns[i]))) return { ok: false, code: "conflict", error: CONFLICT };
      const campaigns = plan.campaigns.slice();
      campaigns[i] = { ...cleanCampaignSettings(op.value), id: op.id, groups: plan.campaigns[i].groups };
      return done({ ...plan, campaigns });
    }
    case "campaign.remove": {
      if (!plan.campaigns.some((c) => c.id === op.id)) return { ok: false, code: "gone", error: "Someone else removed this campaign." };
      return done({ ...plan, campaigns: plan.campaigns.filter((c) => c.id !== op.id) });
    }
    case "campaign.move": {
      const i = plan.campaigns.findIndex((c) => c.id === op.id);
      if (i < 0) return { ok: false, code: "gone", error: "Someone else removed this campaign." };
      return done({ ...plan, campaigns: moveItem(plan.campaigns, i, op.index) });
    }
    default:
      return applyGroupOp(plan, op);
  }
}

function applyGroupOp(plan: Plan, op: Extract<PlanOp, { campaignId: string }>): OpResult {
  const ci = plan.campaigns.findIndex((c) => c.id === op.campaignId);
  if (ci < 0) return { ok: false, code: "gone", error: "Someone else removed this campaign." };
  const campaign = plan.campaigns[ci];
  const withGroups = (groups: PlanGroup[]): OpResult => {
    const campaigns = plan.campaigns.slice();
    campaigns[ci] = { ...campaign, groups };
    return { ok: true, plan: cleanPlan({ ...plan, campaigns }) };
  };
  if (op.op === "group.add") {
    if (campaign.groups.length >= MAX_GROUPS) return { ok: false, code: "limit", error: `A campaign holds up to ${MAX_GROUPS} groups in a plan.` };
    return withGroups(insertAt(campaign.groups, cleanGroup(op.value), op.index));
  }
  const gi = campaign.groups.findIndex((g) => g.id === op.id);
  if (gi < 0) return { ok: false, code: "gone", error: "Someone else removed this group." };
  if (op.op === "group.remove") return withGroups(campaign.groups.filter((g) => g.id !== op.id));
  if (op.op === "group.move") return withGroups(moveItem(campaign.groups, gi, op.index));
  if (!same(cleanGroup(op.expected), campaign.groups[gi])) return { ok: false, code: "conflict", error: CONFLICT };
  const groups = campaign.groups.slice();
  groups[gi] = { ...cleanGroup(op.value), id: op.id };
  return withGroups(groups);
}
