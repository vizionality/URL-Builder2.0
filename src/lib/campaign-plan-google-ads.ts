// A plan's new Google Search campaigns as Google Ads API requests, for Create
// in Google Ads on the Launch tab: one googleAds:mutate request per campaign,
// all or nothing, that creates its budget, the campaign (paused, Google Search
// only, people in its countries, not EU political ads), its location,
// language and negative keywords, its sitelinks, callouts and structured
// snippets, its ad groups, keywords and responsive search ads with their pins.
// Temporary IDs (negative numbers) tie the pieces together in the request.
// Pure: the route sends them (lib/google-ads.ts, createWithGoogleAds). Field
// names are the API's v26 REST names (camelCase).
//
// What a campaign can't be created without (a name, a budget a day, countries
// to target, bidding the API can set) blocks it; what it can do without (an ad
// short of lines, a promotion) is left out with a note, as in the Editor file.

import { campaignDates, type Plan, type PlanAsset, type PlanCampaign } from "@/lib/campaign-plans";
import { SNIPPET_VALUES } from "@/lib/campaign-plan-specs";
import { SNIPPET_HEADERS, dailyBudget, editorCampaigns, keywordText } from "@/lib/campaign-plan-launch";
import { readBidding, readPins, readTargeting, type Bidding } from "@/lib/campaign-plan-settings";

const HEADLINES = 15;
const DESCRIPTIONS = 4;

// Google Ads' language IDs (languageConstants/<id>), by the Launch tab's codes.
export const LANGUAGE_IDS: Record<string, number> = { en: 1000, de: 1001, fr: 1002, es: 1003, it: 1004, nl: 1010, pt: 1014 };

const MATCH = { exact: "EXACT", phrase: "PHRASE", broad: "BROAD" } as const;

// The bidding the API sets here: Maximize clicks (with its bid limit),
// Maximize conversions and Target CPA (with its target).
const BIDDING_FIELDS: Partial<Record<Bidding["strategy"], true>> = {
  "Maximize clicks": true,
  "Maximize conversions": true,
  "Target CPA": true,
};

export type MutateOperation = Record<string, { create: Record<string, unknown> }>;

export type CampaignRequest = {
  // The plan's campaign.
  campaignId: string;
  name: string;
  // Why it can't be created; empty when it can.
  blockers: string[];
  // The blockers the panel can fix on the spot, saving to the plan.
  fixes: Fix[];
  // What it leaves out.
  notes: string[];
  // The request body, and what each operation is (for Google's errors).
  body: { mutateOperations: MutateOperation[]; partialFailure: false; validateOnly: boolean } | null;
  labels: string[];
  counts: {
    groups: number;
    keywords: number;
    negatives: number;
    ads: number;
    pins: number;
    sitelinks: number;
    callouts: number;
    snippets: number;
    locations: string[];
  };
  // What the dialog shows: its budget a day, dates and bidding.
  budget: number | null;
  start: string | null;
  end: string | null;
  bidding: string | null;
};

export type Fix = "budget" | "bidding" | "locations";

// The bidding the panel can set, and the plan text it writes for each, which
// readBidding reads back (amounts in the plan's currency).
export const FIX_STRATEGIES = ["Maximize clicks", "Maximize conversions", "Target CPA"] as const;
export type FixStrategy = (typeof FIX_STRATEGIES)[number];

const amountText = (n: number, currency: string) => (currency === "USD" ? `$${n.toFixed(2)}` : `${n.toFixed(2)} ${currency}`);

export function biddingFixText(strategy: FixStrategy, amount: number | null, currency: string): string {
  if (strategy === "Maximize clicks") return amount ? `Maximize clicks, max CPC ${amountText(amount, currency)}` : "Maximize clicks";
  if (strategy === "Target CPA") return `Target CPA ${amountText(amount ?? 0, currency)}`;
  return "Maximize conversions";
}

export const locationsFixText = (countries: readonly string[]) => countries.join(", ");

export type CreateOptions = {
  customerId: string;
  language: string;
  // Today in the Ads account's time zone: a start date before it is left out.
  today: string;
  validateOnly: boolean;
};

const micros = (n: number) => String(Math.round(n * 1_000_000));

// "Maximize clicks, up to $4.00 a click"
export function biddingText(b: Bidding, currency: string): string {
  const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2 });
  if (b.strategy === "Maximize clicks" && b.maxCpc) return `Maximize clicks, up to ${money(b.maxCpc)} a click`;
  if (b.strategy === "Target CPA" && b.target) return `Target CPA of ${money(b.target)}`;
  return b.strategy;
}

// One request per new Search campaign of the plan (the Editor file's).
export function campaignRequests(plan: Plan, opts: CreateOptions): CampaignRequest[] {
  return editorCampaigns(plan).map((c) => campaignRequest(plan, c, opts));
}

export function campaignRequest(plan: Plan, c: PlanCampaign, opts: CreateOptions): CampaignRequest {
  const name = c.name.trim();
  const customer = `customers/${opts.customerId}`;
  const ops: MutateOperation[] = [];
  const labels: string[] = [];
  const blockers: string[] = [];
  const notes: string[] = [];
  const counts: CampaignRequest["counts"] = {
    groups: 0,
    keywords: 0,
    negatives: 0,
    ads: 0,
    pins: 0,
    sitelinks: 0,
    callouts: 0,
    snippets: 0,
    locations: [],
  };
  let next = 0;
  const tempName = (kind: string) => `${customer}/${kind}/${--next}`;
  const add = (kind: string, create: Record<string, unknown>, label: string) => {
    ops.push({ [kind]: { create } });
    labels.push(label);
  };

  const fixes: Fix[] = [];
  if (!name) blockers.push("It has no name.");
  const budget = dailyBudget(c, plan);
  if (budget === null) blockers.push("It has no budget a day (a budget for the dates needs an end date).");
  else if (budget <= 0) blockers.push("Its budget is zero.");
  if (budget === null || budget <= 0) fixes.push("budget");
  const bidding = readBidding(c.bidding);
  if (!bidding) blockers.push(`Its bidding isn't one Create can set${c.bidding.trim() ? ` ("${c.bidding.trim().split("\n")[0]}")` : ""}: write Maximize clicks, Maximize conversions or Target CPA in the plan.`);
  else if (!BIDDING_FIELDS[bidding.strategy]) blockers.push(`Create can't set ${bidding.strategy} yet: create this campaign in Google Ads, or bid with Maximize clicks, Maximize conversions or Target CPA.`);
  else if (bidding.strategy === "Target CPA" && !bidding.target) blockers.push("It bids to a target CPA the plan doesn't give.");
  if (!bidding || !BIDDING_FIELDS[bidding.strategy] || (bidding.strategy === "Target CPA" && !bidding.target)) fixes.push("bidding");
  const targeting = readTargeting(c.locations);
  if (!targeting) {
    fixes.push("locations");
    blockers.push(
      c.locations.trim()
        ? `Its locations ("${c.locations.trim().split("\n")[0]}") aren't only countries: Create only targets countries, so a campaign can't end up showing everywhere.`
        : "Its locations aren't in the plan: without them it could show anywhere.",
    );
  } else {
    counts.locations = targeting.countries.map((p) => p.name);
  }
  const languageId = LANGUAGE_IDS[opts.language];
  if (!languageId) blockers.push("Pick its language.");

  const { start, end } = campaignDates(c, plan);
  let startCell: string | null = null;
  if (start && start >= opts.today) startCell = start;
  else if (start) notes.push("Its start date has passed, so it starts when someone turns it on.");
  let endCell: string | null = null;
  if (end && end >= opts.today && (!startCell || end >= startCell)) endCell = end;
  else if (end && end < opts.today) blockers.push("Its end date has passed.");

  const base = {
    campaignId: c.id,
    name: name || "Unnamed campaign",
    notes,
    labels,
    counts,
    budget,
    start: startCell,
    end: endCell,
    bidding: bidding ? biddingText(bidding, plan.currency || "USD") : null,
  };
  if (blockers.length || !bidding || !targeting || budget === null) return { ...base, blockers, fixes, body: null };

  // ---- Budget and campaign ----
  const budgetName = tempName("campaignBudgets");
  add(
    "campaignBudgetOperation",
    {
      resourceName: budgetName,
      name: `${name} budget (VizionIQ ${opts.today})`,
      amountMicros: micros(budget),
      deliveryMethod: "STANDARD",
      // Google makes a budget shared unless told otherwise.
      explicitlyShared: false,
    },
    "The campaign's budget",
  );
  const campaign = tempName("campaigns");
  const biddingField =
    bidding.strategy === "Maximize clicks"
      ? { targetSpend: bidding.maxCpc ? { cpcBidCeilingMicros: micros(bidding.maxCpc) } : {} }
      : bidding.strategy === "Target CPA"
        ? { targetCpa: { targetCpaMicros: micros(bidding.target ?? 0) } }
        : { maximizeConversions: {} };
  add(
    "campaignOperation",
    {
      resourceName: campaign,
      name,
      status: "PAUSED",
      advertisingChannelType: "SEARCH",
      campaignBudget: budgetName,
      networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
      geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" },
      containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
      ...(startCell ? { startDateTime: `${startCell} 00:00:00` } : {}),
      ...(endCell ? { endDateTime: `${endCell} 23:59:59` } : {}),
      ...biddingField,
    },
    "The campaign",
  );

  // ---- Campaign criteria: countries, language, negative keywords ----
  for (const place of targeting.countries) {
    add("campaignCriterionOperation", { campaign, location: { geoTargetConstant: `geoTargetConstants/${place.id}` } }, `Location ${place.name}`);
  }
  add("campaignCriterionOperation", { campaign, language: { languageConstant: `languageConstants/${languageId}` } }, "The language");
  for (const k of c.negatives) {
    const text = keywordText(k, true);
    if (!text) continue;
    add("campaignCriterionOperation", { campaign, negative: true, keyword: { text, matchType: MATCH[k.match] } }, `Negative keyword "${text}"`);
    counts.negatives += 1;
  }

  // ---- Assets, then their links to the campaign ----
  const links: { asset: string; fieldType: string; label: string }[] = [];
  for (const a of c.assets) {
    const made = assetCreate(a, tempName, notes);
    if (!made) continue;
    add("assetOperation", made.create, made.label);
    links.push({ asset: made.create.resourceName as string, fieldType: made.fieldType, label: made.label });
    counts[made.count] += 1;
  }
  for (const l of links) add("campaignAssetOperation", { campaign, asset: l.asset, fieldType: l.fieldType }, `${l.label} (link)`);

  // ---- Ad groups, then their keywords, then their ads ----
  const groups: { name: string; resource: string; g: PlanCampaign["groups"][number] }[] = [];
  c.groups.forEach((g, gi) => {
    const group = g.name.trim() || `Ad group ${gi + 1}`;
    const resource = tempName("adGroups");
    add("adGroupOperation", { resourceName: resource, campaign, name: group, status: "ENABLED", type: "SEARCH_STANDARD" }, `Ad group "${group}"`);
    groups.push({ name: group, resource, g });
    counts.groups += 1;
  });
  for (const { name: group, resource, g } of groups) {
    for (const k of g.keywords) {
      const text = keywordText(k, false);
      if (!text) continue;
      if (text.startsWith("-")) {
        notes.push(`"${text}" in ${group} starts with "-", so it's left out: move it to the negative keywords.`);
        continue;
      }
      add("adGroupCriterionOperation", { adGroup: resource, status: "ENABLED", keyword: { text, matchType: MATCH[k.match] } }, `${group}: keyword "${text}"`);
      counts.keywords += 1;
    }
    for (const k of g.negatives) {
      const text = keywordText(k, true);
      if (!text) continue;
      add("adGroupCriterionOperation", { adGroup: resource, negative: true, keyword: { text, matchType: MATCH[k.match] } }, `${group}: negative keyword "${text}"`);
      counts.negatives += 1;
    }
  }
  for (const { name: group, resource, g } of groups) {
    g.ads.forEach((ad, ai) => {
      const adName = ad.name || `Ad ${ai + 1}`;
      const headlines = (ad.fields.headlines ?? []).map((l) => l.text.trim()).filter(Boolean).slice(0, HEADLINES);
      const descriptions = (ad.fields.descriptions ?? []).map((l) => l.text.trim()).filter(Boolean).slice(0, DESCRIPTIONS);
      const url = (ad.finalUrl || c.finalUrl).trim();
      if (headlines.length < 3 || descriptions.length < 2 || !url) {
        notes.push(`${adName} in ${group} is left out: it needs 3 headlines, 2 descriptions and a final URL.`);
        return;
      }
      const pins = readPins(ad.notes);
      const pinned = (n: number, kind: "HEADLINE" | "DESCRIPTION") => {
        const position = (kind === "HEADLINE" ? pins.headlines : pins.descriptions).get(n);
        if (!position) return {};
        counts.pins += 1;
        return { pinnedField: `${kind}_${position}` };
      };
      const [path1, path2] = ad.paths.map((p) => p.trim());
      add(
        "adGroupAdOperation",
        {
          adGroup: resource,
          status: "ENABLED",
          ad: {
            finalUrls: [url],
            responsiveSearchAd: {
              headlines: headlines.map((text, i) => ({ text, ...pinned(i + 1, "HEADLINE") })),
              descriptions: descriptions.map((text, i) => ({ text, ...pinned(i + 1, "DESCRIPTION") })),
              ...(path1 ? { path1 } : {}),
              ...(path1 && path2 ? { path2 } : {}),
            },
          },
        },
        `${group}: ${adName}`,
      );
      counts.ads += 1;
    });
  }

  return { ...base, blockers, fixes, body: { mutateOperations: ops, partialFailure: false, validateOnly: opts.validateOnly } };
}

// A sitelink, callout or structured snippet as an Asset to create. Null (with
// a note when it isn't empty): one Create leaves out.
function assetCreate(
  a: PlanAsset,
  tempName: (kind: string) => string,
  notes: string[],
): { create: Record<string, unknown>; fieldType: string; label: string; count: "sitelinks" | "callouts" | "snippets" } | null {
  const text = a.text.trim();
  if (!text) return null;
  const skip = (note: string) => {
    notes.push(note);
    return null;
  };
  if (a.kind === "sitelink") {
    const label = `Sitelink "${text}"`;
    const lines = a.detail.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!a.url.trim()) return skip(`${label} has no link, so it's left out.`);
    if (lines.length === 1 || lines.length > 2) return skip(`${label} needs 2 description lines or none, so it's left out.`);
    const sitelinkAsset: Record<string, string> = { linkText: text };
    if (lines.length === 2) Object.assign(sitelinkAsset, { description1: lines[0], description2: lines[1] });
    return { create: { resourceName: tempName("assets"), finalUrls: [a.url.trim()], sitelinkAsset }, fieldType: "SITELINK", label, count: "sitelinks" };
  }
  if (a.kind === "callout") {
    return { create: { resourceName: tempName("assets"), calloutAsset: { calloutText: text } }, fieldType: "CALLOUT", label: `Callout "${text}"`, count: "callouts" };
  }
  if (a.kind === "snippet") {
    const label = `Structured snippet "${text}"`;
    const header = SNIPPET_HEADERS.find((h) => h.toLowerCase() === text.toLowerCase());
    const values = a.detail.split(/[\n,]/).map((v) => v.trim()).filter(Boolean);
    if (!header) return skip(`${label}: "${text}" isn't one of Google's snippet headers, so it's left out.`);
    if (values.length < SNIPPET_VALUES.min || values.length > SNIPPET_VALUES.max) {
      return skip(`${label} needs ${SNIPPET_VALUES.min} to ${SNIPPET_VALUES.max} values, so it's left out.`);
    }
    return {
      create: { resourceName: tempName("assets"), structuredSnippetAsset: { header, values } },
      fieldType: "STRUCTURED_SNIPPET",
      label,
      count: "snippets",
    };
  }
  return skip(`${a.kind === "promotion" ? "Promotion" : "Asset"} "${text}" is left out: add it in Google Ads.`);
}

// ---------- Google's answer ----------

// The new campaign's ID from a create's results.
export function createdCampaignId(body: unknown, customerId: string): string | null {
  const results = (body as { mutateOperationResponses?: unknown })?.mutateOperationResponses;
  if (!Array.isArray(results)) return null;
  for (const r of results) {
    const name = (r as { campaignResult?: { resourceName?: unknown } })?.campaignResult?.resourceName;
    const m = typeof name === "string" ? /^customers\/(\d+)\/campaigns\/(\d+)$/.exec(name) : null;
    if (m && m[1] === customerId) return m[2];
  }
  return null;
}

// What Google said is wrong, in plain words, each with the part of the
// campaign it's about ('Dashboards: RSA: headline 4 is longer than Google
// allows (30 characters): "..."'), at most `max`, without repeats.
export function createErrors(body: unknown, labels: string[], max = 20): string[] {
  const error = (body as { error?: { details?: unknown } })?.error;
  const details = Array.isArray(error?.details) ? error.details : [];
  const out: string[] = [];
  for (const d of details) {
    const errors = (d as { errors?: unknown })?.errors;
    if (!Array.isArray(errors)) continue;
    for (const e of errors) {
      const text = plainError(e as GoogleError, labels);
      if (!out.includes(text)) out.push(text);
      if (out.length >= max) return out;
    }
  }
  return out;
}

type GoogleError = {
  errorCode?: Record<string, unknown>;
  message?: unknown;
  trigger?: { stringValue?: unknown };
  location?: { fieldPathElements?: { fieldName?: unknown; index?: unknown }[] };
  details?: { policyFindingDetails?: { policyTopicEntries?: { topic?: unknown }[] } };
};

// Google's limits for the text it says is too long.
const LIMITS: Record<string, number> = {
  headlines: 30,
  descriptions: 90,
  path1: 15,
  path2: 15,
  link_text: 25,
  description1: 35,
  description2: 35,
  callout_text: 25,
  values: 25,
};
const FIELD_NAMES: Record<string, string> = {
  headlines: "headline",
  descriptions: "description",
  path1: "display path 1",
  path2: "display path 2",
  link_text: "link text",
  description1: "description line 1",
  description2: "description line 2",
  callout_text: "callout text",
  values: "value",
  final_urls: "final URL",
  name: "name",
  text: "text",
};

function plainError(e: GoogleError, labels: string[]): string {
  const path = Array.isArray(e.location?.fieldPathElements) ? e.location.fieldPathElements : [];
  const first = path[0];
  const index = first?.fieldName === "mutate_operations" && typeof first.index === "number" ? first.index : null;
  const where = index !== null && labels[index] ? labels[index] : "";
  // The field it's about: the last named one with a meaning ("headlines", index 3 = headline 4).
  const named = [...path].reverse().find((p) => typeof p.fieldName === "string" && p.fieldName in FIELD_NAMES && p.fieldName !== "text");
  const fieldKey = typeof named?.fieldName === "string" ? named.fieldName : "";
  const field = fieldKey ? `${FIELD_NAMES[fieldKey]}${typeof named?.index === "number" ? ` ${named.index + 1}` : ""}` : "";
  const trigger = typeof e.trigger?.stringValue === "string" && e.trigger.stringValue ? e.trigger.stringValue : "";
  const quoted = trigger ? `: "${trigger}"` : "";
  const code = Object.entries(e.errorCode ?? {}).find(([, v]) => typeof v === "string") ?? ["", ""];
  const [kind, value] = [code[0], String(code[1])];
  const google = typeof e.message === "string" ? e.message : "Google Ads didn't accept it.";
  const lead = where ? `${where}: ` : "";

  let say: string;
  if (kind === "stringLengthError" && value === "TOO_LONG") {
    const limit = LIMITS[fieldKey];
    say = `${field || "the text"} is longer than Google allows${limit ? ` (${limit} characters)` : ""}${quoted}`;
  } else if (kind === "stringLengthError" && value === "EMPTY") {
    say = `${field || "a line"} is empty`;
  } else if (kind === "policyFindingError" || kind === "policyViolationError") {
    const topics = (e.details?.policyFindingDetails?.policyTopicEntries ?? [])
      .map((t) => (typeof t.topic === "string" ? t.topic.toLowerCase().replace(/_/g, " ") : ""))
      .filter(Boolean);
    say = `Google's ad policy flagged ${field || "the text"}${topics.length ? ` (${topics.join(", ")})` : ""}${quoted}: reword it`;
  } else if (kind === "campaignError" && value === "DUPLICATE_CAMPAIGN_NAME") {
    say = "a campaign with this name is already in this Google Ads account: rename it in the plan";
  } else if (kind === "campaignBudgetError" && /DUPLICATE_NAME/.test(value)) {
    say = "a budget with this name is already in this Google Ads account: rename the campaign in the plan";
  } else if (kind === "adGroupError" && value === "DUPLICATE_ADGROUP_NAME") {
    say = "two ad groups have the same name: rename one in the plan";
  } else if (kind === "criterionError" || kind === "keywordError" || kind === "adGroupCriterionError") {
    say = `Google doesn't accept this keyword${quoted}${/INVALID_CHARS/.test(value) ? " (it has a character Google doesn't allow)" : /TOO_MANY_WORDS/.test(value) ? " (it has more than 10 words)" : /TOO_LONG/.test(value) ? " (it's over 80 characters)" : ""}`;
  } else if (kind === "urlFieldError" || kind === "finalUrlError" || /URL/.test(value)) {
    say = `the link isn't one Google accepts${quoted}: check it starts with https:// and opens`;
  } else if (kind === "assetError" && /DUPLICATE/.test(value)) {
    say = "two assets are the same: remove one in the plan";
  } else if (kind === "adError" && /PINNED/.test(value)) {
    say = `the pins in this ad don't work together (${google.replace(/\.$/, "")}): change the pin note in the plan`;
  } else if (kind === "rangeError" || kind === "biddingError" || kind === "campaignBudgetError") {
    say = `Google didn't accept the ${kind === "campaignBudgetError" ? "budget" : "bidding"}: ${google}`;
  } else {
    say = `${google.replace(/\.$/, "")}${quoted}`;
  }
  return `${lead}${say.charAt(0).toUpperCase()}${say.slice(1)}.`;
}

// ---------- Turning campaigns on and off ----------

// A campaign made from the plan, as Google Ads has it now.
export type LiveStatus = {
  googleCampaignId: string;
  // ENABLED, PAUSED or REMOVED; null when Google no longer has it.
  status: "ENABLED" | "PAUSED" | "REMOVED" | null;
  // Whether it can serve, in plain words ("Running", "Starts on its start date").
  serving: string;
  budget: number | null;
  // Its start date (YYYY-MM-DD): turned on before it, Google holds it until then.
  start: string | null;
};

const CAMPAIGN_ID = /^\d{1,20}$/;

// The status, serving state and budget of the given campaigns (one read).
export function statusQuery(googleCampaignIds: string[]): string | null {
  const ids = googleCampaignIds.filter((id) => CAMPAIGN_ID.test(id));
  if (!ids.length) return null;
  return `SELECT campaign.id, campaign.status, campaign.primary_status, campaign.start_date_time, campaign_budget.amount_micros FROM campaign WHERE campaign.id IN (${ids.join(", ")})`;
}

const SERVING: Record<string, string> = {
  ELIGIBLE: "Running",
  LEARNING: "Running (Google's bidding is learning)",
  LIMITED: "Running, but limited: see why in Google Ads",
  PENDING: "Turned on: starts on its start date",
  PAUSED: "Paused",
  ENDED: "Ended",
  REMOVED: "Deleted in Google Ads",
  MISCONFIGURED: "Not running: Google Ads says it needs a fix",
  NOT_ELIGIBLE: "Not running: see why in Google Ads",
};

// Google's answer to statusQuery, for each campaign asked about; a campaign
// Google didn't return reads as gone.
export function liveStatuses(rows: unknown[], googleCampaignIds: string[]): LiveStatus[] {
  const byId = new Map<string, LiveStatus>();
  for (const row of rows) {
    const c = (row as { campaign?: { id?: unknown; status?: unknown; primaryStatus?: unknown; startDateTime?: unknown } })?.campaign;
    const b = (row as { campaignBudget?: { amountMicros?: unknown } })?.campaignBudget;
    const id = c?.id === undefined ? "" : String(c.id);
    if (!CAMPAIGN_ID.test(id)) continue;
    const status = c?.status === "ENABLED" || c?.status === "PAUSED" || c?.status === "REMOVED" ? c.status : null;
    const primary = typeof c?.primaryStatus === "string" ? c.primaryStatus : "";
    const micros = Number(b?.amountMicros);
    byId.set(id, {
      googleCampaignId: id,
      status,
      serving: status === "REMOVED" ? SERVING.REMOVED : SERVING[primary] ?? (status === "PAUSED" ? SERVING.PAUSED : "Turned on"),
      budget: Number.isFinite(micros) && micros > 0 ? Math.round(micros / 10_000) / 100 : null,
      start: typeof c?.startDateTime === "string" && /^\d{4}-\d{2}-\d{2}/.test(c.startDateTime) ? c.startDateTime.slice(0, 10) : null,
    });
  }
  return googleCampaignIds.map((id) => byId.get(id) ?? { googleCampaignId: id, status: null, serving: "Not in this Google Ads account anymore", budget: null, start: null });
}

// Turns one campaign on (ENABLED) or pauses it; nothing else about it changes.
export function statusUpdate(customerId: string, googleCampaignId: string, on: boolean) {
  return {
    operations: [{ update: { resourceName: `customers/${customerId}/campaigns/${googleCampaignId}`, status: on ? "ENABLED" : "PAUSED" }, updateMask: "status" }],
  };
}

// ---------- Conversion tracking before Turn on ----------

// The account's conversion actions that are turned on (Google's hidden ones
// left out): what the campaigns can count and bid to.
export const CONVERSIONS_QUERY =
  "SELECT conversion_action.name, conversion_action.primary_for_goal, conversion_action.category FROM conversion_action WHERE conversion_action.status = 'ENABLED'";

export type LiveConversion = { name: string; primary: boolean; category: string | null };

export function liveConversions(rows: unknown[]): LiveConversion[] {
  const out: LiveConversion[] = [];
  for (const row of rows) {
    const a = (row as { conversionAction?: { name?: unknown; primaryForGoal?: unknown; category?: unknown } })?.conversionAction;
    if (!a || typeof a.name !== "string" || !a.name) continue;
    out.push({ name: a.name, primary: a.primaryForGoal === true, category: typeof a.category === "string" ? a.category : null });
  }
  return out;
}

const BIDS_ON_CONVERSIONS = new Set(["Maximize conversions", "Target CPA", "Target ROAS", "Maximize conversion value"]);
export const bidsOnConversions = (strategy: string | null | undefined) => Boolean(strategy && BIDS_ON_CONVERSIONS.has(strategy));

// What to say before turning campaigns on, from the account's conversion
// actions: null when a primary one is on. `conversionBidding`: one of the
// campaigns bids to conversions, which then has nothing to aim at.
export function conversionWarning(conversions: LiveConversion[], conversionBidding: boolean): string | null {
  if (conversions.some((c) => c.primary)) return null;
  const secondary = conversions.length
    ? ` It has ${conversions.length === 1 ? `"${conversions[0].name}"` : `${conversions.length} conversion actions`}, but none is primary, and Google only counts primary ones in the campaigns' Conversions.`
    : "";
  return `This Google Ads account has no primary conversion action turned on, so Google can't tell which clicks led to a sign-up or sale.${secondary}${
    conversionBidding ? " These campaigns bid to conversions, so without one Google has nothing to aim at and spends on guesses." : ""
  } Set one up in Google Ads (Goals > Conversions) before turning them on.`;
}
