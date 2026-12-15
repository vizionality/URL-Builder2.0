// Checks a campaign plan against the platforms' specs before anyone sees it:
// text over the limits, too few or too many lines, repeated lines and
// keywords, negatives that block the plan's own keywords, missing names and
// links, and dates that don't add up. Pure; the Checks tab and the editor's
// inline notes read it.

import {
  CALLOUT_CHARS,
  KEYWORD_LIMITS,
  PLATFORMS,
  PMAX_VIDEOS_MAX,
  SEARCH_THEMES_MAX,
  SITELINK_CHARS,
  SITELINK_LINE_CHARS,
  SNIPPET_VALUES,
  SNIPPET_VALUE_CHARS,
  adFormatOf,
  typeSpec,
  type AdFormat,
  type FieldSpec,
} from "@/lib/campaign-plan-specs";
import {
  campaignDates,
  charCount,
  formatKeyword,
  type Keyword,
  type Line,
  type Plan,
  type PlanAd,
  type PlanAsset,
  type PlanCampaign,
  type PlanGroup,
} from "@/lib/campaign-plans";

export type IssueLevel = "error" | "warning";

export type IssueWhere = {
  campaignId?: string;
  groupId?: string;
  adId?: string;
  // An ad field ("headlines"), or the part of a campaign or group ("keywords").
  field?: string;
  lineId?: string;
};

export type PlanIssue = {
  level: IssueLevel;
  where: IssueWhere;
  // What it's about: "Headline 3", "Final URL", "Keyword [garage doors]".
  label: string;
  text: string;
};

// A link a platform takes: http(s), a host with a dot, no spaces.
export function isHttpUrl(s: string): boolean {
  if (/\s/.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".");
  } catch {
    return false;
  }
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter(Boolean);
const article = (noun: string) => (/^[aeiou]/i.test(noun) ? "an" : "a");
const LINK_FIX = "Use a full link that starts with https://.";

function isSearchPlatform(c: PlanCampaign): boolean {
  return c.platform === "google" || c.platform === "microsoft";
}

// Whether a negative keyword stops the searches a keyword is there for:
// broad when all its words are in the keyword, phrase when they're in it in
// order, exact when it is the keyword.
export function negativeBlocks(negative: Keyword, keyword: Keyword): boolean {
  const neg = words(negative.text);
  const kw = words(keyword.text);
  if (neg.length === 0 || kw.length === 0) return false;
  if (negative.match === "exact") return neg.join(" ") === kw.join(" ");
  if (negative.match === "broad") return neg.every((w) => kw.includes(w));
  for (let i = 0; i + neg.length <= kw.length; i += 1) {
    if (neg.every((w, j) => kw[i + j] === w)) return true;
  }
  return false;
}

export function checkPlan(plan: Plan, org?: PlanOrg | null): PlanIssue[] {
  const issues: PlanIssue[] = [];
  if (plan.startDate && plan.endDate && plan.endDate < plan.startDate) {
    issues.push({ level: "error", where: {}, label: "Plan dates", text: "The end date is before the start date." });
  }
  const names = new Set<string>();
  for (const c of plan.campaigns) {
    const key = `${c.platform}:${norm(c.name)}`;
    if (c.name && names.has(key)) {
      issues.push({
        level: "warning",
        where: { campaignId: c.id, field: "name" },
        label: "Campaign name",
        text: `Another ${PLATFORMS[c.platform].label} campaign in this plan has the same name.`,
      });
    }
    names.add(key);
    checkCampaign(plan, c, issues);
  }
  if (org) issues.push(...sectorIssues(plan, org));
  return issues;
}

// ---------- Sector warnings ----------

// What the client's Onboarding page says about it (lib/onboarding.ts).
export type PlanOrg = { sector: string | null; nonprofit: boolean };

// Ad policies that apply to the client's sector, for the platforms the plan
// uses: warnings to check before launch, once per platform (checked Dec 2026
// against Google's and Meta's policy pages; they change).
const SECTOR_RULES: { sectors: string[]; platform: "google" | "meta"; label: string; text: string }[] = [
  {
    sectors: ["health"],
    platform: "google",
    label: "Health: Google Ads policy",
    text:
      "Google's Healthcare and medicines policy: some health ads need Google certification and run only in approved countries " +
      "(prescription drugs, online pharmacies, addiction services, and some treatments), and health conditions can't be used for personalized targeting.",
  },
  {
    sectors: ["health"],
    platform: "meta",
    label: "Health: Meta ad policy",
    text:
      "Meta doesn't allow ads that imply someone's health condition (\"Struggling with anxiety?\"), and prescription drugs, " +
      "addiction treatment and some other health products need Meta's approval first.",
  },
  {
    sectors: ["finance"],
    platform: "google",
    label: "Finance: Google Ads policy",
    text:
      "Google may need the advertiser verified for financial services in each country targeted before the ads run. " +
      "In the US and Canada, credit ads can't target by age, gender, parental or marital status, or ZIP code.",
  },
  {
    sectors: ["finance"],
    platform: "meta",
    label: "Finance: Meta special ad category",
    text:
      "Meta needs the Financial products and services special ad category on these campaigns (loans, credit cards, insurance, investing and more): " +
      "age, gender and postcode targeting are limited, and some audience options aren't available.",
  },
  {
    sectors: ["real_estate"],
    platform: "google",
    label: "Real estate: Google Ads policy",
    text: "In the US and Canada, housing ads can't target by age, gender, parental or marital status, or ZIP code.",
  },
  {
    sectors: ["real_estate"],
    platform: "meta",
    label: "Real estate: Meta special ad category",
    text:
      "Meta needs the Housing special ad category on ads for homes to buy or rent, mortgages and home insurance: " +
      "age, gender and postcode targeting are limited, and some audience options aren't available.",
  },
  {
    sectors: ["nonprofit", "social_services", "environment", "faith"],
    platform: "meta",
    label: "Causes: Meta special ad category",
    text:
      "Ads about a social issue (the environment, health, civil rights, immigration and more) or that advocate for a cause need Meta's " +
      "Social issues, elections or politics category: the ad account must be authorized and the ads carry a \"Paid for by\" disclaimer.",
  },
];

export function sectorIssues(plan: Plan, org: PlanOrg): PlanIssue[] {
  const tags = new Set([org.sector ?? "", org.nonprofit ? "nonprofit" : ""].filter(Boolean));
  const platforms = new Set(plan.campaigns.map((c) => c.platform));
  const seen = new Set<string>();
  const out: PlanIssue[] = [];
  for (const r of SECTOR_RULES) {
    if (!platforms.has(r.platform) || !r.sectors.some((x) => tags.has(x)) || seen.has(r.label)) continue;
    seen.add(r.label);
    out.push({ level: "warning", where: {}, label: r.label, text: r.text });
  }
  return out;
}

function checkCampaign(plan: Plan, c: PlanCampaign, issues: PlanIssue[]): void {
  const spec = typeSpec(c.platform, c.type);
  const at = (field: string) => ({ campaignId: c.id, field });
  if (!c.name) issues.push({ level: "warning", where: at("name"), label: "Campaign name", text: "Name this campaign." });
  const { start, end } = campaignDates(c, plan);
  if (start && end && end < start) {
    issues.push({ level: "error", where: at("dates"), label: "Dates", text: "The end date is before the start date." });
  } else if ((c.startDate && plan.startDate && c.startDate < plan.startDate) || (c.endDate && plan.endDate && c.endDate > plan.endDate)) {
    issues.push({ level: "warning", where: at("dates"), label: "Dates", text: "Runs outside the plan's dates." });
  }
  if (c.budget === null && !c.existing) issues.push({ level: "warning", where: at("budget"), label: "Budget", text: "No budget yet." });
  if (c.finalUrl && !isHttpUrl(c.finalUrl)) issues.push({ level: "error", where: at("finalUrl"), label: "Final URL", text: LINK_FIX });
  if (c.groups.length === 0) {
    const noun = spec.groupLabel.toLowerCase();
    issues.push({ level: "warning", where: at("groups"), label: PLATFORMS[c.platform].campaignLabel, text: `Add ${article(noun)} ${noun}.` });
  }
  if (isSearchPlatform(c)) {
    for (const a of c.assets) checkAsset(c, a, issues);
    checkKeywordList(c, c.negatives, at("negatives"), "Negative keyword", issues);
  }

  // A keyword in two of the campaign's groups makes them compete.
  const firstGroup = new Map<string, PlanGroup>();
  for (const g of c.groups) {
    checkGroup(c, g, issues);
    if (!isSearchPlatform(c)) continue;
    const here = new Set<string>();
    for (const k of g.keywords) {
      const key = `${k.match}:${norm(k.text)}`;
      const where = { campaignId: c.id, groupId: g.id, field: "keywords", lineId: k.id };
      const label = `Keyword ${formatKeyword(k)}`;
      const other = firstGroup.get(key);
      if (!here.has(key) && other) {
        const name = other.name ? `"${other.name}"` : "another group";
        issues.push({ level: "warning", where, label, text: `Also in ${name}: the two compete for the same searches.` });
      }
      here.add(key);
      if (!other) firstGroup.set(key, g);
      const blocker = [...c.negatives, ...g.negatives].find((n) => negativeBlocks(n, k));
      if (blocker) issues.push({ level: "warning", where, label, text: `The negative keyword ${formatKeyword(blocker)} blocks its searches.` });
    }
  }
}

function checkAsset(c: PlanCampaign, a: PlanAsset, issues: PlanIssue[]): void {
  const where = { campaignId: c.id, field: "assets", lineId: a.id };
  const push = (level: IssueLevel, label: string, text: string) => issues.push({ level, where, label, text });
  const n = charCount(a.text);
  const lines = a.detail.split("\n").map((l) => l.trim()).filter(Boolean);
  if (a.url && !isHttpUrl(a.url)) push("error", `${assetName(a)}: link`, LINK_FIX);
  if (a.kind === "sitelink") {
    const label = assetName(a);
    if (n > SITELINK_CHARS) push("error", label, `${n} characters, over the limit of ${SITELINK_CHARS}.`);
    if (!a.url) push("warning", label, "No link yet.");
    if (lines.length === 1) push("warning", label, "Add both description lines, or none.");
    if (lines.length > 2) push("error", label, `Up to 2 description lines: ${lines.length} listed.`);
    lines.slice(0, 2).forEach((line, i) => {
      const len = charCount(line);
      if (len > SITELINK_LINE_CHARS) push("error", `${label}: description line ${i + 1}`, `${len} characters, over the limit of ${SITELINK_LINE_CHARS}.`);
    });
  } else if (a.kind === "callout") {
    if (n > CALLOUT_CHARS) push("error", assetName(a), `${n} characters, over the limit of ${CALLOUT_CHARS}.`);
  } else if (a.kind === "snippet") {
    const values = a.detail.split(/[\n,]/).map((v) => v.trim()).filter(Boolean);
    const label = assetName(a);
    if (values.length < SNIPPET_VALUES.min) push("warning", label, `Add at least ${SNIPPET_VALUES.min} values (${values.length} so far).`);
    if (values.length > SNIPPET_VALUES.max) push("error", label, `Up to ${SNIPPET_VALUES.max} values: ${values.length} listed.`);
    for (const v of values) {
      const len = charCount(v);
      if (len > SNIPPET_VALUE_CHARS) push("error", `${label}: "${v}"`, `${len} characters, over the limit of ${SNIPPET_VALUE_CHARS}.`);
    }
  }
}

function assetName(a: PlanAsset): string {
  const kind = a.kind === "sitelink" ? "Sitelink" : a.kind === "callout" ? "Callout" : a.kind === "snippet" ? "Snippet" : a.kind === "promotion" ? "Promotion" : "Asset";
  return a.text ? `${kind} "${a.text}"` : kind;
}

function checkKeywordList(c: PlanCampaign, list: Keyword[], where: IssueWhere, noun: string, issues: PlanIssue[]): void {
  const limits = KEYWORD_LIMITS[c.platform];
  const listed = new Set<string>();
  for (const k of list) {
    const label = `${noun} ${formatKeyword(k)}`;
    const at = { ...where, lineId: k.id };
    if (limits) {
      const n = charCount(k.text);
      if (n > limits.chars) issues.push({ level: "error", where: at, label, text: `${n} characters, over the limit of ${limits.chars}.` });
      const count = words(k.text).length;
      if (limits.words !== null && count > limits.words) {
        issues.push({ level: "error", where: at, label, text: `${count} words, over the limit of ${limits.words}.` });
      }
    }
    const key = `${k.match}:${norm(k.text)}`;
    if (listed.has(key)) issues.push({ level: "warning", where: at, label, text: "Listed twice." });
    listed.add(key);
  }
}

function checkGroup(c: PlanCampaign, g: PlanGroup, issues: PlanIssue[]): void {
  const spec = typeSpec(c.platform, c.type);
  const format = adFormatOf(c.platform, c.type);
  const noun = spec.groupLabel.toLowerCase();
  const at = (field: string) => ({ campaignId: c.id, groupId: g.id, field });
  if (!g.name) issues.push({ level: "warning", where: at("name"), label: spec.groupLabel, text: "Give it a name." });
  if (isSearchPlatform(c) && spec.groupFields.includes("keywords")) {
    if (g.keywords.length === 0 && !c.existing) issues.push({ level: "warning", where: at("keywords"), label: "Keywords", text: "No keywords yet." });
    checkKeywordList(c, g.keywords, at("keywords"), "Keyword", issues);
    checkKeywordList(c, g.negatives, at("negatives"), "Negative keyword", issues);
  }
  if (c.platform === "google" && c.type === "pmax") {
    if (g.searchThemes.length > SEARCH_THEMES_MAX) {
      issues.push({ level: "error", where: at("searchThemes"), label: "Search themes", text: `Up to ${SEARCH_THEMES_MAX}: ${g.searchThemes.length} listed.` });
    }
    if (g.videos.length > PMAX_VIDEOS_MAX) {
      issues.push({ level: "error", where: at("videos"), label: "Videos", text: `Up to ${PMAX_VIDEOS_MAX}: ${g.videos.length} listed.` });
    }
  }
  if (g.ads.length === 0) {
    issues.push({ level: "warning", where: at("ads"), label: format.adLabel, text: format.singleAd ? `Add the ${noun}'s text.` : "No ads yet." });
  } else if (format.singleAd && g.ads.length > 1) {
    issues.push({
      level: "warning",
      where: at("ads"),
      label: format.adLabel,
      text: `${article(noun) === "an" ? "An" : "A"} ${noun} has one set of text: merge the other ${g.ads.length - 1} into it or remove them.`,
    });
  } else if (format.maxAds && g.ads.length > format.maxAds) {
    issues.push({
      level: "warning",
      where: at("ads"),
      label: "Ads",
      text: `${PLATFORMS[c.platform].label} runs up to ${format.maxAds} ${format.adLabel.toLowerCase()}s in ${article(noun)} ${noun}.`,
    });
  }
  g.ads.forEach((ad, i) => checkAd(c, g, format, ad, i, issues));
}

function checkLines(c: PlanCampaign, spec: FieldSpec, lines: Line[], where: IssueWhere, issues: PlanIssue[]): void {
  const platform = PLATFORMS[c.platform].label;
  const strict = isSearchPlatform(c);
  if (lines.length < spec.min) {
    const want = spec.min === 1 ? `at least one ${spec.one.toLowerCase()}` : `at least ${spec.min}`;
    issues.push({ level: "warning", where, label: spec.label, text: `Add ${want} (${lines.length} so far).` });
  }
  if (lines.length > spec.max) issues.push({ level: "error", where, label: spec.label, text: `Up to ${spec.max}: ${lines.length} listed.` });
  const first = new Map<string, number>();
  lines.forEach((line, i) => {
    const label = spec.max === 1 ? spec.one : `${spec.one} ${i + 1}`;
    const at = { ...where, lineId: line.id };
    const n = charCount(line.text);
    if (spec.chars !== null && n > spec.chars) {
      issues.push({ level: "error", where: at, label, text: `${n} characters, over the limit of ${spec.chars}.` });
    } else if (spec.recommended !== undefined && n > spec.recommended) {
      const tip = spec.tip ? ` (${spec.tip})` : "";
      issues.push({ level: "warning", where: at, label, text: `${n} characters: ${platform} recommends ${spec.recommended} or fewer${tip}, or it may be cut off.` });
    }
    if (spec.noExclamation && line.text.includes("!")) issues.push({ level: "error", where: at, label, text: `${platform} doesn't allow ! in headlines.` });
    const key = norm(line.text);
    const earlier = first.get(key);
    if (earlier !== undefined) {
      issues.push({ level: strict ? "error" : "warning", where: at, label, text: `Same as ${spec.one.toLowerCase()} ${earlier + 1}.` });
    } else {
      first.set(key, i);
    }
  });
  const short = spec.short;
  if (short && lines.length > 0 && !lines.some((l) => charCount(l.text) <= short.chars)) {
    const why = short.why ? `, ${short.why}` : "";
    issues.push({
      level: short.hard ? "error" : "warning",
      where,
      label: spec.label,
      text: `${short.hard ? "One must be" : "Make one"} ${short.chars} characters or fewer${why}.`,
    });
  }
}

function checkAd(c: PlanCampaign, g: PlanGroup, format: AdFormat, ad: PlanAd, index: number, issues: PlanIssue[]): void {
  const base = { campaignId: c.id, groupId: g.id, adId: ad.id };
  const name = format.singleAd ? format.adLabel : ad.name || `Ad ${index + 1}`;
  for (const spec of format.fields) checkLines(c, spec, ad.fields[spec.key] ?? [], { ...base, field: spec.key }, issues);
  if (format.pathChars) {
    const max = format.pathChars;
    ad.paths.forEach((p, i) => {
      const n = charCount(p);
      if (n > max) issues.push({ level: "error", where: { ...base, field: "paths" }, label: `Path ${i + 1}`, text: `${n} characters, over the limit of ${max}.` });
    });
    if (!ad.paths[0] && ad.paths[1]) issues.push({ level: "error", where: { ...base, field: "paths" }, label: "Path 2", text: "Fill in path 1 first." });
  }
  if (format.ctaChars && charCount(ad.cta) > format.ctaChars) {
    issues.push({ level: "error", where: { ...base, field: "cta" }, label: "Call to action", text: `${charCount(ad.cta)} characters, over the limit of ${format.ctaChars}.` });
  }
  if (c.platform === "other") return;
  const url = ad.finalUrl || c.finalUrl;
  if (ad.finalUrl && !isHttpUrl(ad.finalUrl)) {
    issues.push({ level: "error", where: { ...base, field: "finalUrl" }, label: `${name}: final URL`, text: LINK_FIX });
  } else if (!url) {
    issues.push({ level: "warning", where: { ...base, field: "finalUrl" }, label: name, text: "No final URL. Add one here or to the campaign." });
  } else if (format.displayUrlChars && ad.paths[0] && isHttpUrl(url)) {
    const shown = [new URL(url).hostname, ...ad.paths.filter(Boolean)].join("/");
    const n = charCount(shown);
    if (n > format.displayUrlChars) {
      issues.push({
        level: "error",
        where: { ...base, field: "paths" },
        label: "Display URL",
        text: `${shown} is ${n} characters: the domain and paths together take ${format.displayUrlChars} at most.`,
      });
    }
  }
}

// The issues by where the plan shows them: under a line (a headline, a
// keyword, an asset), an ad's field or the ad, a group, a campaign or the
// plan; and every issue of each campaign and group, for their counts.
export type IssueIndex = {
  plan: PlanIssue[];
  campaignOwn: Map<string, PlanIssue[]>;
  groupOwn: Map<string, PlanIssue[]>;
  // `${adId}:${field}`, or the ad's id for an issue about the whole ad.
  ad: Map<string, PlanIssue[]>;
  line: Map<string, PlanIssue[]>;
  allCampaign: Map<string, PlanIssue[]>;
  allGroup: Map<string, PlanIssue[]>;
};

export function indexIssues(issues: PlanIssue[]): IssueIndex {
  const index: IssueIndex = { plan: [], campaignOwn: new Map(), groupOwn: new Map(), ad: new Map(), line: new Map(), allCampaign: new Map(), allGroup: new Map() };
  const add = (map: Map<string, PlanIssue[]>, key: string, issue: PlanIssue) => map.set(key, [...(map.get(key) ?? []), issue]);
  for (const issue of issues) {
    const w = issue.where;
    if (!w.campaignId) {
      index.plan.push(issue);
      continue;
    }
    add(index.allCampaign, w.campaignId, issue);
    if (w.groupId) add(index.allGroup, w.groupId, issue);
    if (w.lineId) add(index.line, w.lineId, issue);
    else if (w.adId) add(index.ad, w.field ? `${w.adId}:${w.field}` : w.adId, issue);
    else if (w.groupId) add(index.groupOwn, w.groupId, issue);
    else add(index.campaignOwn, w.campaignId, issue);
  }
  return index;
}

export function issueCounts(issues: PlanIssue[]): { errors: number; warnings: number } {
  let errors = 0;
  for (const i of issues) if (i.level === "error") errors += 1;
  return { errors, warnings: issues.length - errors };
}
