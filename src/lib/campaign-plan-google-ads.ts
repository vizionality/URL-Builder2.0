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

  if (!name) blockers.push("It has no name.");
  const budget = dailyBudget(c, plan);
  if (budget === null) blockers.push("It has no budget a day (a budget for the dates needs an end date).");
  else if (budget <= 0) blockers.push("Its budget is zero.");
  const bidding = readBidding(c.bidding);
  if (!bidding) blockers.push(`Its bidding isn't one Create can set${c.bidding.trim() ? ` ("${c.bidding.trim().split("\n")[0]}")` : ""}: write Maximize clicks, Maximize conversions or Target CPA in the plan.`);
  else if (!BIDDING_FIELDS[bidding.strategy]) blockers.push(`Create can't set ${bidding.strategy} yet: create this campaign in Google Ads, or bid with Maximize clicks, Maximize conversions or Target CPA.`);
  else if (bidding.strategy === "Target CPA" && !bidding.target) blockers.push("It bids to a target CPA the plan doesn't give.");
  const targeting = readTargeting(c.locations);
  if (!targeting) {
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
  if (blockers.length || !bidding || !targeting || budget === null) return { ...base, blockers, body: null };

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

  return { ...base, blockers, body: { mutateOperations: ops, partialFailure: false, validateOnly: opts.validateOnly } };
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

// What Google said is wrong, each with the part of the campaign it's about
// ("Dashboards: Ad 1: Too long."), at most `max`.
export function createErrors(body: unknown, labels: string[], max = 20): string[] {
  const error = (body as { error?: { details?: unknown } })?.error;
  const details = Array.isArray(error?.details) ? error.details : [];
  const out: string[] = [];
  for (const d of details) {
    const errors = (d as { errors?: unknown })?.errors;
    if (!Array.isArray(errors)) continue;
    for (const e of errors) {
      const message = typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : "Google Ads didn't accept it.";
      const path = (e as { location?: { fieldPathElements?: unknown } })?.location?.fieldPathElements;
      const first = Array.isArray(path) ? (path[0] as { fieldName?: unknown; index?: unknown }) : null;
      const index = first?.fieldName === "mutate_operations" && typeof first.index === "number" ? first.index : null;
      const trigger = (e as { trigger?: { stringValue?: unknown } })?.trigger?.stringValue;
      const what = index !== null && labels[index] ? `${labels[index]}: ` : "";
      out.push(`${what}${message}${typeof trigger === "string" && trigger ? ` ("${trigger}")` : ""}`);
      if (out.length >= max) return out;
    }
  }
  return out;
}
