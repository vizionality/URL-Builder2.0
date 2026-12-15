// Campaign plans' client review: where a comment sits in a plan (its target),
// which lines the client can suggest new wording for, the copy of a plan the
// client sees, what changed between two versions, comment threads, and what a
// plan asks of the person who sent it. Pure; the review routes, the plan page
// and the client's review page share it.

import { ASSET_LABELS, CALLOUT_CHARS, KEYWORD_LIMITS, PLATFORMS, SITELINK_CHARS, AD_FIELD_KEYS, adFormatOf, typeLabel, typeSpec, type AdFieldKey } from "@/lib/campaign-plan-specs";
import {
  STATUS_LABELS,
  cleanLine,
  cleanPlan,
  cleanText,
  formatKeyword,
  parseKeyword,
  type Keyword,
  type Line,
  type Plan,
  type PlanAd,
  type PlanAsset,
  type PlanCampaign,
  type PlanGroup,
  type PlanStatus,
} from "@/lib/campaign-plans";
import { budgetText, dateRangeText } from "@/lib/campaign-plan-text";

// ---------- Limits ----------

export const MAX_VERSIONS = 100;
export const MAX_COMMENTS = 1_000;
export const COMMENT_CHARS = 2_000;
export const NOTE_CHARS = 2_000;
export const NAME_CHARS = 100;
export const SUGGESTION_CHARS = 5_000;
export const CONTEXT_CHARS = 500;
export const QUOTE_CHARS = 5_000;
export const LINK_PASSWORD_MIN = 6;
export const LINK_PASSWORD_MAX = 200;

// ---------- Targets ----------

// What a comment is about: a part of the plan ("summary"), or a campaign,
// group, ad or line by its id ("line:3f9a..."). Ids are unique across a
// plan, so a line's id alone finds it.
const SECTIONS = ["plan", "summary", "objectives", "measurement", "budget", "checklist"] as const;
export type Section = (typeof SECTIONS)[number];
const ITEM_KINDS = ["campaign", "group", "ad", "line"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export type Target = { kind: Section } | { kind: ItemKind; id: string };

const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

export function parseTarget(v: unknown): Target | null {
  if (typeof v !== "string") return null;
  if ((SECTIONS as readonly string[]).includes(v)) return { kind: v as Section };
  const i = v.indexOf(":");
  if (i < 0) return null;
  const kind = v.slice(0, i);
  const id = v.slice(i + 1);
  return (ITEM_KINDS as readonly string[]).includes(kind) && ID_RE.test(id) ? { kind: kind as ItemKind, id } : null;
}

export const targetOf = {
  campaign: (id: string) => `campaign:${id}`,
  group: (id: string) => `group:${id}`,
  ad: (id: string) => `ad:${id}`,
  line: (id: string) => `line:${id}`,
};

// The id of the element the plan page shows it in, to scroll to.
export function anchorOf(target: string): string {
  const t = parseTarget(target);
  if (!t || t.kind === "plan") return "plan-top";
  if (t.kind === "campaign") return `pc-${t.id}`;
  if (t.kind === "group") return `pg-${t.id}`;
  if (t.kind === "ad") return `pa-${t.id}`;
  if (t.kind === "line") return `pl-${t.id}`;
  return `plan-${t.kind}`;
}

// ---------- Names, as the plan shows them ----------

export function campaignName(c: PlanCampaign): string {
  return c.name || `Untitled ${PLATFORMS[c.platform].campaignLabel.toLowerCase()}`;
}

export function groupName(c: PlanCampaign, g: PlanGroup, index: number): string {
  return `${typeSpec(c.platform, c.type).groupLabel} ${index + 1}: ${g.name || "untitled"}`;
}

export function adName(c: PlanCampaign, ad: PlanAd, index: number): string {
  const format = adFormatOf(c.platform, c.type);
  return format.singleAd ? format.adLabel : ad.name ? `Ad ${index + 1}: ${ad.name}` : `Ad ${index + 1}`;
}

const FIELD_NAMES: Record<AdFieldKey, string> = {
  primaryText: "Primary text",
  headlines: "Headline",
  longHeadlines: "Long headline",
  descriptions: "Description",
  businessName: "Business name",
};

// One line's name in an ad field ("Headline 3"), with the platform's limits.
function adFieldSpec(c: PlanCampaign, key: AdFieldKey): { one: string; max: number; chars: number | null; recommended?: number } {
  const spec = adFormatOf(c.platform, c.type).fields.find((f) => f.key === key);
  return spec ?? { one: FIELD_NAMES[key], max: 50, chars: null };
}

// ---------- Finding a target ----------

export type Suggest = {
  // The platform's limit for the line, and the length it recommends.
  chars: number | null;
  recommended?: number;
  // A keyword keeps its match type unless the new wording is written
  // [exact] or "phrase".
  keyword?: boolean;
};

export type Located = {
  // Where it is, outermost first: ["Brand search", "Ad group 1: Doors", "Ad 1", "Headline 3"].
  path: string[];
  // What it says now. For a line that can take new wording, the text the
  // wording replaces (a keyword in Google Ads' paste format).
  quote: string;
  // Null: comments only (a section, a campaign, an image or video, ...).
  suggest: Suggest | null;
};

const textOf = (lines: Line[]) => lines.map((l) => l.text).join("\n");
const located = (path: string[], quote: string, suggest: Suggest | null = null): Located => ({ path, quote, suggest });

function keywordSuggest(c: PlanCampaign): Suggest {
  return { chars: KEYWORD_LIMITS[c.platform]?.chars ?? null, keyword: true };
}

function assetSuggest(a: PlanAsset): Suggest | null {
  if (!a.text) return null;
  if (a.kind === "sitelink") return { chars: SITELINK_CHARS };
  if (a.kind === "callout") return { chars: CALLOUT_CHARS };
  return null;
}

function assetQuote(a: PlanAsset): string {
  return assetSuggest(a) ? a.text : [a.text, a.detail, a.url].filter(Boolean).join("\n");
}

// The target in this plan: where it is and what it says. Null when the plan
// doesn't have it (removed, or a section left empty).
export function locateTarget(plan: Plan, target: string): Located | null {
  const t = parseTarget(target);
  if (!t) return null;
  switch (t.kind) {
    case "plan":
      return located(["The whole plan"], "");
    case "summary":
      return plan.summary ? located(["Executive summary"], plan.summary) : null;
    case "objectives":
      return plan.objectives.length ? located(["Objectives"], textOf(plan.objectives)) : null;
    case "measurement":
      return plan.measurement ? located(["Measurement and tracking"], plan.measurement) : null;
    case "budget":
      return plan.campaigns.length ? located(["Budget"], "") : null;
    case "checklist":
      return plan.checklist.length ? located([plan.checklistTitle || "Launch checklist"], textOf(plan.checklist)) : null;
    default:
      return locateItem(plan, t.kind, t.id);
  }
}

function locateItem(plan: Plan, kind: ItemKind, id: string): Located | null {
  if (kind === "line") {
    const o = plan.objectives.findIndex((l) => l.id === id);
    if (o >= 0) return located(["Objectives", `Objective ${o + 1}`], plan.objectives[o].text, { chars: null });
    const k = plan.checklist.findIndex((l) => l.id === id);
    if (k >= 0) return located([plan.checklistTitle || "Launch checklist", `Item ${k + 1}`], plan.checklist[k].text, { chars: null });
  }
  for (const c of plan.campaigns) {
    const cn = campaignName(c);
    if (kind === "campaign" && c.id === id) return located([cn], "");
    if (kind === "line") {
      const neg = c.negatives.find((n) => n.id === id);
      if (neg) return located([cn, "Negative keywords (campaign)"], formatKeyword(neg), keywordSuggest(c));
      const asset = c.assets.find((a) => a.id === id);
      if (asset) return located([cn, ASSET_LABELS[asset.kind]], assetQuote(asset), assetSuggest(asset));
    }
    for (const [gi, g] of c.groups.entries()) {
      const gn = groupName(c, g, gi);
      if (kind === "group" && g.id === id) return located([cn, gn], "");
      if (kind === "line") {
        const found = locateGroupLine(c, g, [cn, gn], id);
        if (found) return found;
      }
      for (const [ai, ad] of g.ads.entries()) {
        const an = adName(c, ad, ai);
        if (kind === "ad" && ad.id === id) return located([cn, gn, an], "");
        if (kind !== "line") continue;
        for (const key of AD_FIELD_KEYS) {
          const lines = ad.fields[key] ?? [];
          const li = lines.findIndex((l) => l.id === id);
          if (li < 0) continue;
          const spec = adFieldSpec(c, key);
          const name = spec.max === 1 ? spec.one : `${spec.one} ${li + 1}`;
          return located([cn, gn, an, name], lines[li].text, { chars: spec.chars, recommended: spec.recommended });
        }
      }
    }
  }
  return null;
}

function locateGroupLine(c: PlanCampaign, g: PlanGroup, path: string[], id: string): Located | null {
  const kw = g.keywords.find((k) => k.id === id);
  if (kw) return located([...path, "Keywords"], formatKeyword(kw), keywordSuggest(c));
  const neg = g.negatives.find((k) => k.id === id);
  if (neg) return located([...path, "Negative keywords"], formatKeyword(neg), keywordSuggest(c));
  const lists: [Line[], string, boolean][] = [
    [g.searchThemes, "Search theme", true],
    [g.images, "Image", false],
    [g.videos, "Video", false],
  ];
  for (const [lines, one, suggestible] of lists) {
    const i = lines.findIndex((l) => l.id === id);
    if (i >= 0) return located([...path, `${one} ${i + 1}`], lines[i].text, suggestible ? { chars: null } : null);
  }
  const picks = g.picks ?? [];
  const p = picks.findIndex((x) => x.id === id);
  if (p >= 0) return located([...path, `Picked image ${p + 1}`], picks[p].name, null);
  return null;
}

// "Brand search > Ad group 1: Doors > Ad 1 > Headline 3"
export function contextOf(where: Located): string {
  return cleanLine(where.path.join(" > "), CONTEXT_CHARS);
}

// ---------- Applying new wording ----------

export type SetLineResult = { ok: true; plan: Plan } | { ok: false; error: string };

// The plan with one line's wording replaced (the line keeps its id, so the
// comments and checks on it follow). A keyword keeps its match type unless
// the wording is written [exact] or "phrase".
export function setLineText(plan: Plan, lineId: string, text: string): SetLineResult {
  const value = cleanLine(text, SUGGESTION_CHARS);
  if (!value) return { ok: false, error: "The new wording is empty." };
  const next = structuredClone(plan);
  let outcome = null as "set" | "fixed" | "empty" | null;
  const setLine = (lines: Line[]) => {
    const line = lines.find((l) => l.id === lineId);
    if (line) {
      line.text = value;
      outcome = "set";
    }
    return Boolean(line);
  };
  const setKeyword = (list: Keyword[]) => {
    const k = list.find((x) => x.id === lineId);
    if (!k) return false;
    const parsed = parseKeyword(value);
    if (!parsed.text) {
      outcome = "empty";
      return true;
    }
    k.text = parsed.text;
    if (/^\[.*\]$|^["“”].*["“”]$/.test(value)) k.match = parsed.match;
    outcome = "set";
    return true;
  };
  const setAsset = (assets: PlanAsset[]) => {
    const a = assets.find((x) => x.id === lineId);
    if (!a) return false;
    if (assetSuggest(a)) {
      a.text = value;
      outcome = "set";
    } else {
      outcome = "fixed";
    }
    return true;
  };
  const fixed = (lines: { id: string }[]) => {
    const found = lines.some((l) => l.id === lineId);
    if (found) outcome = "fixed";
    return found;
  };
  const found =
    setLine(next.objectives) ||
    setLine(next.checklist) ||
    next.campaigns.some(
      (c) =>
        setKeyword(c.negatives) ||
        setAsset(c.assets) ||
        c.groups.some(
          (g) =>
            setKeyword(g.keywords) ||
            setKeyword(g.negatives) ||
            setLine(g.searchThemes) ||
            fixed(g.images) ||
            fixed(g.picks ?? []) ||
            fixed(g.videos) ||
            g.ads.some((ad) => Object.values(ad.fields).some((lines) => Boolean(lines) && setLine(lines as Line[])))
        )
    );
  if (!found) return { ok: false, error: "That line isn't in the plan any more." };
  if (outcome === "empty") return { ok: false, error: "The new wording is empty." };
  if (outcome === "fixed") return { ok: false, error: "This part takes comments, not new wording." };
  return { ok: true, plan: cleanPlan(next) };
}

// ---------- The client's copy ----------

// The plan as the client sees it: without the team's notes, the brief or
// the plan it followed.
export function clientPlan(plan: Plan): Plan {
  return { ...plan, internalNotes: "", brief: "", examplePlanId: null };
}

// ---------- What changed between versions ----------

export type ChangeKind = "added" | "removed" | "changed";

export type PlanChange = {
  kind: ChangeKind;
  // Where: ["Brand search", "Ad group 1: Doors", "Ad 1"]; empty for the plan's own details.
  path: string[];
  // What: "Headline", "Budget", "Campaign".
  what: string;
  before: string;
  after: string;
};

export type PlanDiff = { changes: PlanChange[]; more: number };

export const MAX_CHANGES = 500;

type ListChange = { kind: ChangeKind; before: string; after: string };

// Two lists of lines compared in order: lines both have stay, and between
// them removed lines pair with added ones as changes.
export function diffLists(before: string[], after: string[]): ListChange[] {
  const n = before.length;
  const m = after.length;
  const lcs: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out: ListChange[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    const pairs = Math.min(removed.length, added.length);
    for (let k = 0; k < pairs; k += 1) out.push({ kind: "changed", before: removed[k], after: added[k] });
    for (const r of removed.slice(pairs)) out.push({ kind: "removed", before: r, after: "" });
    for (const a of added.slice(pairs)) out.push({ kind: "added", before: "", after: a });
    removed = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      flush();
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      removed.push(before[i]);
      i += 1;
    } else {
      added.push(after[j]);
      j += 1;
    }
  }
  removed.push(...before.slice(i));
  added.push(...after.slice(j));
  flush();
  return out;
}

class Changes {
  readonly list: PlanChange[] = [];
  more = 0;
  constructor(private readonly max: number) {}
  push(c: PlanChange): void {
    if (this.list.length < this.max) this.list.push(c);
    else this.more += 1;
  }
  text(path: string[], what: string, before: string, after: string): void {
    if (before === after) return;
    this.push({ kind: !before ? "added" : !after ? "removed" : "changed", path, what, before, after });
  }
  lines(path: string[], what: string, before: string[], after: string[]): void {
    for (const c of diffLists(before, after)) this.push({ ...c, path, what });
  }
}

const yesNo = (v: boolean) => (v ? "Yes" : "No");
const texts = (lines: Line[]) => lines.map((l) => l.text);
const ownDates = (c: PlanCampaign) => dateRangeText(c.startDate, c.endDate) || "The plan's dates";
const budgetLabel = (c: PlanCampaign, currency: string) => (c.budget !== null ? budgetText(c, currency) : c.existing ? "Its current budget" : "Not set");
const assetLine = (a: PlanAsset) => `${ASSET_LABELS[a.kind]}: ${[a.text, a.detail.split("\n").map((s) => s.trim()).filter(Boolean).join(", "), a.url].filter(Boolean).join(", ")}`;

// What changed from one version of a plan to the next, in the order the plan
// reads. Campaigns, groups and ads are matched by their ids.
export function diffPlans(a: Plan, b: Plan, max = MAX_CHANGES): PlanDiff {
  const out = new Changes(max);
  out.text([], "Title", a.title, b.title);
  out.text([], "Subtitle", a.subtitle, b.subtitle);
  out.text([], "Dates", dateRangeText(a.startDate, a.endDate), dateRangeText(b.startDate, b.endDate));
  out.text([], "Currency", a.currency, b.currency);
  out.text([], "Executive summary", a.summary, b.summary);
  out.lines(["Objectives"], "Objective", texts(a.objectives), texts(b.objectives));
  out.text([], "Measurement and tracking", a.measurement, b.measurement);
  const old = new Map(a.campaigns.map((c) => [c.id, c]));
  const kept = new Set(b.campaigns.map((c) => c.id));
  for (const c of b.campaigns) {
    const was = old.get(c.id);
    if (was) diffCampaign(out, a, b, was, c);
    else out.push({ kind: "added", path: [], what: "Campaign", before: "", after: `${campaignName(c)} (${typeLabel(c.platform, c.type)})` });
  }
  for (const c of a.campaigns) {
    if (!kept.has(c.id)) out.push({ kind: "removed", path: [], what: "Campaign", before: `${campaignName(c)} (${typeLabel(c.platform, c.type)})`, after: "" });
  }
  out.text([], "Checklist title", a.checklistTitle, b.checklistTitle);
  out.lines([b.checklistTitle || a.checklistTitle || "Launch checklist"], "Item", texts(a.checklist), texts(b.checklist));
  return { changes: out.list, more: out.more };
}

function diffCampaign(out: Changes, pa: Plan, pb: Plan, a: PlanCampaign, b: PlanCampaign): void {
  const path = [campaignName(b)];
  out.text(path, "Name", a.name, b.name);
  out.text(path, "Type", typeLabel(a.platform, a.type), typeLabel(b.platform, b.type));
  out.text(path, "Already running", yesNo(a.existing), yesNo(b.existing));
  out.text(path, "Set up paused", yesNo(a.startPaused), yesNo(b.startPaused));
  out.text(path, "Subtype or goal", a.subtype, b.subtype);
  out.text(path, "Dates", ownDates(a), ownDates(b));
  out.text(path, "Budget", budgetLabel(a, pa.currency), budgetLabel(b, pb.currency));
  out.text(path, "Budget note", a.budgetNote, b.budgetNote);
  out.text(path, "Bid strategy", a.bidding, b.bidding);
  out.text(path, "Conversion goals", a.conversionGoals, b.conversionGoals);
  out.text(path, "Final URL", a.finalUrl, b.finalUrl);
  out.text(path, "Locations", a.locations, b.locations);
  out.text(path, "Offer", a.offer, b.offer);
  out.text(path, "Notes", a.notes, b.notes);
  out.lines([...path, "Negative keywords (campaign)"], "Negative keyword", a.negatives.map(formatKeyword), b.negatives.map(formatKeyword));
  out.lines([...path, "Assets"], "Asset", a.assets.map(assetLine), b.assets.map(assetLine));
  const old = new Map(a.groups.map((g, i) => [g.id, { g, i }]));
  const kept = new Set(b.groups.map((g) => g.id));
  const noun = typeSpec(b.platform, b.type).groupLabel;
  b.groups.forEach((g, gi) => {
    const was = old.get(g.id);
    if (was) diffGroup(out, a, b, was.g, g, gi);
    else out.push({ kind: "added", path, what: noun, before: "", after: groupName(b, g, gi) });
  });
  a.groups.forEach((g, gi) => {
    if (!kept.has(g.id)) out.push({ kind: "removed", path, what: typeSpec(a.platform, a.type).groupLabel, before: groupName(a, g, gi), after: "" });
  });
}

function diffGroup(out: Changes, ca: PlanCampaign, cb: PlanCampaign, a: PlanGroup, b: PlanGroup, index: number): void {
  const path = [campaignName(cb), groupName(cb, b, index)];
  out.text(path, "Name", a.name, b.name);
  out.text(path, "Focus", a.focus, b.focus);
  out.text(path, "Audience", a.audience, b.audience);
  out.text(path, "Locations", a.locations, b.locations);
  out.text(path, "Notes", a.notes, b.notes);
  out.lines(path, "Keyword", a.keywords.map(formatKeyword), b.keywords.map(formatKeyword));
  out.lines(path, "Negative keyword", a.negatives.map(formatKeyword), b.negatives.map(formatKeyword));
  out.lines(path, "Search theme", texts(a.searchThemes), texts(b.searchThemes));
  out.lines(path, "Image", texts(a.images), texts(b.images));
  out.lines(path, "Picked image", (a.picks ?? []).map((x) => x.name), (b.picks ?? []).map((x) => x.name));
  out.lines(path, "Video", texts(a.videos), texts(b.videos));
  const old = new Map(a.ads.map((ad, i) => [ad.id, { ad, i }]));
  const kept = new Set(b.ads.map((ad) => ad.id));
  b.ads.forEach((ad, ai) => {
    const was = old.get(ad.id);
    if (was) diffAd(out, cb, was.ad, ad, [...path, adName(cb, ad, ai)]);
    else out.push({ kind: "added", path, what: "Ad", before: "", after: adName(cb, ad, ai) });
  });
  a.ads.forEach((ad, ai) => {
    if (!kept.has(ad.id)) out.push({ kind: "removed", path, what: "Ad", before: adName(ca, ad, ai), after: "" });
  });
}

function diffAd(out: Changes, c: PlanCampaign, a: PlanAd, b: PlanAd, path: string[]): void {
  out.text(path, "Name", a.name, b.name);
  out.text(path, "Final URL", a.finalUrl, b.finalUrl);
  out.text(path, "Paths", a.paths.filter(Boolean).join("/"), b.paths.filter(Boolean).join("/"));
  for (const key of AD_FIELD_KEYS) {
    out.lines(path, adFieldSpec(c, key).one, texts(a.fields[key] ?? []), texts(b.fields[key] ?? []));
  }
  out.text(path, "Call to action", a.cta, b.cta);
  out.text(path, "Image or video", a.creative, b.creative);
  out.text(path, "Notes", a.notes, b.notes);
}

export function changeCount(diff: PlanDiff): number {
  return diff.changes.length + diff.more;
}

// ---------- Versions and decisions ----------

export type VersionKind = "review" | "final";
export type Decision = "approved" | "changes_requested";

export function isVersionKind(v: unknown): v is VersionKind {
  return v === "review" || v === "final";
}

// Why a version can't be sent now, or null. A final version (the plan with
// the edits the client asked for, no new approval needed) follows an approval.
export function sendProblem(kind: VersionKind, status: PlanStatus, approvedVersion: number | null, versions: number): string | null {
  if (versions >= MAX_VERSIONS) return `A plan keeps up to ${MAX_VERSIONS} versions.`;
  if (kind === "final" && (approvedVersion === null || (status !== "approved" && status !== "live"))) {
    return "Send the final version once the client has approved the plan.";
  }
  return null;
}

// The status a plan moves to when a version goes out: a version to review is
// with the client; a final one leaves the status as it is.
export function statusAfterSend(kind: VersionKind, status: PlanStatus): PlanStatus {
  return kind === "review" ? "with_client" : status;
}

export type SentState = { status: PlanStatus; decision: Decision | null; decidedVersion: number | null; sentVersion: number | null };

// Why a version shouldn't go out from a page that read the plan in status
// `seen`: the client decided, or someone moved the plan, since. A version to
// review would otherwise move an approved plan back to With client. Null
// while the plan is as the page read it.
export function sendStatusProblem(seen: PlanStatus, now: SentState): string | null {
  if (now.status === seen) return null;
  const v = now.sentVersion;
  const decided = v !== null && now.decidedVersion === v ? now.decision : null;
  if (decided === "approved" && now.status === "approved") {
    return `The client approved version ${v} while you had this page open. Check where the plan stands now, then send again if you still mean to.`;
  }
  if (decided === "changes_requested" && now.status === "changes_requested") {
    return `The client asked for changes to version ${v} while you had this page open. Read what they asked, then send again.`;
  }
  return `This plan moved to ${STATUS_LABELS[now.status]} while you had this page open. Check where it stands, then send again.`;
}

// The version a version is compared with, to show what changed: the one
// before it, or for a final version the one the client approved.
export function baseVersionFor(kind: VersionKind, version: number, approvedVersion: number | null): number | null {
  if (kind === "final" && approvedVersion !== null && approvedVersion < version) return approvedVersion;
  return version > 1 ? version - 1 : null;
}

export type DecisionState = { status: PlanStatus; sentVersion: number | null; latestKind: VersionKind | null };

// Why the client can't approve or ask for changes on this version, or null.
export function decisionProblem(state: DecisionState, version: number): string | null {
  if (state.sentVersion === null || state.latestKind === null) return "This plan hasn't been sent for review.";
  if (version !== state.sentVersion) return "A newer version of this plan was sent. Reload the page to see it.";
  if (state.latestKind !== "review") return "This is the final version: there's nothing to approve.";
  if (state.status !== "with_client") return "The team has taken this plan back to work on it. Reload the page to see where it stands.";
  return null;
}

// Asking for changes needs a note unless the client left comments on this
// version that the team hasn't resolved.
export function decisionNeedsNote(decision: Decision, openClientComments: number): boolean {
  return decision === "changes_requested" && openClientComments === 0;
}

// ---------- Comments ----------

export type AuthorKind = "client" | "team";

export type ReviewComment = {
  id: string;
  parentId: string | null;
  version: number;
  target: string;
  // Where it was and what it said then, so it reads the same after the plan changes.
  context: string;
  quote: string;
  body: string;
  // New wording for the line (a client's comment on a line only).
  suggestion: string | null;
  authorKind: AuthorKind;
  authorName: string;
  createdAt: string;
  resolvedAt: string | null;
  appliedAt: string | null;
  // The team's side only (null on the review page).
  resolvedBy: string | null;
  appliedBy: string | null;
  needsTeam: boolean;
};

export type Thread = { root: ReviewComment; replies: ReviewComment[] };

const byCreated = (x: ReviewComment, y: ReviewComment) => (x.createdAt < y.createdAt ? -1 : x.createdAt > y.createdAt ? 1 : 0);

// Comments as threads: each comment with its replies, oldest first.
export function threadsOf(comments: ReviewComment[]): Thread[] {
  const replies = new Map<string, ReviewComment[]>();
  for (const c of comments) if (c.parentId) replies.set(c.parentId, [...(replies.get(c.parentId) ?? []), c]);
  return comments
    .filter((c) => !c.parentId)
    .sort(byCreated)
    .map((root) => ({ root, replies: (replies.get(root.id) ?? []).sort(byCreated) }));
}

// A plan's comments hold up to this many bytes of text in all, so the list the
// team's Review tab and the client's page get in one response stays well under
// the 4.5 MB a response can carry. A long comment with new wording is about 12
// KB, an ordinary one well under 1 KB.
export const MAX_COMMENT_BYTES = 1_500_000;

export type CommentText = Pick<ReviewComment, "context" | "quote" | "body" | "suggestion" | "authorName">;

// The bytes a comment's text takes in a response.
export function commentBytes(c: CommentText): number {
  return new TextEncoder().encode(JSON.stringify([c.context, c.quote, c.body, c.suggestion ?? "", c.authorName])).length;
}

export type CommentStats = { count: number; bytes: number };

// Whether a plan whose comments are `stats` takes one more.
export function commentFits(stats: CommentStats, next: CommentText): boolean {
  return stats.count < MAX_COMMENTS && stats.bytes + commentBytes(next) <= MAX_COMMENT_BYTES;
}

// Whether a plan's comments, counted with one just saved, are within its
// limits: two saved at once each passed commentFits on the count before
// either, so the one over the limit is taken back.
export function commentsWithin(stats: CommentStats): boolean {
  return stats.count <= MAX_COMMENTS && stats.bytes <= MAX_COMMENT_BYTES;
}

export const isOpen = (t: Thread) => t.root.resolvedAt === null;
// The client wrote last and nobody on the team has answered or resolved it.
export const needsTeam = (t: Thread) => isOpen(t) && t.root.needsTeam;

// After the team deletes a reply (`deleted`) from an open thread: whether the
// thread now waits for the team, or null to leave it as it is. Only a deleted
// latest message changes it: then whoever wrote what is now the latest
// decides (a client's reply deleted after the team's answer stops the wait; a
// team answer deleted after the client's question brings it back).
export function waitingAfterDelete(root: ReviewComment, replies: ReviewComment[], deleted: ReviewComment): boolean | null {
  if (root.resolvedAt !== null) return null;
  const left = replies.filter((r) => r.id !== deleted.id);
  if (left.some((r) => r.createdAt > deleted.createdAt)) return null;
  const last = [root, ...left].sort(byCreated)[left.length];
  const waiting = last.authorKind === "client";
  return waiting === root.needsTeam ? null : waiting;
}

// A comment as the review page gets it: without who on the team resolved or
// applied it, and a team member known only by their email as "The team" (the
// page is open to anyone with its link).
export function publicComment(c: ReviewComment): ReviewComment {
  const authorName = c.authorKind === "team" && c.authorName.includes("@") ? "The team" : c.authorName;
  return { ...c, authorName, resolvedBy: null, appliedBy: null, needsTeam: false };
}

export function cleanName(v: unknown): string {
  return cleanLine(v, NAME_CHARS);
}

export function cleanBody(v: unknown): string {
  return cleanText(v, COMMENT_CHARS);
}

export function cleanNote(v: unknown): string {
  return cleanText(v, NOTE_CHARS);
}

export function cleanSuggestion(v: unknown): string {
  return cleanLine(v, SUGGESTION_CHARS);
}

// ---------- What a plan asks of its sender ----------

export type PlanAttentionKind = "changes" | "approved";

// The client asked for changes (make them, then send it again), or approved
// it (set the campaigns up, then mark it Live).
export function planAttentionKind(p: { status: PlanStatus; decision: Decision | null }): PlanAttentionKind | null {
  if (p.status === "changes_requested") return "changes";
  if (p.status === "approved" && p.decision === "approved") return "approved";
  return null;
}

// reminders: launch reminders due (approved and live plans), for every analyst
// and admin who sees the client.
export type PlanAttention = { changes: number; approved: number; comments: number; reminders: number };

export function planAttentionTotal(a: PlanAttention): number {
  return a.changes + a.approved + a.comments + a.reminders;
}
