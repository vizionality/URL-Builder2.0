// Google Ads API (read-only reporting): pure helpers with no I/O, shared by the
// server and the setup page. Unit-tested.

// REST version. v26 was released 2026-10-14 and is supported until about
// November 2027; Google aims for at most two upgrades a year.
export const ADS_API_VERSION = "v26";

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

// ---------- Customer IDs ----------

// "388-193-2458", "3881932458" or "customers/3881932458" -> "3881932458"; null otherwise.
export function normalizeCustomerId(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const digits = String(v).trim().replace(/^customers\//, "").replace(/[\s-]/g, "");
  return /^\d{10}$/.test(digits) ? digits : null;
}

// "3881932458" -> "388-193-2458", as Google Ads shows it.
export function formatCustomerId(id: string): string {
  return /^\d{10}$/.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;
}

// ---------- Dates ----------

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Today in an account's time zone ("America/New_York"), as YYYY-MM-DD. Google
// Ads reports each day in the account's own time zone. Unknown zones use UTC.
export function todayIn(timeZone: string | null | undefined, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

// ---------- Sync windows ----------

export const BACKFILL_DAYS = 90;
export const NIGHTLY_DAYS = 3;
export const DEEP_DAYS = 30;
export const DEEP_EVERY_DAYS = 7;

export type SyncMode = "backfill" | "deep" | "nightly";
export type SyncWindow = { mode: SyncMode; start: string; end: string };

// Which days to (re)pull for an account: 90 days the first time, 30 days once
// a week (Google Ads keeps crediting conversions to the click date for weeks),
// otherwise the last 3 days. Ends today in the account's time zone; that
// partial day is replaced by the next run.
export function syncWindow(
  a: { timeZone: string | null; backfilledAt: string | null; deepSyncedAt: string | null },
  now = new Date()
): SyncWindow {
  const end = todayIn(a.timeZone, now);
  if (!a.backfilledAt) return { mode: "backfill", start: addDaysIso(end, -BACKFILL_DAYS), end };
  const deepAge = a.deepSyncedAt ? now.getTime() - Date.parse(a.deepSyncedAt) : NaN;
  if (!(deepAge < DEEP_EVERY_DAYS * 86_400_000)) return { mode: "deep", start: addDaysIso(end, -DEEP_DAYS), end };
  return { mode: "nightly", start: addDaysIso(end, -NIGHTLY_DAYS), end };
}

// The order a sync run works through accounts: ones never filled first, then
// the longest since their last sync (so a run cut short resumes fairly).
export function syncOrder<T extends { backfilled_at: string | null; last_synced_at: string | null }>(accounts: T[]): T[] {
  const time = (s: string | null) => (s ? Date.parse(s) || 0 : 0);
  return [...accounts].sort(
    (a, b) => Number(Boolean(a.backfilled_at)) - Number(Boolean(b.backfilled_at)) || time(a.last_synced_at) - time(b.last_synced_at)
  );
}

// ---------- Queries (GAQL) ----------

// One row per campaign per day. Every campaign status is included so removed
// campaigns still count toward the days they spent.
export function campaignDailyQuery(start: string, end: string): string {
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new Error("Invalid date range.");
  return [
    "SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type,",
    "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value",
    "FROM campaign",
    `WHERE segments.date BETWEEN '${start}' AND '${end}'`,
  ].join(" ");
}

// Search terms with clicks (others cost nothing), per day, campaign, ad group
// and match type. search_term_view covers Search and Shopping but not
// Performance Max. Without the match type when Google rejects that segment.
export function searchTermQuery(start: string, end: string, withMatchType = true): string {
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new Error("Invalid date range.");
  return [
    "SELECT segments.date, campaign.id, campaign.name, campaign.advertising_channel_type, ad_group.id,",
    "search_term_view.search_term, search_term_view.status,",
    ...(withMatchType ? ["segments.search_term_match_type,"] : []),
    "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value",
    "FROM search_term_view",
    `WHERE segments.date BETWEEN '${start}' AND '${end}' AND metrics.clicks > 0`,
  ].join(" ");
}

// Performance Max search terms, per campaign (it has no ad groups or keywords;
// keyword segments would drop its rows). The fallback leaves out the campaign
// type, and campaignLevelOnly then drops campaigns search_term_view already has.
export function campaignSearchTermQuery(start: string, end: string, onlyPerformanceMax = true): string {
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new Error("Invalid date range.");
  return [
    `SELECT segments.date, campaign.id, campaign.name,${onlyPerformanceMax ? " campaign.advertising_channel_type," : ""}`,
    "campaign_search_term_view.search_term,",
    "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value",
    "FROM campaign_search_term_view",
    `WHERE segments.date BETWEEN '${start}' AND '${end}' AND metrics.clicks > 0`,
    ...(onlyPerformanceMax ? ["AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'"] : []),
  ].join(" ");
}

// An account itself (level 0) and, for a manager, its direct children (level 1).
export const HIERARCHY_QUERY = [
  "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.level,",
  "customer_client.status, customer_client.currency_code, customer_client.time_zone, customer_client.test_account",
  "FROM customer_client WHERE customer_client.level <= 1",
].join(" ");

// ---------- Responses ----------

// searchStream answers with a JSON array of batches, each holding `results`.
export function streamResults(body: unknown): Json[] {
  const batches = Array.isArray(body) ? body : obj(body) ? [body] : [];
  return batches.flatMap((b) => {
    const results = obj(b)?.results;
    return Array.isArray(results) ? results.filter((r): r is Json => obj(r) !== null) : [];
  });
}

export function streamRequestId(body: unknown): string | null {
  const first = Array.isArray(body) ? body[0] : body;
  return str(obj(first)?.requestId);
}

// A stream can fail part way: the error then arrives as an array element.
export function streamHasError(body: unknown): boolean {
  return Array.isArray(body) && body.some((b) => obj(b)?.error);
}

export type DailyRow = {
  date: string;
  campaign_id: string;
  campaign_name: string;
  campaign_status: string | null;
  channel_type: string | null;
  cost_micros: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversions_value: number;
};

// REST JSON uses camelCase field names and sends int64 values as strings.
export function toDailyRows(results: Json[]): DailyRow[] {
  const byKey = new Map<string, DailyRow>();
  for (const r of results) {
    const date = str(obj(r.segments)?.date);
    const campaign = obj(r.campaign);
    const id = str(campaign?.id) ?? (typeof campaign?.id === "number" ? String(campaign.id) : null);
    if (!isIsoDate(date) || !id) continue;
    const m = obj(r.metrics) ?? {};
    const row: DailyRow = {
      date,
      campaign_id: id,
      campaign_name: str(campaign?.name) ?? id,
      campaign_status: str(campaign?.status),
      channel_type: str(campaign?.advertisingChannelType),
      cost_micros: num(m.costMicros),
      impressions: num(m.impressions),
      clicks: num(m.clicks),
      conversions: num(m.conversions),
      conversions_value: num(m.conversionsValue),
    };
    const key = `${date}|${id}`;
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, row);
    else
      for (const k of ["cost_micros", "impressions", "clicks", "conversions", "conversions_value"] as const) prev[k] += row[k];
  }
  return [...byKey.values()];
}

// ---------- Search terms ----------

export type SearchTermRow = {
  date: string;
  campaign_id: string;
  // "" for Performance Max (campaign-level terms).
  ad_group_id: string;
  search_term: string;
  // Google's segments.search_term_match_type ("BROAD", ...); "" when unknown.
  match_type: string;
  campaign_name: string;
  channel_type: string | null;
  // search_term_view.status: ADDED, EXCLUDED, ADDED_EXCLUDED, NONE.
  term_status: string | null;
  cost_micros: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversions_value: number;
};

// Longer terms are skipped: they can't become keywords and bloat the index.
export const MAX_TERM_CHARS = 400;

// "  Free  CRM " -> "free crm": the form terms are stored, compared and added in.
export function cleanKeyword(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

const idOf = (v: unknown): string | null => str(v) ?? (typeof v === "number" ? String(v) : null);

// searchStream rows from search_term_view or campaign_search_term_view.
// Duplicate keys (the same term twice in a response) are summed.
export function toSearchTermRows(results: Json[]): SearchTermRow[] {
  const byKey = new Map<string, SearchTermRow>();
  for (const r of results) {
    const date = str(obj(r.segments)?.date);
    const campaign = obj(r.campaign);
    const campaignId = idOf(campaign?.id);
    const view = obj(r.searchTermView) ?? obj(r.campaignSearchTermView);
    const term = cleanKeyword(str(view?.searchTerm) ?? "");
    if (!isIsoDate(date) || !campaignId || !term || term.length > MAX_TERM_CHARS) continue;
    const m = obj(r.metrics) ?? {};
    const row: SearchTermRow = {
      date,
      campaign_id: campaignId,
      ad_group_id: idOf(obj(r.adGroup)?.id) ?? "",
      search_term: term,
      match_type: str(obj(r.segments)?.searchTermMatchType) ?? "",
      campaign_name: str(campaign?.name) ?? campaignId,
      channel_type: str(campaign?.advertisingChannelType),
      term_status: str(obj(r.searchTermView)?.status),
      cost_micros: num(m.costMicros),
      impressions: num(m.impressions),
      clicks: num(m.clicks),
      conversions: num(m.conversions),
      conversions_value: num(m.conversionsValue),
    };
    const key = [date, campaignId, row.ad_group_id, term, row.match_type].join("|");
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, row);
    else
      for (const k of ["cost_micros", "impressions", "clicks", "conversions", "conversions_value"] as const) prev[k] += row[k];
  }
  return [...byKey.values()];
}

// The campaign_search_term_view rows search_term_view doesn't already cover
// (Performance Max), so no term counts twice.
export function campaignLevelOnly(search: SearchTermRow[], campaignLevel: SearchTermRow[]): SearchTermRow[] {
  const covered = new Set(search.map((r) => r.campaign_id));
  return campaignLevel.filter((r) => !covered.has(r.campaign_id) && (r.channel_type === null || r.channel_type === "PERFORMANCE_MAX"));
}

// ---------- Images (Media Library) ----------

// Image field types in Performance Max asset groups and Demand Gen / App ads.
export const AD_IMAGE_FIELD_TYPES = [
  "MARKETING_IMAGE",
  "SQUARE_MARKETING_IMAGE",
  "PORTRAIT_MARKETING_IMAGE",
  "TALL_PORTRAIT_MARKETING_IMAGE",
  "LOGO",
  "LANDSCAPE_LOGO",
] as const;
// Image assets linked to the account, a campaign or an ad group: image assets
// on Search, and Performance Max brand logos.
export const LINKED_IMAGE_FIELD_TYPES = ["AD_IMAGE", "BUSINESS_LOGO"] as const;
export const LOGO_FIELD_TYPES: ReadonlySet<string> = new Set(["LOGO", "LANDSCAPE_LOGO", "BUSINESS_LOGO"]);

// The most images read from an account's asset library in one sync.
export const MAX_CATALOG_IMAGES = 5000;

// Where an image's results come from: Performance Max asset groups, Demand Gen
// and App ads, or image assets linked to the account, a campaign or an ad group.
export type ImageSource = "pmax" | "ads" | "account" | "campaign" | "ad_group";

const IMAGE_VIEWS: Record<ImageSource, { from: string; key: string; types: readonly string[]; campaign: boolean }> = {
  pmax: { from: "asset_group_asset", key: "assetGroupAsset", types: AD_IMAGE_FIELD_TYPES, campaign: true },
  ads: { from: "ad_group_ad_asset_view", key: "adGroupAdAssetView", types: AD_IMAGE_FIELD_TYPES, campaign: true },
  account: { from: "customer_asset", key: "customerAsset", types: LINKED_IMAGE_FIELD_TYPES, campaign: false },
  campaign: { from: "campaign_asset", key: "campaignAsset", types: LINKED_IMAGE_FIELD_TYPES, campaign: true },
  ad_group: { from: "ad_group_asset", key: "adGroupAsset", types: LINKED_IMAGE_FIELD_TYPES, campaign: true },
};

const inList = (values: readonly string[]) => `(${values.map((v) => `'${v}'`).join(", ")})`;

// Every image in the account's asset library. The plainer fallback (when
// Google rejects the query) leaves out the policy review and the source.
export function imageCatalogQuery(plain = false): string {
  const fields = [
    "asset.id",
    "asset.name",
    "asset.image_asset.full_size.url",
    "asset.image_asset.full_size.width_pixels",
    "asset.image_asset.full_size.height_pixels",
    "asset.image_asset.file_size",
    "asset.image_asset.mime_type",
    ...(plain ? [] : ["asset.source", "asset.policy_summary.approval_status", "asset.policy_summary.review_status"]),
  ];
  return `SELECT ${fields.join(", ")} FROM asset WHERE asset.type = 'IMAGE' LIMIT ${MAX_CATALOG_IMAGES}`;
}

// Results per day, image and campaign from one source. The plainer fallback
// leaves out the campaign name and type and the impressions filter.
export function imageDailyQuery(source: ImageSource, start: string, end: string, plain = false): string {
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new Error("Invalid date range.");
  const v = IMAGE_VIEWS[source];
  const fields = [
    "segments.date",
    ...(v.campaign ? ["campaign.id", ...(plain ? [] : ["campaign.name", "campaign.advertising_channel_type"])] : []),
    `${v.from}.asset`,
    `${v.from}.field_type`,
    "metrics.impressions",
    "metrics.clicks",
    "metrics.cost_micros",
    "metrics.conversions",
    "metrics.conversions_value",
  ];
  return [
    `SELECT ${fields.join(", ")} FROM ${v.from}`,
    `WHERE segments.date BETWEEN '${start}' AND '${end}' AND ${v.from}.field_type IN ${inList(v.types)}`,
    ...(plain ? [] : ["AND metrics.impressions > 0"]),
  ].join(" ");
}

// The images in each Performance Max asset group that isn't removed.
export function pmaxLinksQuery(plain = false): string {
  const fields = [
    "campaign.id",
    "campaign.name",
    "asset_group.id",
    "asset_group.name",
    "asset_group_asset.asset",
    "asset_group_asset.field_type",
    "asset_group_asset.status",
    ...(plain ? [] : ["campaign.status", "asset_group.status"]),
  ];
  return [
    `SELECT ${fields.join(", ")} FROM asset_group_asset`,
    `WHERE asset_group_asset.field_type IN ${inList(AD_IMAGE_FIELD_TYPES)} AND asset_group_asset.status != 'REMOVED'`,
    ...(plain ? [] : ["AND campaign.status != 'REMOVED' AND asset_group.status != 'REMOVED'"]),
  ].join(" ");
}

// Responsive Display ad image fields: [GAQL field, REST key, the field type it's shown as].
const DISPLAY_IMAGE_FIELDS: [string, string, string][] = [
  ["marketing_images", "marketingImages", "MARKETING_IMAGE"],
  ["square_marketing_images", "squareMarketingImages", "SQUARE_MARKETING_IMAGE"],
  ["logo_images", "logoImages", "LANDSCAPE_LOGO"],
  ["square_logo_images", "squareLogoImages", "LOGO"],
];

// The images in each Responsive Display ad that isn't removed. Google gives no
// per-image results for these ads, so this only says where an image is used.
export function displayLinksQuery(plain = false): string {
  const fields = [
    "campaign.id",
    "campaign.name",
    "ad_group.id",
    "ad_group.name",
    "ad_group_ad.ad.id",
    "ad_group_ad.status",
    ...DISPLAY_IMAGE_FIELDS.map(([f]) => `ad_group_ad.ad.responsive_display_ad.${f}`),
    ...(plain ? [] : ["campaign.status", "ad_group.status"]),
  ];
  return [
    `SELECT ${fields.join(", ")} FROM ad_group_ad`,
    "WHERE ad_group_ad.ad.type = 'RESPONSIVE_DISPLAY_AD' AND ad_group_ad.status != 'REMOVED'",
    ...(plain ? [] : ["AND campaign.status != 'REMOVED' AND ad_group.status != 'REMOVED'"]),
  ].join(" ");
}

// The parts of an account's image sync.
export type ImagePart = "catalog" | "pmax_links" | "display_links" | ImageSource;

// Campaign types that decide which image parts an account needs.
export const IMAGE_PART_CHANNELS = ["PERFORMANCE_MAX", "DEMAND_GEN", "DISCOVERY", "MULTI_CHANNEL", "SEARCH", "DISPLAY"] as const;

// Which parts of the image sync an account needs, from the campaign types that
// had impressions lately: the asset library always, then only what its
// campaigns use, so an account doesn't spend requests on views it has no data in.
export function imagePartsFor(channels: ReadonlySet<string>): ImagePart[] {
  const has = (...types: string[]) => types.some((t) => channels.has(t));
  const parts: ImagePart[] = ["catalog"];
  if (has("PERFORMANCE_MAX")) parts.push("pmax", "pmax_links");
  if (has("DEMAND_GEN", "DISCOVERY", "MULTI_CHANNEL")) parts.push("ads");
  if (has("SEARCH", "PERFORMANCE_MAX")) parts.push("account", "campaign");
  if (has("SEARCH")) parts.push("ad_group");
  if (has("DISPLAY")) parts.push("display_links");
  return parts;
}

// "customers/123/assets/456" -> "456".
export function assetIdOf(v: unknown): string | null {
  const m = typeof v === "string" ? /^customers\/\d+\/assets\/(\d+)$/.exec(v) : null;
  return m ? m[1] : null;
}

const IMAGE_MIME: Record<string, string> = { IMAGE_JPEG: "image/jpeg", IMAGE_PNG: "image/png", IMAGE_GIF: "image/gif" };
const positiveInt = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

export type ImageCatalogRow = {
  asset_id: string;
  name: string | null;
  // Google's copy of the image (https only).
  url: string | null;
  width: number | null;
  height: number | null;
  file_size: number | null;
  mime_type: string | null;
  source: string | null;
  approval_status: string | null;
  review_status: string | null;
};

export function toImageCatalog(results: Json[]): ImageCatalogRow[] {
  const byId = new Map<string, ImageCatalogRow>();
  for (const r of results) {
    const a = obj(r.asset);
    const id = idOf(a?.id);
    if (!id || !/^\d+$/.test(id)) continue;
    const image = obj(a?.imageAsset);
    const full = obj(image?.fullSize);
    const url = str(full?.url);
    const policy = obj(a?.policySummary);
    byId.set(id, {
      asset_id: id,
      name: str(a?.name)?.slice(0, 300) ?? null,
      url: url && /^https:\/\/[^\s]+$/.test(url) && url.length <= 2000 ? url : null,
      width: positiveInt(full?.widthPixels),
      height: positiveInt(full?.heightPixels),
      file_size: positiveInt(image?.fileSize),
      mime_type: IMAGE_MIME[str(image?.mimeType) ?? ""] ?? null,
      source: str(a?.source),
      approval_status: str(policy?.approvalStatus),
      review_status: str(policy?.reviewStatus),
    });
  }
  return [...byId.values()];
}

export type ImageDailyRow = {
  date: string;
  asset_id: string;
  source: ImageSource;
  // "" for image assets linked to the account.
  campaign_id: string;
  field_type: string;
  campaign_name: string | null;
  channel_type: string | null;
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
  conversions_value: number;
};

const IMAGE_METRICS = ["impressions", "clicks", "cost_micros", "conversions", "conversions_value"] as const;

// One row per day, image, campaign and field type. Google answers one row per
// asset group, ad or ad group, which are summed here; rows without any result
// are dropped.
export function toImageDailyRows(results: Json[], source: ImageSource): ImageDailyRow[] {
  const key = IMAGE_VIEWS[source].key;
  const byKey = new Map<string, ImageDailyRow>();
  for (const r of results) {
    const date = str(obj(r.segments)?.date);
    const view = obj(r[key]);
    const assetId = assetIdOf(view?.asset);
    if (!isIsoDate(date) || !assetId) continue;
    const campaign = obj(r.campaign);
    const m = obj(r.metrics) ?? {};
    const row: ImageDailyRow = {
      date,
      asset_id: assetId,
      source,
      campaign_id: idOf(campaign?.id) ?? "",
      field_type: str(view?.fieldType) ?? "",
      campaign_name: str(campaign?.name),
      channel_type: str(campaign?.advertisingChannelType),
      impressions: num(m.impressions),
      clicks: num(m.clicks),
      cost_micros: num(m.costMicros),
      conversions: num(m.conversions),
      conversions_value: num(m.conversionsValue),
    };
    if (!row.impressions && !row.clicks && !row.cost_micros && !row.conversions) continue;
    const k = [date, assetId, row.campaign_id, row.field_type].join("|");
    const prev = byKey.get(k);
    if (!prev) byKey.set(k, row);
    else for (const f of IMAGE_METRICS) prev[f] += row[f];
  }
  return [...byKey.values()];
}

export type ImageLinkRow = {
  asset_id: string;
  source: "pmax" | "display";
  campaign_id: string;
  // The asset group (pmax) or ad group (display).
  group_id: string;
  // The ad (display); "" for pmax.
  ad_id: string;
  field_type: string;
  campaign_name: string | null;
  group_name: string | null;
  // The first of campaign, group, ad or link status that isn't ENABLED.
  status: string | null;
};

function linkStatus(...statuses: (string | null)[]): string | null {
  return statuses.find((s) => s && s !== "ENABLED") ?? (statuses.some(Boolean) ? "ENABLED" : null);
}

export function toPmaxLinks(results: Json[]): ImageLinkRow[] {
  const byKey = new Map<string, ImageLinkRow>();
  for (const r of results) {
    const link = obj(r.assetGroupAsset);
    const campaign = obj(r.campaign);
    const group = obj(r.assetGroup);
    const assetId = assetIdOf(link?.asset);
    const campaignId = idOf(campaign?.id);
    const groupId = idOf(group?.id);
    if (!assetId || !campaignId || !groupId) continue;
    const row: ImageLinkRow = {
      asset_id: assetId,
      source: "pmax",
      campaign_id: campaignId,
      group_id: groupId,
      ad_id: "",
      field_type: str(link?.fieldType) ?? "",
      campaign_name: str(campaign?.name),
      group_name: str(group?.name),
      status: linkStatus(str(campaign?.status), str(group?.status), str(link?.status)),
    };
    byKey.set([assetId, campaignId, groupId, row.field_type].join("|"), row);
  }
  return [...byKey.values()];
}

export function toDisplayLinks(results: Json[]): ImageLinkRow[] {
  const byKey = new Map<string, ImageLinkRow>();
  for (const r of results) {
    const adGroupAd = obj(r.adGroupAd);
    const ad = obj(adGroupAd?.ad);
    const display = obj(ad?.responsiveDisplayAd);
    const campaign = obj(r.campaign);
    const group = obj(r.adGroup);
    const campaignId = idOf(campaign?.id);
    const groupId = idOf(group?.id);
    const adId = idOf(ad?.id);
    if (!display || !campaignId || !groupId || !adId) continue;
    const status = linkStatus(str(campaign?.status), str(group?.status), str(adGroupAd?.status));
    for (const [, restKey, fieldType] of DISPLAY_IMAGE_FIELDS) {
      const list = display[restKey];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const assetId = assetIdOf(obj(item)?.asset);
        if (!assetId) continue;
        byKey.set([assetId, campaignId, groupId, adId, fieldType].join("|"), {
          asset_id: assetId,
          source: "display",
          campaign_id: campaignId,
          group_id: groupId,
          ad_id: adId,
          field_type: fieldType,
          campaign_name: str(campaign?.name),
          group_name: str(group?.name),
          status,
        });
      }
    }
  }
  return [...byKey.values()];
}

// ---------- Negative keywords (Pause on the Campaigns page) ----------

// KeywordInfo.text: "at most 80 characters and 10 words".
export const KEYWORD_MAX_CHARS = 80;
export const KEYWORD_MAX_WORDS = 10;
// Symbols Google Ads rejects in keyword text, plus the match-type marks.
const KEYWORD_BAD_CHARS = /[!@%,*()={};~`<>?\\|^"[\]]/;

// Campaign types a negative keyword is added to from the page. Performance
// Max takes its negatives in Google Ads itself.
export const PAUSABLE_CHANNELS: ReadonlySet<string> = new Set(["SEARCH", "SHOPPING"]);

// Why a text can't be added as a negative keyword, or null when it can.
export function keywordProblem(text: string): string | null {
  const t = cleanKeyword(text);
  if (!t) return "There's no text to add.";
  if (t.length > KEYWORD_MAX_CHARS) return `Google Ads keywords can be at most ${KEYWORD_MAX_CHARS} characters.`;
  if (t.split(" ").length > KEYWORD_MAX_WORDS) return `Google Ads keywords can be at most ${KEYWORD_MAX_WORDS} words.`;
  if (KEYWORD_BAD_CHARS.test(t)) return "It has a symbol Google Ads doesn't allow in keywords.";
  return null;
}

export type NegativeMatch = "EXACT" | "PHRASE";

// campaignCriteria:mutate body adding one negative keyword to a campaign.
export function negativeKeywordCreate(customerId: string, campaignId: string, text: string, matchType: NegativeMatch) {
  return {
    operations: [
      {
        create: {
          campaign: `customers/${customerId}/campaigns/${campaignId}`,
          negative: true,
          keyword: { text: cleanKeyword(text), matchType },
        },
      },
    ],
  };
}

// campaignCriteria:mutate body removing one criterion by its resource name.
export function criterionRemove(resourceName: string) {
  return { operations: [{ remove: resourceName }] };
}

// "customers/{customer_id}/campaignCriteria/{campaign_id}~{criterion_id}" for
// this account and campaign (only those are ever removed).
export function isCriterionOf(resourceName: unknown, customerId: string, campaignId: string): resourceName is string {
  const m = typeof resourceName === "string" ? /^customers\/(\d{10})\/campaignCriteria\/(\d+)~(\d+)$/.exec(resourceName) : null;
  return Boolean(m && m[1] === customerId && m[2] === campaignId);
}

// results[].resourceName of a mutate response.
export function mutateResourceNames(body: unknown): string[] {
  const results = obj(body)?.results;
  return Array.isArray(results) ? results.map((r) => str(obj(r)?.resourceName)).filter((n): n is string => n !== null) : [];
}

export type ChangeProblem =
  | "read_only"
  | "exists"
  | "not_found"
  | "invalid_keyword"
  | "no_access"
  | "needs_reconnect"
  | "missing_scope"
  | "project"
  | "quota"
  | "other";

// What a failed change means. AuthorizationError.ACTION_NOT_PERMITTED: "The
// user does not have permission to perform this action"; the duplicate and
// missing cases are read from the code's wording.
export function changeProblem(e: { kind: string; code: string | null }): ChangeProblem {
  const code = e.code ?? "";
  if (code === "ACTION_NOT_PERMITTED") return "read_only";
  if (/ALREADY_EXISTS|DUPLICATE/.test(code)) return "exists";
  if (/NOT_FOUND$/.test(code) && code !== "CUSTOMER_NOT_FOUND") return "not_found";
  if (/^KEYWORD_|INVALID_KEYWORD_TEXT/.test(code)) return "invalid_keyword";
  if (e.kind === "auth") return "needs_reconnect";
  if (e.kind === "scope") return "missing_scope";
  if (e.kind === "no_access" || e.kind === "not_enabled") return "no_access";
  if (e.kind === "not_approved" || e.kind === "api_disabled") return "project";
  if (e.kind === "quota" || e.kind === "rate_limited") return "quota";
  return "other";
}

export function changeProblemMessage(p: ChangeProblem, email?: string | null): string {
  const who = email || "The Google login for this account";
  switch (p) {
    case "read_only":
      return `Google Ads didn't allow the change. ${who} may only have read-only access to this account; it needs Standard or Admin access. If it already has that, the app's Google Cloud project may not be approved to make changes.`;
    case "exists":
      return "That negative keyword is already in the campaign.";
    case "not_found":
      return "That negative keyword is no longer in the campaign.";
    case "invalid_keyword":
      return "Google Ads doesn't accept this text as a keyword.";
    case "no_access":
      return `${who} can't open this Ads account anymore.`;
    case "needs_reconnect":
      return "Google access for this account expired or was revoked. An admin needs to reconnect it on Integrations > Google Ads.";
    case "missing_scope":
      return "This Google login hasn't allowed Google Ads access. An admin can add it on Integrations > Google Ads.";
    case "project":
      return "The app's Google Cloud project isn't allowed to make changes in Google Ads. An admin can check its Google Ads API access in Cloud Console.";
    case "quota":
      return "The app reached its daily Google Ads request limit. Try again later.";
    default:
      return "Google Ads couldn't make the change. Try again shortly.";
  }
}

export type CustomerClient = {
  id: string;
  name: string;
  manager: boolean;
  level: number;
  status: string;
  currencyCode: string | null;
  timeZone: string | null;
  testAccount: boolean;
};

export function parseCustomerClients(results: Json[]): CustomerClient[] {
  return results.flatMap((r) => {
    const c = obj(r.customerClient);
    const id = normalizeCustomerId(c?.id);
    if (!c || !id) return [];
    return [
      {
        id,
        name: str(c.descriptiveName) ?? formatCustomerId(id),
        manager: c.manager === true,
        level: num(c.level),
        status: str(c.status) ?? "UNKNOWN",
        currencyCode: str(c.currencyCode),
        timeZone: str(c.timeZone),
        testAccount: c.testAccount === true,
      },
    ];
  });
}

// ---------- Account discovery ----------

export type DiscoveredAccount = {
  id: string;
  name: string;
  status: string;
  currencyCode: string | null;
  timeZone: string | null;
  testAccount: boolean;
  // The manager the login reaches this account through, sent as
  // login-customer-id; null when the login has direct access.
  loginCustomerId: string | null;
  // Manager names from that top manager down to the account's parent.
  via: string[];
};

export type Discovery = {
  accounts: DiscoveredAccount[];
  // Managers the login has direct access to (the groups in the picker).
  managers: { id: string; name: string }[];
  // Accessible accounts that couldn't be read (cancelled, no permission).
  skipped: string[];
  // Stopped at the query cap; some accounts may be missing.
  truncated: boolean;
};

// Problems that would fail every other query too, so discovery stops on them.
export const FATAL_KINDS: ReadonlySet<string> = new Set(["quota", "auth", "scope", "api_disabled", "not_approved", "setup"]);

// Walks the accounts a login can reach: each directly accessible account is
// read once (level 0 = itself, level 1 = a manager's children) and nested
// managers are walked the same way, always through the top manager the login
// has access to. Each read costs one API operation, so it stops at maxQueries.
export async function discoverAccounts(
  accessible: string[],
  query: (customerId: string, loginCustomerId: string) => Promise<CustomerClient[]>,
  maxQueries = 40
): Promise<Discovery> {
  const queue = accessible.map((id) => ({ id, root: id, via: [] as string[] }));
  const seen = new Set<string>();
  const found = new Map<string, DiscoveredAccount>();
  const managers = new Map<string, string>();
  const skipped: string[] = [];
  let queries = 0;
  let truncated = false;

  const add = (c: CustomerClient, loginCustomerId: string | null, via: string[]) => {
    const prev = found.get(c.id);
    // Direct access wins: it needs no manager header and survives unlinking.
    if (prev && !(prev.loginCustomerId !== null && loginCustomerId === null)) return;
    found.set(c.id, {
      id: c.id,
      name: c.name,
      status: c.status,
      currencyCode: c.currencyCode,
      timeZone: c.timeZone,
      testAccount: c.testAccount,
      loginCustomerId,
      via,
    });
  };

  while (queue.length) {
    const item = queue.shift()!;
    if (seen.has(item.id)) continue;
    // Already listed under a manager: reading it again would only cost quota.
    if (item.root === item.id && found.has(item.id)) continue;
    if (queries >= maxQueries) {
      truncated = true;
      break;
    }
    seen.add(item.id);
    queries++;
    let rows: CustomerClient[];
    try {
      rows = await query(item.id, item.root);
    } catch (e) {
      const kind = (e as { kind?: unknown }).kind;
      if (typeof kind === "string" && FATAL_KINDS.has(kind)) throw e;
      skipped.push(item.id);
      continue;
    }
    const self = rows.find((r) => r.level === 0);
    if (!self) {
      skipped.push(item.id);
      continue;
    }
    const direct = item.root === item.id;
    if (!self.manager) {
      add(self, direct ? null : item.root, item.via);
      continue;
    }
    if (direct) managers.set(self.id, self.name);
    const via = [...item.via, self.name];
    for (const child of rows) {
      if (child.level !== 1 || child.id === self.id) continue;
      if (child.manager) queue.push({ id: child.id, root: item.root, via });
      else add(child, item.root, via);
    }
  }

  const accounts = [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { accounts, managers: [...managers].map(([id, name]) => ({ id, name })), skipped, truncated };
}

// Only active accounts have data to sync.
export function isLinkable(a: { status: string }): boolean {
  return a.status === "ENABLED";
}

// ---------- Errors ----------

export type AdsErrorKind =
  | "auth"
  | "scope"
  | "no_access"
  | "not_enabled"
  | "not_approved"
  | "api_disabled"
  | "quota"
  | "rate_limited"
  | "transient"
  | "bad_request"
  | "setup"
  | "other";

export type ClassifiedError = {
  kind: AdsErrorKind;
  code: string | null;
  message: string;
  retryAfterMs: number | null;
  requestId: string | null;
};

// "30s" / "1.5s" (google.rpc.RetryInfo) -> milliseconds.
export function parseRetryDelay(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(v.trim()) : null;
  return m ? Math.round(Number(m[1]) * 1000) : null;
}

function errorObject(body: unknown): Json | null {
  if (Array.isArray(body)) {
    for (const b of body) {
      const e = obj(obj(b)?.error);
      if (e) return e;
    }
    return null;
  }
  return obj(obj(body)?.error);
}

const AUTH_CODES = [
  "OAUTH_TOKEN_INVALID",
  "OAUTH_TOKEN_EXPIRED",
  "OAUTH_TOKEN_REVOKED",
  "OAUTH_TOKEN_DISABLED",
  "OAUTH_TOKEN_HEADER_INVALID",
  "GOOGLE_ACCOUNT_DELETED",
  "GOOGLE_ACCOUNT_AUTHENTICATION_FAILED",
  "GOOGLE_ACCOUNT_COOKIE_INVALID",
];
const NO_ACCESS_CODES = [
  "USER_PERMISSION_DENIED",
  "NOT_ADS_USER",
  "INVALID_LOGIN_CUSTOMER_ID_SERVING_CUSTOMER_ID_COMBINATION",
  "CUSTOMER_NOT_FOUND",
  "CLIENT_CUSTOMER_ID_INVALID",
];
const NOT_APPROVED_CODES = ["CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION", "ACTION_NOT_PERMITTED", "DEVELOPER_TOKEN_NOT_APPROVED"];

// Sorts a failed response into what to do about it. Reads the Google Ads
// failure codes (errors[].errorCode), google.rpc.ErrorInfo reasons and
// RetryInfo delays from the error's details.
export function classifyAdsError(status: number, body: unknown): ClassifiedError {
  const e = errorObject(body);
  const details = Array.isArray(e?.details) ? e.details : [];
  const codes: string[] = [];
  let requestId: string | null = null;
  let retryAfterMs: number | null = null;
  for (const raw of details) {
    const d = obj(raw);
    if (!d) continue;
    if (Array.isArray(d.errors))
      for (const err of d.errors)
        for (const v of Object.values(obj(obj(err)?.errorCode) ?? {})) if (typeof v === "string") codes.push(v);
    if (typeof d.reason === "string") codes.push(d.reason);
    requestId ??= str(d.requestId);
    retryAfterMs ??= parseRetryDelay(d.retryDelay);
  }
  const message = str(e?.message) ?? `Google Ads answered with HTTP ${status}.`;
  const has = (list: string[]) => list.some((c) => codes.includes(c));
  const code = codes[0] ?? str(e?.status);

  let kind: AdsErrorKind;
  if (has(["ACCESS_TOKEN_SCOPE_INSUFFICIENT"]) || /insufficient authentication scopes/i.test(message)) kind = "scope";
  else if (has(["SERVICE_DISABLED", "PROJECT_DISABLED"]) || /has not been used in project|it is disabled/i.test(message)) kind = "api_disabled";
  else if (has(AUTH_CODES) || status === 401) kind = "auth";
  else if (has(NOT_APPROVED_CODES)) kind = "not_approved";
  else if (has(["CUSTOMER_NOT_ENABLED"])) kind = "not_enabled";
  else if (has(NO_ACCESS_CODES)) kind = "no_access";
  else if (has(["RESOURCE_TEMPORARILY_EXHAUSTED"])) kind = "rate_limited";
  // The daily limit: retrying won't help unless Google says it's seconds away.
  else if (has(["RESOURCE_EXHAUSTED"])) kind = retryAfterMs !== null && retryAfterMs <= 60_000 ? "rate_limited" : "quota";
  else if (status === 429) kind = "rate_limited";
  else if (status >= 500 || has(["INTERNAL_ERROR", "TRANSIENT_ERROR", "DEADLINE_EXCEEDED"])) kind = "transient";
  else if (status === 400) kind = "bad_request";
  else kind = "other";
  return { kind, code, message, retryAfterMs, requestId };
}

// ---------- Retries and the daily operation limit ----------

export const MAX_RETRIES = 3;
export const MAX_RETRY_WAIT_MS = 30_000;

// Wait before retry `attempt` (0-based): Google's own delay when it gave one,
// else 1s, 2s, 4s (capped at 8s) plus jitter so parallel callers spread out.
export function backoffMs(attempt: number, retryAfterMs: number | null, random = Math.random): number {
  if (retryAfterMs !== null) return Math.min(retryAfterMs, MAX_RETRY_WAIT_MS);
  return Math.min(1000 * 2 ** attempt, 8000) + Math.floor(random() * 250);
}

// Explorer access: 2,880 operations a day across the whole app (every
// Search / SearchStream request counts as one). GOOGLE_ADS_DAILY_OPS raises it
// after an upgrade (Basic access: 15000).
export const DEFAULT_DAILY_OPS = 2880;

export function dailyOpsLimit(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 100 ? Math.floor(n) : DEFAULT_DAILY_OPS;
}

export type CallPurpose = "sync" | "interactive";

// The nightly sync stops 480 short of the limit so setup screens always have
// room; setup screens stop 80 short. Google counts a sliding 24 hours.
export function callBudget(limit: number, purpose: CallPurpose): number {
  return Math.max(0, limit - (purpose === "sync" ? 480 : 80));
}

export function withinBudget(used: number, limit: number, purpose: CallPurpose): boolean {
  return used < callBudget(limit, purpose);
}

// The request log keeps 30 days (the budget only reads the last 24 hours);
// the nightly cron deletes anything older than this cutoff.
export const ADS_CALL_RETENTION_DAYS = 30;

export function adsCallsCutoff(now = Date.now()): string {
  return new Date(now - ADS_CALL_RETENTION_DAYS * 86_400_000).toISOString();
}

// ---------- Account status ----------

export type AdsAccountStatus =
  | "ok"
  | "needs_reconnect"
  | "missing_scope"
  | "no_access"
  | "not_enabled"
  | "not_approved"
  | "api_disabled"
  | "quota"
  | "error";

export function statusForKind(kind: AdsErrorKind): AdsAccountStatus {
  switch (kind) {
    case "auth":
      return "needs_reconnect";
    case "scope":
      return "missing_scope";
    case "no_access":
    case "not_enabled":
    case "not_approved":
    case "api_disabled":
    case "quota":
      return kind;
    case "rate_limited":
      return "quota";
    default:
      return "error";
  }
}

// What an account's status means, in words for the setup page and dashboard.
export function adsStatusMessage(status: string, email?: string | null): string {
  const who = email || "This Google login";
  switch (status) {
    case "ok":
      return "Up to date.";
    case "needs_reconnect":
      return `Google access for ${email || "this Google login"} expired or was revoked. An admin needs to reconnect it on Integrations > Google Ads.`;
    case "missing_scope":
      return `${who} hasn't allowed Google Ads access yet. An admin can add it on Integrations > Google Ads.`;
    case "no_access":
      return `${who} can't open this Ads account. Give it access in Google Ads, or pick a login that has access.`;
    case "not_enabled":
      return "This Ads account is cancelled or suspended, so Google returns no data for it.";
    case "not_approved":
      return "The app's Google Cloud project isn't approved for live Ads accounts. Apply for Explorer access on the Google Ads API Overview page in Cloud Console.";
    case "api_disabled":
      return "The Google Ads API is turned off in the app's Google Cloud project.";
    case "quota":
      return "The app reached its daily Google Ads request limit. Updates resume within 24 hours.";
    default:
      return "Google Ads returned an error. The next sync tries again.";
  }
}
