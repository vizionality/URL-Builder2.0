// Campaign Audit: a Google Ads account's settings checked against the team's
// audit list, from a snapshot the nightly sync reads (SELECT only, every
// linked account that isn't an Ad Grants account). Pure, unit-tested
// (test/campaign-audit.test.ts): the queries, reading Google's answers into a
// small snapshot, and the scorecards on read. Nothing is ever changed in the
// Ads account.
//
// The checks follow the team's audit script: the account (auto-tagging, call
// reporting, the tracking template, optimization score, business logo and
// name, conversion actions) and each enabled campaign (naming, networks, end
// date, ad rotation, location options, bidding, tracking, ad schedule,
// languages, locations). The ad group, ad, asset and conversion scorecards
// read the same snapshot (see the backlog).

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const bool = (v: unknown): boolean => v === true || v === "true";

// The tracking template an account is expected to have, unless the client sets
// its own on the page.
export const DEFAULT_TRACKING_TEMPLATE = "{lpurl}?utm_source=google&utm_medium=cpc&utm_campaign={_campaign}&utm_term={keyword}";

// Campaign kinds by name, for the checks that depend on them (Search partners).
export const NAMING = {
  nb: /non[-_ ]?brand|(^|[-_ ])nb([-_ ]|$)/i,
  comp: /competitor|(^|[-_ ])comp([-_ ]|$)/i,
  brand: /brand/i,
};

// A GAQL query whose filter fields are also selected: Google refuses a WHERE
// on a field the SELECT leaves out (EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE).
export function gaql(fields: string[], from: string, where: string[] = []): string {
  const all = [...fields];
  for (const w of where) {
    const f = w.trim().split(/\s+/)[0];
    if (!all.includes(f)) all.push(f);
  }
  return `SELECT ${all.join(", ")} FROM ${from}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
}

// The same for a query written as one string (the Ad Grants structure reads).
export function selectingFilters(query: string): string {
  const m = /^SELECT (.+?) FROM (\S+)(?: WHERE (.+))?$/.exec(query.trim());
  if (!m) return query;
  return gaql(m[1].split(",").map((f) => f.trim()), m[2], m[3] ? m[3].split(" AND ").map((w) => w.trim()) : []);
}

const LIVE_CAMPAIGN = "campaign.status = 'ENABLED'";
const notRemoved = (field: string) => `${field} != 'REMOVED'`;

export type AuditPart =
  | "customer"
  | "campaigns"
  | "dates"
  | "criteria"
  | "ad_groups"
  | "ad_group_criteria"
  | "ads"
  | "campaign_assets"
  | "account_assets"
  | "conversions";

// What each read is called in an error the page shows.
export const AUDIT_PART_LABEL: Record<AuditPart, string> = {
  customer: "Account settings",
  campaigns: "Campaigns",
  dates: "Campaign dates",
  criteria: "Campaign targeting",
  ad_groups: "Ad groups",
  ad_group_criteria: "Keywords and audiences",
  ads: "Ads",
  campaign_assets: "Campaign assets",
  account_assets: "Account assets",
  conversions: "Conversion actions",
};

// One read each. `dates` has a plainer form for API versions that still name
// the fields start_date and end_date.
export const AUDIT_QUERIES: Record<AuditPart, string> = {
  customer: gaql(
    [
      "customer.id",
      "customer.descriptive_name",
      "customer.auto_tagging_enabled",
      "customer.tracking_url_template",
      "customer.optimization_score",
      "customer.call_reporting_setting.call_reporting_enabled",
      "customer.final_url_suffix",
    ],
    "customer"
  ),
  campaigns: gaql(
    [
      "campaign.id",
      "campaign.name",
      "campaign.advertising_channel_type",
      "campaign.bidding_strategy_type",
      "campaign.ad_serving_optimization_status",
      "campaign.network_settings.target_google_search",
      "campaign.network_settings.target_search_network",
      "campaign.network_settings.target_content_network",
      "campaign.geo_target_type_setting.positive_geo_target_type",
      "campaign.geo_target_type_setting.negative_geo_target_type",
      "campaign.tracking_url_template",
      "campaign.optimization_score",
      "campaign.final_url_suffix",
      "campaign.url_custom_parameters",
    ],
    "campaign",
    [LIVE_CAMPAIGN]
  ),
  dates: gaql(["campaign.id", "campaign.start_date_time", "campaign.end_date_time"], "campaign", [LIVE_CAMPAIGN]),
  criteria: gaql(
    [
      "campaign.id",
      "campaign_criterion.type",
      "campaign_criterion.negative",
      "campaign_criterion.language.language_constant",
      "campaign_criterion.location.geo_target_constant",
    ],
    "campaign_criterion",
    [LIVE_CAMPAIGN, notRemoved("campaign_criterion.status"), "campaign_criterion.type IN ('LANGUAGE', 'LOCATION', 'PROXIMITY', 'AD_SCHEDULE')"]
  ),
  ad_groups: gaql(
    ["campaign.id", "ad_group.id", "ad_group.name", "ad_group.type", "ad_group.targeting_setting.target_restrictions", "ad_group.url_custom_parameters"],
    "ad_group",
    [LIVE_CAMPAIGN, notRemoved("ad_group.status")]
  ),
  ad_group_criteria: gaql(
    [
      "ad_group.id",
      "ad_group_criterion.type",
      "ad_group_criterion.negative",
      "ad_group_criterion.keyword.match_type",
      "ad_group_criterion.quality_info.quality_score",
    ],
    "ad_group_criterion",
    [LIVE_CAMPAIGN, notRemoved("ad_group_criterion.status")]
  ),
  ads: gaql(
    [
      "campaign.id",
      "ad_group.id",
      "ad_group_ad.ad.id",
      "ad_group_ad.status",
      "ad_group_ad.ad.type",
      "ad_group_ad.ad_strength",
      "ad_group_ad.policy_summary.approval_status",
      "ad_group_ad.ad.responsive_search_ad.headlines",
      "ad_group_ad.ad.responsive_search_ad.descriptions",
    ],
    "ad_group_ad",
    [LIVE_CAMPAIGN, notRemoved("ad_group_ad.status")]
  ),
  campaign_assets: gaql(["campaign.id", "campaign_asset.field_type"], "campaign_asset", [LIVE_CAMPAIGN, notRemoved("campaign_asset.status")]),
  account_assets: gaql(["customer_asset.field_type"], "customer_asset", [notRemoved("customer_asset.status")]),
  conversions: gaql(
    [
      "conversion_action.id",
      "conversion_action.name",
      "conversion_action.status",
      "conversion_action.type",
      "conversion_action.primary_for_goal",
      "conversion_action.counting_type",
      "conversion_action.click_through_lookback_window_days",
      "conversion_action.view_through_lookback_window_days",
      "conversion_action.category",
    ],
    "conversion_action",
    // Hidden actions are Google's own (Google Ads doesn't list them).
    [notRemoved("conversion_action.status"), "conversion_action.status != 'HIDDEN'"]
  ),
};
export const AUDIT_FALLBACKS: Partial<Record<AuditPart, string>> = {
  dates: gaql(["campaign.id", "campaign.start_date", "campaign.end_date"], "campaign", [LIVE_CAMPAIGN]),
};

export type AuditSnapshot = {
  account: {
    name: string | null;
    autoTagging: boolean;
    trackingTemplate: string | null;
    optimizationScore: number | null;
    callReporting: boolean;
    // Absent in snapshots read before it was added.
    finalUrlSuffix?: string | null;
  };
  campaigns: {
    id: string;
    name: string;
    channel: string | null;
    bidding: string | null;
    rotation: string | null;
    searchPartners: boolean;
    display: boolean;
    geoPositive: string | null;
    geoNegative: string | null;
    trackingTemplate: string | null;
    finalUrlSuffix?: string | null;
    endDate: string | null;
    adSchedule: boolean;
    languages: number;
    // Locations and radius targets on the campaign; when it has none, the most
    // any of its ad groups targets (Demand Gen sets them there).
    locations: number;
    adGroupLocations?: number;
    // Custom parameters set on the campaign (keys with a value), and on its ad
    // groups: how many of its ad groups set each. Absent in older snapshots.
    customParams?: string[];
    groupParams?: Record<string, number>;
    groupCount?: number;
  }[];
  adGroups: {
    campaignId: string;
    id: string;
    name: string;
    type: string | null;
    targeting: { dimension: string; bidOnly: boolean }[];
    keywords: number;
    matches: Record<string, number>;
    minQualityScore: number | null;
    audiences: number;
  }[];
  ads: {
    campaignId: string;
    adGroupId: string;
    id: string;
    type: string | null;
    status: string | null;
    strength: string | null;
    approval: string | null;
    headlines: number;
    descriptions: number;
  }[];
  // Assets by field type: each campaign's, and the account's own.
  campaignAssets: Record<string, Record<string, number>>;
  accountAssets: Record<string, number>;
  conversions: {
    name: string;
    status: string | null;
    type: string | null;
    category: string | null;
    primary: boolean;
    clickDays: number | null;
    viewDays: number | null;
  }[];
};

const idOf = (r: Json, key: string): string | null => str(obj(r[key])?.id);
const count = (m: Record<string, number>, k: string | null) => {
  if (k) m[k] = (m[k] ?? 0) + 1;
};

// Google writes a campaign without an end date as ending on 2037-12-30.
export function endDateOf(v: unknown): string | null {
  const d = str(v)?.slice(0, 10) ?? null;
  return d && d < "2037-12-30" ? d : null;
}

// Google's answers (searchStream rows, camelCase) into the snapshot.
export function auditSnapshot(parts: Record<AuditPart, Json[]>): AuditSnapshot {
  const cust = obj(parts.customer[0]?.customer) ?? {};
  const account: AuditSnapshot["account"] = {
    name: str(cust.descriptiveName),
    autoTagging: bool(cust.autoTaggingEnabled),
    trackingTemplate: str(cust.trackingUrlTemplate),
    optimizationScore: num(cust.optimizationScore),
    callReporting: bool(obj(cust.callReportingSetting)?.callReportingEnabled),
    finalUrlSuffix: str(cust.finalUrlSuffix),
  };

  const ends = new Map<string, string | null>();
  for (const r of parts.dates) {
    const c = obj(r.campaign);
    const id = idOf(r, "campaign");
    if (c && id) ends.set(id, endDateOf(c.endDateTime ?? c.endDate));
  }
  const crit = new Map<string, { schedule: boolean; languages: number; locations: number }>();
  for (const r of parts.criteria) {
    const id = idOf(r, "campaign");
    const c = obj(r.campaignCriterion);
    if (!id || !c) continue;
    const x = crit.get(id) ?? { schedule: false, languages: 0, locations: 0 };
    if (c.type === "AD_SCHEDULE") x.schedule = true;
    if (c.type === "LANGUAGE" && str(obj(c.language)?.languageConstant)) x.languages++;
    if ((c.type === "LOCATION" || c.type === "PROXIMITY") && !bool(c.negative)) x.locations++;
    crit.set(id, x);
  }
  // Locations set on ad groups: the most any ad group of each campaign targets.
  const groupCampaign = new Map<string, string>();
  for (const r of parts.ad_groups) {
    const g = idOf(r, "adGroup");
    const c = idOf(r, "campaign");
    if (g && c) groupCampaign.set(g, c);
  }
  const groupLocations = new Map<string, number>();
  for (const r of parts.ad_group_criteria) {
    const g = idOf(r, "adGroup");
    const c = obj(r.adGroupCriterion);
    if (g && c && (c.type === "LOCATION" || c.type === "PROXIMITY") && !bool(c.negative)) groupLocations.set(g, (groupLocations.get(g) ?? 0) + 1);
  }
  const campaignGroupLocations = new Map<string, number>();
  for (const [g, n] of groupLocations) {
    const c = groupCampaign.get(g);
    if (c) campaignGroupLocations.set(c, Math.max(campaignGroupLocations.get(c) ?? 0, n));
  }

  // Custom parameters on ad groups: per campaign, how many ad groups set each key.
  const groupParams = new Map<string, Record<string, number>>();
  const groupCount = new Map<string, number>();
  for (const r of parts.ad_groups) {
    const c = idOf(r, "campaign");
    if (!c) continue;
    groupCount.set(c, (groupCount.get(c) ?? 0) + 1);
    const into = groupParams.get(c) ?? {};
    for (const k of paramKeys(obj(r.adGroup)?.urlCustomParameters)) into[k] = (into[k] ?? 0) + 1;
    groupParams.set(c, into);
  }

  const campaigns: AuditSnapshot["campaigns"] = [];
  for (const r of parts.campaigns) {
    const c = obj(r.campaign);
    const id = idOf(r, "campaign");
    if (!c || !id) continue;
    const net = obj(c.networkSettings) ?? {};
    const geo = obj(c.geoTargetTypeSetting) ?? {};
    const x = crit.get(id) ?? { schedule: false, languages: 0, locations: 0 };
    campaigns.push({
      id,
      name: str(c.name) ?? id,
      channel: str(c.advertisingChannelType),
      bidding: str(c.biddingStrategyType),
      rotation: str(c.adServingOptimizationStatus),
      searchPartners: bool(net.targetSearchNetwork),
      display: bool(net.targetContentNetwork),
      geoPositive: str(geo.positiveGeoTargetType),
      geoNegative: str(geo.negativeGeoTargetType),
      trackingTemplate: str(c.trackingUrlTemplate),
      finalUrlSuffix: str(c.finalUrlSuffix),
      endDate: ends.get(id) ?? null,
      adSchedule: x.schedule,
      languages: x.languages,
      locations: x.locations,
      adGroupLocations: campaignGroupLocations.get(id) ?? 0,
      customParams: paramKeys(c.urlCustomParameters),
      groupParams: groupParams.get(id) ?? {},
      groupCount: groupCount.get(id) ?? 0,
    });
  }

  const byGroup = new Map<string, { keywords: number; matches: Record<string, number>; minQualityScore: number | null; audiences: number }>();
  for (const r of parts.ad_group_criteria) {
    const id = idOf(r, "adGroup");
    const c = obj(r.adGroupCriterion);
    if (!id || !c) continue;
    const x = byGroup.get(id) ?? { keywords: 0, matches: {}, minQualityScore: null, audiences: 0 };
    if (c.type === "KEYWORD" && !bool(c.negative)) {
      x.keywords++;
      count(x.matches, str(obj(c.keyword)?.matchType));
      const qs = num(obj(c.qualityInfo)?.qualityScore);
      if (qs !== null) x.minQualityScore = x.minQualityScore === null ? qs : Math.min(x.minQualityScore, qs);
    }
    if (c.type === "USER_LIST" || c.type === "USER_INTEREST" || c.type === "CUSTOM_AUDIENCE") x.audiences++;
    byGroup.set(id, x);
  }
  const adGroups: AuditSnapshot["adGroups"] = [];
  for (const r of parts.ad_groups) {
    const g = obj(r.adGroup);
    const id = idOf(r, "adGroup");
    const campaignId = idOf(r, "campaign");
    if (!g || !id || !campaignId) continue;
    const restrictions = obj(g.targetingSetting)?.targetRestrictions;
    adGroups.push({
      campaignId,
      id,
      name: str(g.name) ?? id,
      type: str(g.type),
      targeting: (Array.isArray(restrictions) ? restrictions : []).map((t) => ({
        dimension: str(obj(t)?.targetingDimension) ?? "?",
        bidOnly: bool(obj(t)?.bidOnly),
      })),
      ...(byGroup.get(id) ?? { keywords: 0, matches: {}, minQualityScore: null, audiences: 0 }),
    });
  }

  const ads: AuditSnapshot["ads"] = [];
  for (const r of parts.ads) {
    const aga = obj(r.adGroupAd);
    const ad = obj(aga?.ad);
    const campaignId = idOf(r, "campaign");
    const adGroupId = idOf(r, "adGroup");
    const id = str(ad?.id);
    if (!aga || !ad || !campaignId || !adGroupId || !id) continue;
    const rsa = obj(ad.responsiveSearchAd) ?? {};
    ads.push({
      campaignId,
      adGroupId,
      id,
      type: str(ad.type),
      status: str(aga.status),
      strength: str(aga.adStrength),
      approval: str(obj(aga.policySummary)?.approvalStatus),
      headlines: Array.isArray(rsa.headlines) ? rsa.headlines.length : 0,
      descriptions: Array.isArray(rsa.descriptions) ? rsa.descriptions.length : 0,
    });
  }

  const campaignAssets: AuditSnapshot["campaignAssets"] = {};
  for (const r of parts.campaign_assets) {
    const id = idOf(r, "campaign");
    if (id) count((campaignAssets[id] ??= {}), str(obj(r.campaignAsset)?.fieldType));
  }
  const accountAssets: AuditSnapshot["accountAssets"] = {};
  for (const r of parts.account_assets) count(accountAssets, str(obj(r.customerAsset)?.fieldType));

  const conversions: AuditSnapshot["conversions"] = [];
  for (const r of parts.conversions) {
    const a = obj(r.conversionAction);
    if (!a || a.status === "HIDDEN") continue;
    conversions.push({
      name: str(a.name) ?? str(a.id) ?? "",
      status: str(a.status),
      type: str(a.type),
      category: str(a.category),
      primary: bool(a.primaryForGoal),
      clickDays: num(a.clickThroughLookbackWindowDays),
      viewDays: num(a.viewThroughLookbackWindowDays),
    });
  }

  return { account, campaigns, adGroups, ads, campaignAssets, accountAssets, conversions };
}

// ---------- Scorecards ----------

export type Result = "pass" | "fail" | "review" | "na" | "info";
export type Cell = { result: Result; text: string };

const cell = (result: Result, text = ""): Cell => ({ result, text });
const passIf = (ok: boolean, text = ""): Cell => cell(ok ? "pass" : "fail", text);
// Google's codes in plain words ("ROTATE_INDEFINITELY" to "rotate indefinitely").
export const plain = (v: string | null) => (v ? v.replace(/_/g, " ").toLowerCase() : "");
// Bid strategies as Google Ads names them where the API's name differs.
const BIDDING_NAME: Record<string, string> = { TARGET_SPEND: "maximize clicks", MANUAL_CPC: "manual CPC", TARGET_CPA: "target CPA", TARGET_ROAS: "target ROAS", TARGET_CPV: "target CPV", TARGET_CPM: "target CPM" };
export const biddingName = (v: string | null) => (v ? (BIDDING_NAME[v] ?? plain(v)) : "");
const windowText = (c: { clickDays: number | null; viewDays: number | null }) =>
  `${c.clickDays ?? "?"} day click, ${c.viewDays ? `${c.viewDays} day view` : "no view window"}`;
const pct = (v: number | null) => (v === null ? "n/a" : `${Math.round(v * 100)}%`);

const sameTemplate = (a: string, b: string) => a.trim().replace(/\s+/g, "") === b.trim().replace(/\s+/g, "");

export type AccountCheck = { check: string; cell: Cell; note: string };

// Set on the account, else on some campaigns only (it then shows on those
// campaigns' ads only), else missing.
function assetCheck(s: AuditSnapshot, type: string): Cell {
  if (s.accountAssets[type]) return cell("pass", "Account");
  const on = s.campaigns.filter((c) => s.campaignAssets[c.id]?.[type]).length;
  return on ? cell("review", `${on} of ${s.campaigns.length} campaigns`) : cell("fail", "Missing");
}

const hasUtm = (v: string | null | undefined) => Boolean(v && /utm_/i.test(v));

// The keys of a list of Google Ads custom parameters that have a value.
function paramKeys(v: unknown): string[] {
  return (Array.isArray(v) ? v : [])
    .map((p) => (p && typeof p === "object" ? (p as Record<string, unknown>) : {}))
    .filter((p) => typeof p.key === "string" && typeof p.value === "string" && p.value.trim() !== "")
    .map((p) => String(p.key).replace(/^_/, ""));
}

// The custom parameters a template or suffix uses: "{_campaign}" -> "campaign".
export function usedParams(...texts: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const t of texts) for (const m of (t ?? "").matchAll(/\{_([A-Za-z0-9]{1,16})\}/g)) out.add(m[1]);
  return [...out];
}

// Whether the custom parameters the campaign's tracking uses are set: on the
// campaign, or on every ad group (some only: review). Null for older snapshots.
export function paramGaps(
  c: Pick<AuditSnapshot["campaigns"][number], "trackingTemplate" | "finalUrlSuffix" | "customParams" | "groupParams" | "groupCount">,
  account: Pick<AuditSnapshot["account"], "trackingTemplate" | "finalUrlSuffix">
): { missing: string[]; partial: { key: string; groups: number; of: number }[] } | null {
  if (!c.customParams) return null;
  const used = usedParams(c.trackingTemplate ?? account.trackingTemplate, c.finalUrlSuffix ?? account.finalUrlSuffix);
  const missing: string[] = [];
  const partial: { key: string; groups: number; of: number }[] = [];
  for (const key of used) {
    if (c.customParams.includes(key)) continue;
    const groups = c.groupParams?.[key] ?? 0;
    const of = c.groupCount ?? 0;
    if (of > 0 && groups >= of) continue;
    if (groups > 0) partial.push({ key, groups, of });
    else missing.push(key);
  }
  return { missing, partial };
}

export function accountChecks(s: AuditSnapshot, expectedTemplate: string | null): AccountCheck[] {
  const expected = expectedTemplate ?? DEFAULT_TRACKING_TEMPLATE;
  const a = s.account;
  const primaries = s.conversions.filter((c) => c.primary);
  const enabled = primaries.filter((c) => c.status === "ENABLED");
  const tmpl = a.trackingTemplate;
  const suffixes = hasUtm(a.finalUrlSuffix) || s.campaigns.some((c) => hasUtm(c.finalUrlSuffix));
  return [
    { check: "Auto-tagging on", cell: passIf(a.autoTagging, a.autoTagging ? "On" : "Off"), note: "GA4 needs it to see Google Ads clicks." },
    {
      check: "Call reporting off",
      cell: a.callReporting ? cell("review", "On") : cell("pass", "Off"),
      note: "On is fine when the client tracks calls from ads.",
    },
    {
      check: "Account tracking template",
      cell: !tmpl
        ? suffixes
          ? cell("review", "None, UTMs in final URL suffixes")
          : cell("fail", "None")
        : sameTemplate(tmpl, expected)
          ? cell("pass", tmpl)
          : cell("review", tmpl),
      note: `Expected: ${expected}`,
    },
    {
      check: "Optimization score 80% or more",
      cell: a.optimizationScore === null ? cell("na", "n/a") : passIf(a.optimizationScore >= 0.8, pct(a.optimizationScore)),
      note: "Google's own score of the account's settings.",
    },
    { check: "Enhanced conversions", cell: cell("review", "Check in Google Ads"), note: "The API doesn't say for web conversions." },
    { check: "Business logo", cell: assetCheck(s, "BUSINESS_LOGO"), note: "Best set on the account, so every campaign shows it." },
    { check: "Business name", cell: assetCheck(s, "BUSINESS_NAME"), note: "Best set on the account, so every campaign shows it." },
    {
      check: "One primary conversion action",
      cell: enabled.length === 1 ? cell("pass", "1") : cell("review", String(enabled.length)),
      note: `${enabled.length} primary and enabled, of ${s.conversions.length} in all (Google's hidden ones left out).`,
    },
    {
      check: "Primary conversions enabled",
      cell: primaries.length && enabled.length === primaries.length ? cell("pass", `${enabled.length} of ${primaries.length}`) : cell("review", `${enabled.length} of ${primaries.length}`),
      note: "",
    },
    {
      check: "Conversion windows (primary)",
      cell: cell("review", enabled.length ? `${enabled.length} to check` : "n/a"),
      note: enabled.length
        ? enabled.map((c) => `${c.name}: ${windowText(c)}`).join("; ")
        : "Check they suit how long the client's customers take to decide.",
    },
  ];
}

export type CampaignKind = "brand" | "non-brand" | "competitor" | "other";

export function campaignKind(name: string): CampaignKind {
  if (NAMING.nb.test(name)) return "non-brand";
  if (NAMING.comp.test(name)) return "competitor";
  if (NAMING.brand.test(name)) return "brand";
  return "other";
}

export const CAMPAIGN_COLUMNS = [
  "Underscores",
  "Search partners",
  "Display off",
  "No end date",
  "Ad rotation",
  "Location: presence",
  "Automated bidding",
  "Tracking set",
  "No ad schedule",
  "Languages",
  "Locations",
] as const;
export type CampaignColumn = (typeof CAMPAIGN_COLUMNS)[number];

export type CampaignRow = { id: string; name: string; channel: string | null; kind: CampaignKind; cells: Record<CampaignColumn, Cell> };

export function campaignRows(s: AuditSnapshot): CampaignRow[] {
  const accountTemplate = s.account.trackingTemplate;
  const accountSuffix = hasUtm(s.account.finalUrlSuffix);
  return s.campaigns.map((c) => {
    const kind = campaignKind(c.name);
    const search = c.channel === "SEARCH";
    const sp = c.searchPartners;
    return {
      id: c.id,
      name: c.name,
      channel: c.channel,
      kind,
      cells: {
        Underscores: passIf(c.name.includes("_")),
        "Search partners": !search
          ? cell("na")
          : kind === "brand"
            ? passIf(sp, sp ? "On" : "Off")
            : kind === "non-brand"
              ? passIf(!sp, sp ? "On" : "Off")
              : cell("info", sp ? "On" : "Off"),
        "Display off": search ? passIf(!c.display, c.display ? "On" : "Off") : cell("na"),
        "No end date": c.endDate ? cell("fail", c.endDate) : cell("pass"),
        "Ad rotation": search ? passIf(c.rotation === "OPTIMIZE", plain(c.rotation)) : cell("na"),
        "Location: presence": passIf(c.geoPositive === "PRESENCE", c.geoPositive === "PRESENCE" || canFixCampaign(c.channel) ? "" : "change in Google Ads"),
        "Automated bidding": passIf(c.bidding !== "MANUAL_CPC", biddingName(c.bidding)),
        "Tracking set": trackingCell(c, s.account, accountTemplate, accountSuffix),
        "No ad schedule": passIf(!c.adSchedule),
        Languages: cell("info", c.languages ? String(c.languages) : "All"),
        Locations: cell("info", c.locations ? String(c.locations) : c.adGroupLocations ? `${c.adGroupLocations} on ad groups` : "0"),
      },
    };
  });
}

function trackingCell(
  c: AuditSnapshot["campaigns"][number],
  account: AuditSnapshot["account"],
  accountTemplate: string | null,
  accountSuffix: boolean
): Cell {
  const base: Cell = c.trackingTemplate
          ? cell("pass", "Template, campaign")
          : hasUtm(c.finalUrlSuffix)
            ? cell("pass", "UTM suffix, campaign")
            : accountTemplate
              ? cell("pass", "Template, account")
              : accountSuffix
                ? cell("pass", "UTM suffix, account")
                : cell("fail", canFixCampaign(c.channel) ? "None" : "None, change in Google Ads");
  if (base.result !== "pass") return base;
  const gaps = paramGaps(c, account);
  if (gaps?.missing.length) {
    return cell("fail", `${base.text}: ${gaps.missing.map((k) => `{_${k}}`).join(", ")} not set on the campaign`);
  }
  if (gaps?.partial.length) {
    const p = gaps.partial[0];
    return cell("review", `${base.text}: {_${p.key}} set on ${p.groups} of ${p.of} ad groups`);
  }
  return base;
}

// Pass, fail and review counts over the account checks and every campaign cell.
export function auditTotals(account: AccountCheck[], campaigns: CampaignRow[]): Record<"pass" | "fail" | "review", number> {
  const t = { pass: 0, fail: 0, review: 0 };
  const add = (c: Cell) => {
    if (c.result === "pass" || c.result === "fail" || c.result === "review") t[c.result]++;
  };
  account.forEach((a) => add(a.cell));
  campaigns.forEach((r) => Object.values(r.cells).forEach(add));
  return t;
}

export const RESULT_LABEL: Record<Result, string> = { pass: "Pass", fail: "Fail", review: "Review", na: "N/A", info: "" };

// CSV rows of the two scorecards (column name to value, for downloadCsv).
export function accountCsv(rows: AccountCheck[]): Record<string, string>[] {
  return rows.map((r) => ({ Check: r.check, Result: RESULT_LABEL[r.cell.result], Value: r.cell.text, Notes: r.note }));
}
export function campaignCsv(rows: CampaignRow[]): Record<string, string>[] {
  return rows.map((r) => {
    const row: Record<string, string> = { "Campaign ID": r.id, Campaign: r.name, Channel: r.channel ?? "", Kind: r.kind };
    for (const c of CAMPAIGN_COLUMNS) row[c] = [RESULT_LABEL[r.cells[c].result], r.cells[c].text].filter(Boolean).join(" ");
    return row;
  });
}

// ---------- Fix (the audit's only write) ----------
// After an admin clicks Fix and confirms, the app changes one setting on each
// campaign listed (one campaigns:mutate operation each): the location option
// to Presence, or a missing tracking template to the client's expected one.
// Each change is recorded with the value it replaced. Nothing else is ever
// changed.

export type FixKind = "presence" | "tracking";
export const FIX_KINDS: FixKind[] = ["presence", "tracking"];
export const MAX_FIX_CAMPAIGNS = 20;

export const FIX_LABEL: Record<FixKind, string> = {
  presence: "Location option",
  tracking: "Tracking template",
};

export const isFixKind = (v: unknown): v is FixKind => v === "presence" || v === "tracking";

// Google doesn't let apps change Video campaigns (MUTATE_NOT_ALLOWED): no Fix
// for them; their failing cells say to change it in Google Ads.
export const canFixCampaign = (channel: string | null) => channel !== "VIDEO";

// What Fix would set on a campaign, with what it replaces; null when the
// check passes (nothing to fix).
export function fixFor(
  c: AuditSnapshot["campaigns"][number],
  kind: FixKind,
  accountSnapshot: AuditSnapshot["account"],
  expectedTemplate: string | null
): { from: string; to: string } | null {
  if (!canFixCampaign(c.channel)) return null;
  if (kind === "presence") return c.geoPositive && c.geoPositive !== "PRESENCE" ? { from: c.geoPositive, to: "PRESENCE" } : null;
  const tracked = c.trackingTemplate || hasUtm(c.finalUrlSuffix) || accountSnapshot.trackingTemplate || hasUtm(accountSnapshot.finalUrlSuffix);
  return tracked ? null : { from: "", to: expectedTemplate ?? DEFAULT_TRACKING_TEMPLATE };
}

// The value as a person reads it in the confirm and the list of changes.
export function fixValueText(kind: FixKind, v: string): string {
  if (kind === "presence") return v === "PRESENCE" ? "Presence" : v === "PRESENCE_OR_INTEREST" ? "Presence or interest" : plain(v);
  return v || "none";
}

// The campaigns:mutate body that sets `value` on one campaign.
export function campaignUpdate(customerId: string, campaignId: string, kind: FixKind, value: string) {
  const resourceName = `customers/${customerId}/campaigns/${campaignId}`;
  return {
    operations: [
      kind === "presence"
        ? { update: { resourceName, geoTargetTypeSetting: { positiveGeoTargetType: value } }, updateMask: "geo_target_type_setting.positive_geo_target_type" }
        : { update: { resourceName, trackingUrlTemplate: value }, updateMask: "tracking_url_template" },
    ],
  };
}

// The snapshot as it stands after a change went through, so the page shows it
// before the next read.
export function withFix(s: AuditSnapshot, campaignId: string, kind: FixKind, value: string): AuditSnapshot {
  return {
    ...s,
    campaigns: s.campaigns.map((c) =>
      c.id !== campaignId ? c : kind === "presence" ? { ...c, geoPositive: value } : { ...c, trackingTemplate: value || null }
    ),
  };
}
