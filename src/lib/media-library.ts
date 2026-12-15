// Media Library: pure helpers, no I/O, unit-tested. Google Ads images (from
// the nightly sync) and uploaded images: their results in a date range, a
// 0-100 score from real results, status and placement labels, upload checks,
// utm_content slugs, filters, sorting and CSV rows.
import { LOGO_FIELD_TYPES } from "@/lib/google-ads-core";

// ---------- Stored rows, as the server reads them ----------

export type StoredImage = {
  customer_id: string;
  asset_id: string;
  name: string | null;
  url: string | null;
  width: number | null;
  height: number | null;
  file_size: number | string | null;
  mime_type: string | null;
  source: string | null;
  approval_status: string | null;
  review_status: string | null;
  first_seen_at: string | null;
};

export type StoredImageLink = {
  customer_id: string;
  asset_id: string;
  source: string;
  campaign_id: string;
  group_id: string;
  ad_id: string;
  field_type: string;
  campaign_name: string | null;
  group_name: string | null;
  status: string | null;
};

// bigint and numeric columns may arrive as strings.
export type StoredImageDaily = {
  customer_id: string;
  date: string;
  asset_id: string;
  source: string;
  campaign_id: string;
  field_type: string;
  campaign_name: string | null;
  channel_type: string | null;
  impressions: number | string | null;
  clicks: number | string | null;
  cost_micros: number | string | null;
  conversions: number | string | null;
  conversions_value: number | string | null;
};

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

// ---------- Placements ----------

// Where a Google Ads image ran. "search": image assets shown with Search ads
// (linked to the account, a campaign or an ad group).
export type Placement = "pmax" | "demand_gen" | "app" | "search" | "display" | "other";

export const PLACEMENT_LABEL: Record<Placement, string> = {
  pmax: "Performance Max",
  demand_gen: "Demand Gen",
  app: "App",
  search: "Search",
  display: "Display",
  other: "Google Ads",
};

const PLACEMENT_ORDER: Placement[] = ["pmax", "demand_gen", "app", "search", "display", "other"];

// The placement of a stored results row, from its source and campaign type.
// Account-level image assets have no campaign: they show with Search ads.
export function placementOf(source: string, channelType: string | null): Placement {
  if (source === "pmax") return "pmax";
  if (source === "ads") {
    if (channelType === "MULTI_CHANNEL") return "app";
    return channelType === "DEMAND_GEN" || channelType === "DISCOVERY" ? "demand_gen" : "other";
  }
  if (channelType === "PERFORMANCE_MAX") return "pmax";
  return channelType === "SEARCH" || channelType === null ? "search" : "other";
}

// ---------- Statuses ----------

export type MediaStatus = "approved" | "limited" | "disapproved" | "in_review" | "draft" | "unknown";

export const STATUS_LABEL: Record<MediaStatus, string> = {
  approved: "Approved",
  limited: "Limited",
  disapproved: "Disapproved",
  in_review: "In review",
  draft: "Draft",
  unknown: "Not reviewed",
};

// Google's policy review of an image asset.
export function googleStatus(approval: string | null, review: string | null): MediaStatus {
  if (approval === "DISAPPROVED") return "disapproved";
  if (approval === "APPROVED_LIMITED" || approval === "AREA_OF_INTEREST_ONLY") return "limited";
  if (approval === "APPROVED") return "approved";
  if (review === "REVIEW_IN_PROGRESS" || review === "UNDER_APPEAL" || review === "ELIGIBLE_MAY_SERVE") return "in_review";
  return "unknown";
}

// ---------- Uploads ----------

export const UPLOAD_CHANNELS = ["linkedin", "meta", "google", "email", "other"] as const;
export type UploadChannel = (typeof UPLOAD_CHANNELS)[number];
export const CHANNEL_LABEL: Record<UploadChannel, string> = {
  linkedin: "LinkedIn",
  meta: "Meta",
  google: "Google Ads",
  email: "Email",
  other: "Other",
};

export function parseChannel(v: unknown): UploadChannel | null {
  return typeof v === "string" && (UPLOAD_CHANNELS as readonly string[]).includes(v) ? (v as UploadChannel) : null;
}

export const UPLOAD_STATUSES = ["draft", "in_review", "approved"] as const;
export type UploadStatus = (typeof UPLOAD_STATUSES)[number];

export function parseUploadStatus(v: unknown): UploadStatus | null {
  return typeof v === "string" && (UPLOAD_STATUSES as readonly string[]).includes(v) ? (v as UploadStatus) : null;
}

// The private storage bucket uploads live in (migration 20261010_media_library.sql).
export const MEDIA_BUCKET = "media-library";
export const UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_FILES_PER_UPLOAD = 20;
export const MAX_UPLOADS_PER_CLIENT = 1000;
// The long side of the WebP thumbnail the browser makes for each upload.
export const THUMB_SIZE = 480;

export function isUploadType(v: unknown): v is UploadType {
  return typeof v === "string" && (UPLOAD_TYPES as readonly string[]).includes(v);
}

// Why a file can't be uploaded, or null when it can.
export function uploadProblem(f: { type: string; size: number }): string | null {
  if (!isUploadType(f.type)) return "Use a PNG, JPEG, WebP or GIF image.";
  if (!(f.size > 0)) return "This file is empty.";
  if (f.size > MAX_UPLOAD_BYTES) return "Images can be at most 10 MB.";
  return null;
}

export function fileExtension(type: UploadType): string {
  return { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[type];
}

export const MAX_NAME_CHARS = 120;

// A display name: trimmed, single spaces, 1 to 120 characters; null otherwise.
export function cleanName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s && s.length <= MAX_NAME_CHARS ? s : null;
}

// "summer-sale_hero.v2.png" -> "summer-sale_hero.v2" (at most 120 characters).
export function nameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/\s+/g, " ").trim();
  return (base || "Image").slice(0, MAX_NAME_CHARS).trim();
}

export const MAX_CAMPAIGN_CHARS = 100;

export function cleanCampaign(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, MAX_CAMPAIGN_CHARS) : null;
}

// ---------- utm_content ----------

// "Summer Sale: Hero v2" -> "summer_sale_hero_v2" (the app's UTM style).
export function contentSlug(text: string): string {
  const s = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60)
    .replace(/_+$/, "");
  return s || "image";
}

// base, else base_2, base_3, ... (at most 80 characters).
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const suffix = `_${i}`;
    const candidate = base.slice(0, 80 - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

// A starting source and medium for a tagged link, by channel (the person can change them).
export function suggestedUtm(channel: UploadChannel): { source: string; medium: string } {
  const map: Record<UploadChannel, { source: string; medium: string }> = {
    linkedin: { source: "linkedin", medium: "social" },
    meta: { source: "facebook", medium: "social" },
    google: { source: "google", medium: "cpc" },
    email: { source: "newsletter", medium: "email" },
    other: { source: "", medium: "" },
  };
  return map[channel];
}

// ---------- Score ----------

export type ScoreReason = "ok" | "no_results" | "low_volume" | "few_peers" | "no_signal";
export type Score = {
  value: number | null;
  reason: ScoreReason;
  // Images in the comparison, this one included.
  peers: number;
  // Which rates the score is built from (indexes into the item's rates).
  used: number[];
};

export type ScoreItem = {
  key: string;
  // Only items in the same group are compared.
  group: string;
  // Impressions or sessions: what decides whether there's enough data.
  volume: number;
  rates: { num: number; den: number }[];
};

export type ScoreRule = {
  minVolume: number;
  // Eligible items a group needs before any of them gets a score.
  minPeers: number;
  // Per rate: how much of the group's own rate each item starts with, in the
  // rate's denominator (impressions, clicks, sessions), so a small sample
  // can't top the ranking by luck.
  priors: number[];
};

// Google Ads images: click-through rate (clicks / impressions), then
// conversion rate (conversions / clicks), with 1,000+ impressions.
export const GOOGLE_SCORE: ScoreRule = { minVolume: 1000, minPeers: 3, priors: [500, 20] };
// Uploads: key event rate, then engagement rate (per GA4 session), with 100+ sessions.
export const UPLOAD_SCORE: ScoreRule = { minVolume: 100, minPeers: 3, priors: [50, 50] };

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// A 0-100 score for each item, from its rates against its group's: each rate
// is smoothed toward the group's pooled rate (so a small sample can't stand
// out by luck) and compared with that pooled rate, mapped so 50 is the group's
// average, about 88 twice it and about 12 half (50 + 50 * tanh(log2 of the
// ratio)). The score is the average over the rates: a rate nobody in the group
// has any of (no conversions at all) is left out, and with no rate left
// there's nothing to compare.
export function scoreItems(items: ScoreItem[], rule: ScoreRule): Map<string, Score> {
  const out = new Map<string, Score>();
  const groups = new Map<string, ScoreItem[]>();
  for (const it of items) {
    if (!(it.volume > 0)) {
      out.set(it.key, { value: null, reason: "no_results", peers: 0, used: [] });
      continue;
    }
    const list = groups.get(it.group);
    if (list) list.push(it);
    else groups.set(it.group, [it]);
  }
  for (const list of groups.values()) {
    const eligible = list.filter((it) => it.volume >= rule.minVolume);
    for (const it of list) {
      if (it.volume < rule.minVolume) out.set(it.key, { value: null, reason: "low_volume", peers: eligible.length, used: [] });
    }
    if (!eligible.length) continue;
    if (eligible.length < rule.minPeers) {
      for (const it of eligible) out.set(it.key, { value: null, reason: "few_peers", peers: eligible.length, used: [] });
      continue;
    }
    const parts: number[][] = eligible.map(() => []);
    const used: number[] = [];
    rule.priors.forEach((prior, r) => {
      const nums = eligible.map((it) => Math.max(0, it.rates[r]?.num ?? 0));
      const dens = eligible.map((it) => Math.max(0, it.rates[r]?.den ?? 0));
      const pooledNum = sum(nums);
      const pooledDen = sum(dens);
      if (!(pooledNum > 0) || !(pooledDen > 0)) return;
      used.push(r);
      const pooled = pooledNum / pooledDen;
      eligible.forEach((_, i) => {
        const smoothed = dens[i] + prior > 0 ? (nums[i] + prior * pooled) / (dens[i] + prior) : pooled;
        parts[i].push(50 + 50 * Math.tanh(Math.log2(smoothed / pooled)));
      });
    });
    eligible.forEach((it, i) => {
      out.set(
        it.key,
        used.length
          ? { value: Math.round(sum(parts[i]) / parts[i].length), reason: "ok", peers: eligible.length, used }
          : { value: null, reason: "no_signal", peers: eligible.length, used: [] }
      );
    });
  }
  return out;
}

// ---------- Google Ads images ----------

export type ImageTotals = {
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  conversionsValue: number;
};

const emptyTotals = (): ImageTotals => ({ impressions: 0, clicks: 0, costMicros: 0, conversions: 0, conversionsValue: 0 });

function addInto(acc: ImageTotals, b: ImageTotals): void {
  acc.impressions += b.impressions;
  acc.clicks += b.clicks;
  acc.costMicros += b.costMicros;
  acc.conversions += b.conversions;
  acc.conversionsValue += b.conversionsValue;
}

// Results in one placement and campaign ("" for account-level image assets).
export type ImageUse = ImageTotals & { placement: Placement; campaignId: string; campaignName: string | null };

// Where an image is set up now.
export type ImageLink = {
  placement: "pmax" | "display";
  campaignId: string;
  campaignName: string | null;
  // The asset group (Performance Max) or ad group (Display).
  groupId: string;
  groupName: string | null;
  adId: string;
  fieldType: string;
  // ENABLED, PAUSED, ... (the first of campaign, group and link that isn't enabled).
  status: string | null;
};

export type GoogleImage = {
  kind: "google";
  key: string;
  customerId: string;
  assetId: string;
  name: string;
  url: string | null;
  width: number | null;
  height: number | null;
  fileSize: number | null;
  mimeType: string | null;
  // Made by Google (asset.source AUTOMATICALLY_CREATED).
  automatic: boolean;
  status: MediaStatus;
  firstSeenAt: string | null;
  role: "image" | "logo";
  // Where it got the most impressions in the range, else where it's set up.
  placement: Placement | null;
  totals: ImageTotals;
  // Results by placement and campaign, most impressions first.
  uses: ImageUse[];
  links: ImageLink[];
  score: Score;
};

export const MAX_USES = 25;
export const MAX_LINKS = 25;

const imageKey = (customerId: string, assetId: string) => `g:${customerId}:${assetId}`;

// A logo when every place it's used (field types) is a logo slot.
export function imageRole(fieldTypes: Iterable<string>): "image" | "logo" {
  const list = [...fieldTypes].filter(Boolean);
  return list.length > 0 && list.every((f) => LOGO_FIELD_TYPES.has(f)) ? "logo" : "image";
}

// Every image of the accounts in view (their library, plus any that has
// results but wasn't in it), with its results in [start, end] and its score:
// click-through and conversion rates in its main placement, against the
// account's other images (or logos) there.
export function buildGoogleImages(
  catalog: StoredImage[],
  links: StoredImageLink[],
  daily: StoredImageDaily[],
  range: { start: string; end: string }
): GoogleImage[] {
  type Acc = {
    totals: ImageTotals;
    byPlacement: Map<Placement, ImageTotals>;
    uses: Map<string, ImageUse>;
    fieldTypes: Set<string>;
    campaigns: Map<string, { date: string; name: string | null }>;
  };
  const accs = new Map<string, Acc>();
  const accFor = (key: string): Acc => {
    let a = accs.get(key);
    if (!a) {
      a = { totals: emptyTotals(), byPlacement: new Map(), uses: new Map(), fieldTypes: new Set(), campaigns: new Map() };
      accs.set(key, a);
    }
    return a;
  };

  for (const r of daily) {
    const date = String(r.date).slice(0, 10);
    if (date < range.start || date > range.end) continue;
    const t: ImageTotals = {
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      costMicros: num(r.cost_micros),
      conversions: num(r.conversions),
      conversionsValue: num(r.conversions_value),
    };
    const a = accFor(imageKey(r.customer_id, r.asset_id));
    const placement = placementOf(r.source, r.channel_type);
    addInto(a.totals, t);
    const p = a.byPlacement.get(placement) ?? emptyTotals();
    addInto(p, t);
    a.byPlacement.set(placement, p);
    const useKey = `${placement}|${r.campaign_id}`;
    let use = a.uses.get(useKey);
    if (!use) {
      use = { placement, campaignId: r.campaign_id, campaignName: r.campaign_name, ...emptyTotals() };
      a.uses.set(useKey, use);
    }
    addInto(use, t);
    // The campaign's name as of its latest day.
    const seen = a.campaigns.get(useKey);
    if (r.campaign_name && (!seen || date >= seen.date)) {
      a.campaigns.set(useKey, { date, name: r.campaign_name });
      use.campaignName = r.campaign_name;
    }
    if (r.field_type) a.fieldTypes.add(r.field_type);
  }

  const linksByKey = new Map<string, ImageLink[]>();
  for (const l of links) {
    const key = imageKey(l.customer_id, l.asset_id);
    const list = linksByKey.get(key) ?? [];
    list.push({
      placement: l.source === "display" ? "display" : "pmax",
      campaignId: l.campaign_id,
      campaignName: l.campaign_name,
      groupId: l.group_id,
      groupName: l.group_name,
      adId: l.ad_id,
      fieldType: l.field_type,
      status: l.status,
    });
    linksByKey.set(key, list);
    if (l.field_type) accFor(key).fieldTypes.add(l.field_type);
  }

  const catalogByKey = new Map(catalog.map((c) => [imageKey(c.customer_id, c.asset_id), c]));
  const keys = new Set([...catalogByKey.keys(), ...accs.keys()]);
  const images: GoogleImage[] = [];
  const scoreInput: ScoreItem[] = [];
  for (const key of keys) {
    const [, customerId, assetId] = key.split(":");
    const c = catalogByKey.get(key);
    const a = accs.get(key);
    const imageLinks = (linksByKey.get(key) ?? []).sort(
      (x, y) => Number(x.status !== "ENABLED") - Number(y.status !== "ENABLED") || (x.campaignName ?? "").localeCompare(y.campaignName ?? "")
    );
    const role = imageRole(a?.fieldTypes ?? []);
    let placement: Placement | null = null;
    let best = 0;
    for (const p of PLACEMENT_ORDER) {
      const imp = a?.byPlacement.get(p)?.impressions ?? 0;
      if (imp > best) {
        best = imp;
        placement = p;
      }
    }
    if (!placement && imageLinks.length) placement = imageLinks[0].placement;
    const main = placement ? a?.byPlacement.get(placement) : undefined;
    images.push({
      kind: "google",
      key,
      customerId,
      assetId,
      name: c?.name || `Image ${assetId}`,
      url: c?.url ?? null,
      width: c?.width ?? null,
      height: c?.height ?? null,
      fileSize: c?.file_size != null ? num(c.file_size) || null : null,
      mimeType: c?.mime_type ?? null,
      automatic: c?.source === "AUTOMATICALLY_CREATED",
      status: googleStatus(c?.approval_status ?? null, c?.review_status ?? null),
      firstSeenAt: c?.first_seen_at ?? null,
      role,
      placement,
      totals: a?.totals ?? emptyTotals(),
      uses: a ? [...a.uses.values()].sort((x, y) => y.impressions - x.impressions).slice(0, MAX_USES) : [],
      links: imageLinks.slice(0, MAX_LINKS),
      score: { value: null, reason: "no_results", peers: 0, used: [] },
    });
    scoreInput.push({
      key,
      group: `${customerId}|${placement}|${role}`,
      volume: main?.impressions ?? 0,
      rates: [
        { num: main?.clicks ?? 0, den: main?.impressions ?? 0 },
        { num: main?.conversions ?? 0, den: main?.clicks ?? 0 },
      ],
    });
  }
  const scores = scoreItems(scoreInput, GOOGLE_SCORE);
  for (const img of images) img.score = scores.get(img.key) ?? img.score;
  return images;
}

// ---------- Uploaded images ----------

// GA4 sessions from links tagged with the upload's utm_content.
export type UploadResults = { sessions: number; engagedSessions: number; keyEvents: number };

export type UploadImage = {
  kind: "upload";
  key: string;
  id: string;
  name: string;
  channel: UploadChannel;
  campaign: string | null;
  status: UploadStatus;
  utmContent: string;
  mimeType: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  // Signed URLs that expire after an hour.
  thumbUrl: string | null;
  fullUrl: string | null;
  uploadedBy: string | null;
  uploadedAt: string;
  updatedBy: string | null;
  updatedAt: string;
  // Null when GA4 couldn't be read.
  results: UploadResults | null;
  score: Score;
};

// Scores uploads against the other uploads of the same channel: key event rate
// and engagement rate per session, with 100+ sessions.
export function scoreUploads(items: { key: string; channel: UploadChannel; results: UploadResults | null }[]): Map<string, Score> {
  return scoreItems(
    items.map((u) => ({
      key: u.key,
      group: u.channel,
      volume: u.results?.sessions ?? 0,
      rates: [
        { num: u.results?.keyEvents ?? 0, den: u.results?.sessions ?? 0 },
        { num: u.results?.engagedSessions ?? 0, den: u.results?.sessions ?? 0 },
      ],
    })),
    UPLOAD_SCORE
  );
}

// ---------- Both ----------

export type MediaItem = GoogleImage | UploadImage;

export const mediaChannel = (item: MediaItem): UploadChannel => (item.kind === "google" ? "google" : item.channel);

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

// Rates from sums (null without a base).
export function imageRates(t: ImageTotals) {
  return {
    ctr: ratio(t.clicks, t.impressions),
    conversionRate: ratio(t.conversions, t.clicks),
    cost: t.costMicros / 1_000_000,
    costPerConversion: t.conversions > 0 ? t.costMicros / 1_000_000 / t.conversions : null,
  };
}

export function uploadRates(r: UploadResults | null) {
  return {
    engagementRate: r ? ratio(r.engagedSessions, r.sessions) : null,
    keyEventRate: r ? ratio(r.keyEvents, r.sessions) : null,
  };
}

// The line under a score: what it's built from, or why there's none.
export function scoreNote(item: MediaItem): string {
  const s = item.score;
  const others = s.peers - 1;
  if (item.kind === "google") {
    const where = item.placement ? PLACEMENT_LABEL[item.placement] : "Google Ads";
    const what = item.role === "logo" ? "logos" : "images";
    switch (s.reason) {
      case "ok":
        return `Compares its ${s.used.length > 1 ? "click-through and conversion rates" : "click-through rate"} in ${where} with the account's ${others} other ${what} there (1,000+ impressions in these dates). 50 is their average; higher is better.${s.used.length > 1 ? "" : " No conversions to compare."}`;
      case "low_volume":
        return `Not enough data yet: a score needs 1,000 impressions in ${where} in these dates.`;
      case "few_peers":
        return `Not enough ${what} to compare: a score needs 3 ${what} with 1,000+ impressions in ${where} in these dates.`;
      case "no_signal":
        return "No clicks to compare yet.";
      default:
        if (item.placement === "display") return "Google doesn't report results per image in Responsive Display ads.";
        return "No results in these dates.";
    }
  }
  const channel = CHANNEL_LABEL[item.channel];
  switch (s.reason) {
    case "ok":
      return `Compares its ${s.used.length > 1 ? "key event and engagement rates" : s.used[0] === 0 ? "key event rate" : "engagement rate"} with ${others} other ${channel} uploads (100+ GA4 sessions in these dates). 50 is their average; higher is better.`;
    case "low_volume":
      return `Not enough data yet: a score needs 100 GA4 sessions from links tagged utm_content=${item.utmContent}.`;
    case "few_peers":
      return `Not enough ${channel} uploads to compare: a score needs 3 with 100+ sessions in these dates.`;
    case "no_signal":
      return "No engaged sessions or key events to compare yet.";
    default:
      return item.results
        ? `No GA4 sessions from links tagged utm_content=${item.utmContent} in these dates.`
        : "GA4 results aren't available, so there's no score.";
  }
}

// Google Ads' image host, the only one the app's image optimizer takes (see
// next.config.ts) and the only one the server fetches Google images from.
export function isGoogleImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.search || u.port || u.username || u.password) return false;
    return u.hostname === "tpc.googlesyndication.com" && u.pathname.startsWith("/simgad/");
  } catch {
    return false;
  }
}

// "1.91:1", "1:1", "4:5", ... or the ratio itself.
export function aspectLabel(width: number | null, height: number | null): string | null {
  if (!width || !height) return null;
  const r = width / height;
  const known: [number, string][] = [
    [1.91, "1.91:1"],
    [1, "1:1"],
    [0.8, "4:5"],
    [0.5625, "9:16"],
    [16 / 9, "16:9"],
    [4, "4:1"],
    [1.5, "3:2"],
    [2 / 3, "2:3"],
    [4 / 3, "4:3"],
    [0.75, "3:4"],
  ];
  for (const [value, label] of known) if (Math.abs(r - value) / value < 0.02) return label;
  // Two decimals at most, without trailing zeros: 3:1, not 3.00:1.
  return r >= 1 ? `${Number(r.toFixed(2))}:1` : `1:${Number((1 / r).toFixed(2))}`;
}

export function formatBytes(n: number | null): string {
  if (!n || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------- Filters and sorting ----------

export type MediaFilters = {
  query: string;
  source: "" | "google" | "upload";
  channel: "" | UploadChannel;
  status: "" | MediaStatus;
  // A Google Ads customer ID: only that account's images (uploads stay).
  account: string;
};

export function filterMedia(items: MediaItem[], f: MediaFilters): MediaItem[] {
  const q = f.query.trim().toLowerCase();
  return items.filter((item) => {
    if (f.source && item.kind !== f.source) return false;
    if (f.channel && mediaChannel(item) !== f.channel) return false;
    if (f.status && item.status !== f.status) return false;
    if (f.account && item.kind === "google" && item.customerId !== f.account) return false;
    if (!q) return true;
    const text =
      item.kind === "google"
        ? [item.name, item.assetId, ...item.uses.map((u) => u.campaignName ?? ""), ...item.links.map((l) => `${l.campaignName ?? ""} ${l.groupName ?? ""}`)]
        : [item.name, item.utmContent, item.campaign ?? ""];
    return text.join(" ").toLowerCase().includes(q);
  });
}

export type MediaSort = "score" | "newest" | "name";

const volumeOf = (item: MediaItem) => (item.kind === "google" ? item.totals.impressions : (item.results?.sessions ?? 0));
const addedAt = (item: MediaItem) => Date.parse((item.kind === "google" ? item.firstSeenAt : item.uploadedAt) ?? "") || 0;

// Score: scored items first (highest first), then the rest by impressions or
// sessions. Newest: uploads by upload time, Google images by when the app
// first saw them, then the newest asset ID. Name: A to Z.
export function sortMedia(items: MediaItem[], sort: MediaSort): MediaItem[] {
  const byName = (a: MediaItem, b: MediaItem) => a.name.localeCompare(b.name);
  // Asset IDs are numeric strings: the longer, or the later at the same length, is newer.
  const assetOrder = (a: MediaItem, b: MediaItem) =>
    a.kind === "google" && b.kind === "google" ? b.assetId.length - a.assetId.length || b.assetId.localeCompare(a.assetId) : 0;
  const list = [...items];
  if (sort === "name") return list.sort(byName);
  if (sort === "newest") return list.sort((a, b) => addedAt(b) - addedAt(a) || assetOrder(a, b) || byName(a, b));
  return list.sort((a, b) => {
    const sa = a.score.value;
    const sb = b.score.value;
    if (sa !== null || sb !== null) {
      if (sa === null) return 1;
      if (sb === null) return -1;
      if (sb !== sa) return sb - sa;
    }
    return volumeOf(b) - volumeOf(a) || byName(a, b);
  });
}

// ---------- CSV ----------

const csvNum = (v: number | null, digits = 2) => (v === null ? "" : String(Number(v.toFixed(digits))));
const csvPct = (v: number | null) => (v === null ? "" : `${(v * 100).toFixed(2)}%`);

export function mediaCsvRows(
  items: MediaItem[],
  account: (customerId: string) => { name: string; currency: string | null }
): Record<string, string>[] {
  return items.map((item) => {
    const base = {
      Source: item.kind === "google" ? "Google Ads" : "Uploaded",
      Name: item.name,
      Channel: CHANNEL_LABEL[mediaChannel(item)],
      Status: STATUS_LABEL[item.status],
      Width: item.width ? String(item.width) : "",
      Height: item.height ? String(item.height) : "",
      Score: item.score.value === null ? "" : String(item.score.value),
    };
    if (item.kind === "google") {
      const r = imageRates(item.totals);
      const acct = account(item.customerId);
      return {
        ...base,
        Account: acct.name,
        Placement: item.placement ? PLACEMENT_LABEL[item.placement] : "",
        Impressions: String(item.totals.impressions),
        Clicks: String(item.totals.clicks),
        CTR: csvPct(r.ctr),
        Conversions: csvNum(item.totals.conversions),
        "Conversion rate": csvPct(r.conversionRate),
        Cost: csvNum(r.cost),
        "Cost per conversion": csvNum(r.costPerConversion),
        Currency: acct.currency ?? "",
        Sessions: "",
        "Engagement rate": "",
        "Key events": "",
        "Key event rate": "",
        utm_content: "",
        "Asset ID": item.assetId,
      };
    }
    const r = uploadRates(item.results);
    return {
      ...base,
      Account: "",
      Placement: "",
      Impressions: "",
      Clicks: "",
      CTR: "",
      Conversions: "",
      "Conversion rate": "",
      Cost: "",
      "Cost per conversion": "",
      Currency: "",
      Sessions: item.results ? String(item.results.sessions) : "",
      "Engagement rate": csvPct(r.engagementRate),
      "Key events": item.results ? csvNum(item.results.keyEvents) : "",
      "Key event rate": csvPct(r.keyEventRate),
      utm_content: item.utmContent,
      "Asset ID": "",
    };
  });
}
