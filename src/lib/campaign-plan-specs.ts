// What a campaign plan holds for each platform and campaign type: the level
// names (ad group, asset group, ad set), which fields a group shows, and each
// ad format's text fields with the platform's counts and character limits.
// Pure; the checks (lib/campaign-plan-checks.ts) and the editor read it.
//
// Limits are the platforms' published specs (Google Ads help and API docs,
// Microsoft Advertising's API docs, Meta's and LinkedIn's ad specs). `chars`
// is a limit the platform rejects longer text for; `recommended` is the
// length a platform suggests so text isn't cut off, checked as a warning.

export const PLATFORM_IDS = ["google", "meta", "linkedin", "microsoft", "other"] as const;
export type Platform = (typeof PLATFORM_IDS)[number];

export const PLATFORMS: Record<Platform, { label: string; campaignLabel: string }> = {
  google: { label: "Google Ads", campaignLabel: "Campaign" },
  meta: { label: "Meta", campaignLabel: "Campaign" },
  linkedin: { label: "LinkedIn", campaignLabel: "Campaign group" },
  microsoft: { label: "Microsoft Ads", campaignLabel: "Campaign" },
  other: { label: "Other", campaignLabel: "Campaign" },
};

export function isPlatform(v: unknown): v is Platform {
  return typeof v === "string" && (PLATFORM_IDS as readonly string[]).includes(v);
}

// ---------- Ad formats ----------

export const AD_FIELD_KEYS = ["primaryText", "headlines", "longHeadlines", "descriptions", "businessName"] as const;
export type AdFieldKey = (typeof AD_FIELD_KEYS)[number];

export type FieldSpec = {
  key: AdFieldKey;
  // "Headlines", and one line's name: "Headline".
  label: string;
  one: string;
  // How many lines the platform takes (min may be 0).
  min: number;
  max: number;
  // Characters per line the platform takes at most; null: none to check.
  chars: number | null;
  // Characters it suggests so the text isn't cut off (a warning).
  recommended?: number;
  // Added to the recommended-length warning: "about 27 show in the feed".
  tip?: string;
  // At least one line must be this short: Performance Max needs a
  // description of 60 or fewer (hard), Demand Gen wants a headline of 30 or
  // fewer to show on Display (not hard).
  short?: { chars: number; hard: boolean; why?: string };
  // Google's editorial rules don't allow "!" in headlines.
  noExclamation?: boolean;
};

export const AD_FORMAT_IDS = [
  "google_rsa",
  "google_pmax",
  "google_video",
  "google_demand_gen",
  "google_display",
  "meta",
  "linkedin",
  "microsoft_rsa",
  "generic",
] as const;
export type AdFormatId = (typeof AD_FORMAT_IDS)[number];

export type AdFormat = {
  id: AdFormatId;
  // One ad's name: "Responsive search ad", "Ad".
  adLabel: string;
  // The group is the ad (a Performance Max asset group holds its assets).
  singleAd: boolean;
  // Display path 1 and 2 (search ads), up to this many characters each.
  pathChars: number | null;
  // Microsoft: the domain and both paths together.
  displayUrlChars?: number;
  // A call to action is part of the ad, and the platform's choices.
  cta: boolean;
  ctaChars?: number;
  ctaOptions?: string[];
  // How many of these ads a group runs at most.
  maxAds?: number;
  fields: FieldSpec[];
};

type Limits = Omit<FieldSpec, "key" | "label" | "one">;

const headlines = (l: Limits): FieldSpec => ({ key: "headlines", label: "Headlines", one: "Headline", ...l });
const longHeadlines = (l: Limits): FieldSpec => ({ key: "longHeadlines", label: "Long headlines", one: "Long headline", ...l });
const descriptions = (l: Limits): FieldSpec => ({ key: "descriptions", label: "Descriptions", one: "Description", ...l });
const businessName = (chars: number): FieldSpec => ({ key: "businessName", label: "Business name", one: "Business name", min: 0, max: 1, chars });
const primaryText = (label: string, l: Limits): FieldSpec => ({ key: "primaryText", label, one: label, ...l });

export const PMAX_CTAS = ["Automated", "Apply now", "Book now", "Contact us", "Download", "Get quote", "Learn more", "Shop now", "Sign up", "Subscribe"];
export const LINKEDIN_CTAS = [
  "Apply",
  "Download",
  "View Quote",
  "Learn More",
  "Sign Up",
  "Subscribe",
  "Register",
  "Join",
  "Attend",
  "Request Demo",
  "See More",
  "Buy Now",
  "Shop Now",
];
// Suggestions only: Meta's list depends on the objective.
export const META_CTAS = ["Learn more", "Shop now", "Sign up", "Book now", "Contact us", "Get quote", "Apply now", "Download", "Subscribe", "Get offer", "Send message", "Call now"];

export const AD_FORMATS: Record<AdFormatId, AdFormat> = {
  // Responsive search ads: 3 a group at most.
  google_rsa: {
    id: "google_rsa",
    adLabel: "Responsive search ad",
    singleAd: false,
    pathChars: 15,
    cta: false,
    maxAds: 3,
    fields: [headlines({ min: 3, max: 15, chars: 30, noExclamation: true }), descriptions({ min: 2, max: 4, chars: 90 })],
  },
  // A Performance Max asset group's text.
  google_pmax: {
    id: "google_pmax",
    adLabel: "Asset group text",
    singleAd: true,
    pathChars: null,
    cta: true,
    ctaOptions: PMAX_CTAS,
    fields: [
      headlines({ min: 3, max: 15, chars: 30, noExclamation: true }),
      longHeadlines({ min: 1, max: 5, chars: 90 }),
      descriptions({ min: 2, max: 5, chars: 90, short: { chars: 60, hard: true } }),
      businessName(25),
    ],
  },
  // Video responsive ads in Video campaigns (conversion-focused YouTube
  // campaigns are Demand Gen now).
  google_video: {
    id: "google_video",
    adLabel: "Video ad",
    singleAd: false,
    pathChars: null,
    cta: true,
    ctaChars: 10,
    fields: [
      headlines({ min: 1, max: 5, chars: 30, noExclamation: true }),
      longHeadlines({ min: 1, max: 5, chars: 90 }),
      descriptions({ min: 1, max: 5, chars: 90 }),
    ],
  },
  // Demand Gen image and video ads (long headlines are for video ads).
  google_demand_gen: {
    id: "google_demand_gen",
    adLabel: "Ad",
    singleAd: false,
    pathChars: null,
    cta: true,
    fields: [
      headlines({ min: 1, max: 5, chars: 40, noExclamation: true, short: { chars: 30, hard: false, why: "or the ad may not show on Display" } }),
      longHeadlines({ min: 0, max: 5, chars: 90 }),
      descriptions({ min: 1, max: 5, chars: 90 }),
      businessName(25),
    ],
  },
  // Responsive display ads.
  google_display: {
    id: "google_display",
    adLabel: "Responsive display ad",
    singleAd: false,
    pathChars: null,
    cta: false,
    fields: [
      headlines({ min: 1, max: 5, chars: 30, noExclamation: true }),
      longHeadlines({ min: 1, max: 1, chars: 90 }),
      descriptions({ min: 1, max: 5, chars: 90 }),
      businessName(25),
    ],
  },
  // Meta publishes recommended lengths only: longer text is cut off with
  // "See more", not rejected.
  meta: {
    id: "meta",
    adLabel: "Ad",
    singleAd: false,
    pathChars: null,
    cta: true,
    ctaOptions: META_CTAS,
    fields: [
      primaryText("Primary text", { min: 1, max: 5, chars: null, recommended: 125 }),
      headlines({ min: 0, max: 5, chars: null, recommended: 40, tip: "about 27 show in the Facebook feed" }),
      descriptions({ min: 0, max: 5, chars: null, recommended: 25 }),
    ],
  },
  // LinkedIn single image ads.
  linkedin: {
    id: "linkedin",
    adLabel: "Ad",
    singleAd: false,
    pathChars: null,
    cta: true,
    ctaOptions: LINKEDIN_CTAS,
    fields: [
      primaryText("Introductory text", { min: 1, max: 1, chars: 3000, recommended: 150 }),
      headlines({ min: 0, max: 1, chars: 200, recommended: 70 }),
      descriptions({ min: 0, max: 1, chars: 300, recommended: 100 }),
    ],
  },
  // Microsoft Advertising responsive search ads.
  microsoft_rsa: {
    id: "microsoft_rsa",
    adLabel: "Responsive search ad",
    singleAd: false,
    pathChars: 15,
    displayUrlChars: 67,
    cta: false,
    fields: [headlines({ min: 3, max: 15, chars: 30 }), descriptions({ min: 2, max: 4, chars: 90 })],
  },
  // Anything else: the usual text fields, no limits.
  generic: {
    id: "generic",
    adLabel: "Ad",
    singleAd: false,
    pathChars: null,
    cta: true,
    fields: [
      primaryText("Primary text", { min: 0, max: 20, chars: null }),
      headlines({ min: 0, max: 20, chars: null }),
      longHeadlines({ min: 0, max: 20, chars: null }),
      descriptions({ min: 0, max: 20, chars: null }),
    ],
  },
};

// ---------- Campaign types ----------

export const GROUP_FIELDS = ["focus", "audience", "locations", "keywords", "negatives", "searchThemes", "images", "videos", "notes"] as const;
export type GroupField = (typeof GROUP_FIELDS)[number];

export type CampaignTypeSpec = {
  id: string;
  label: string;
  format: AdFormatId;
  // A group's name on this platform: "Ad group", "Asset group", "Ad set".
  groupLabel: string;
  groupFields: GroupField[];
  // Negative keywords at the campaign level.
  negatives: boolean;
  // Sitelinks, callouts and other assets.
  assets: boolean;
};

const SEARCH_FIELDS: GroupField[] = ["focus", "locations", "keywords", "negatives", "audience", "notes"];
const SOCIAL_FIELDS: GroupField[] = ["focus", "audience", "locations", "images", "videos", "notes"];

const social = (id: string, label: string, format: AdFormatId, groupLabel: string): CampaignTypeSpec => ({
  id,
  label,
  format,
  groupLabel,
  groupFields: SOCIAL_FIELDS,
  negatives: false,
  assets: false,
});

export const CAMPAIGN_TYPES: Record<Platform, CampaignTypeSpec[]> = {
  google: [
    { id: "search", label: "Search", format: "google_rsa", groupLabel: "Ad group", groupFields: SEARCH_FIELDS, negatives: true, assets: true },
    {
      id: "pmax",
      label: "Performance Max",
      format: "google_pmax",
      groupLabel: "Asset group",
      groupFields: ["focus", "searchThemes", "audience", "images", "videos", "notes"],
      negatives: true,
      assets: true,
    },
    { id: "demand_gen", label: "Demand Gen", format: "google_demand_gen", groupLabel: "Ad group", groupFields: SOCIAL_FIELDS, negatives: false, assets: false },
    {
      id: "video",
      label: "Video (YouTube)",
      format: "google_video",
      groupLabel: "Ad group",
      groupFields: ["focus", "audience", "locations", "videos", "notes"],
      negatives: false,
      assets: false,
    },
    {
      id: "display",
      label: "Display",
      format: "google_display",
      groupLabel: "Ad group",
      groupFields: ["focus", "audience", "locations", "images", "notes"],
      negatives: false,
      assets: false,
    },
  ],
  meta: [
    social("leads", "Leads", "meta", "Ad set"),
    social("sales", "Sales", "meta", "Ad set"),
    social("traffic", "Traffic", "meta", "Ad set"),
    social("awareness", "Awareness", "meta", "Ad set"),
    social("engagement", "Engagement", "meta", "Ad set"),
    social("app", "App promotion", "meta", "Ad set"),
  ],
  linkedin: [
    social("lead_generation", "Lead generation", "linkedin", "Campaign"),
    social("website_visits", "Website visits", "linkedin", "Campaign"),
    social("website_conversions", "Website conversions", "linkedin", "Campaign"),
    social("brand_awareness", "Brand awareness", "linkedin", "Campaign"),
    social("engagement", "Engagement", "linkedin", "Campaign"),
    social("video_views", "Video views", "linkedin", "Campaign"),
  ],
  microsoft: [
    { id: "search", label: "Search", format: "microsoft_rsa", groupLabel: "Ad group", groupFields: SEARCH_FIELDS, negatives: true, assets: true },
    {
      id: "pmax",
      label: "Performance Max",
      format: "generic",
      groupLabel: "Asset group",
      groupFields: ["focus", "searchThemes", "audience", "images", "videos", "notes"],
      negatives: false,
      assets: true,
    },
    social("audience", "Audience ads", "generic", "Ad group"),
  ],
  other: [{ id: "other", label: "Other", format: "generic", groupLabel: "Group", groupFields: [...GROUP_FIELDS], negatives: true, assets: true }],
};

export function isCampaignType(platform: Platform, type: unknown): type is string {
  return typeof type === "string" && CAMPAIGN_TYPES[platform].some((t) => t.id === type);
}

// The type's spec; an unknown type reads as the platform's first.
export function typeSpec(platform: Platform, type: string): CampaignTypeSpec {
  const list = CAMPAIGN_TYPES[platform];
  return list.find((t) => t.id === type) ?? list[0];
}

export function adFormatOf(platform: Platform, type: string): AdFormat {
  return AD_FORMATS[typeSpec(platform, type).format];
}

// "Google Ads: Search"
export function typeLabel(platform: Platform, type: string): string {
  return platform === "other" ? PLATFORMS.other.label : `${PLATFORMS[platform].label}: ${typeSpec(platform, type).label}`;
}

// Bid strategies to pick from (people can type their own).
export const BIDDING_OPTIONS: Record<Platform, string[]> = {
  google: ["Maximize conversions", "Maximize conversions with a target CPA", "Maximize conversion value", "Maximize conversion value with a target ROAS", "Maximize clicks", "Target impression share", "Manual CPC"],
  meta: ["Highest volume", "Cost per result goal", "Bid cap", "ROAS goal", "Highest value"],
  linkedin: ["Maximum delivery", "Cost cap", "Manual bidding"],
  microsoft: ["Maximize conversions", "Target CPA", "Maximize conversion value", "Target ROAS", "Maximize clicks", "Enhanced CPC", "Manual CPC"],
  other: [],
};

// ---------- Keywords and assets ----------

// Keywords: characters and words each.
export const KEYWORD_LIMITS: Partial<Record<Platform, { chars: number; words: number | null }>> = {
  google: { chars: 80, words: 10 },
  microsoft: { chars: 100, words: null },
};
// Search themes per Performance Max asset group, and videos.
export const SEARCH_THEMES_MAX = 50;
export const PMAX_VIDEOS_MAX = 15;

export const ASSET_KINDS = ["sitelink", "callout", "snippet", "promotion", "other"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_LABELS: Record<AssetKind, string> = {
  sitelink: "Sitelink",
  callout: "Callout",
  snippet: "Structured snippet",
  promotion: "Promotion",
  other: "Other asset",
};
// What each kind's two fields hold, for the editor.
export const ASSET_FIELDS: Record<AssetKind, { text: string; detail: string; url: boolean }> = {
  sitelink: { text: "Link text", detail: "Description lines (2, or none)", url: true },
  callout: { text: "Callout text", detail: "Notes", url: false },
  snippet: { text: "Header (Types, Services, Brands...)", detail: "Values, one per line (3 to 10)", url: false },
  promotion: { text: "Item or occasion", detail: "Offer details, dates and promo code", url: true },
  other: { text: "Name", detail: "Details", url: true },
};
// Sitelink text, its two description lines, callouts and snippet values.
export const SITELINK_CHARS = 25;
export const SITELINK_LINE_CHARS = 35;
export const CALLOUT_CHARS = 25;
export const SNIPPET_VALUE_CHARS = 25;
export const SNIPPET_VALUES = { min: 3, max: 10 };
