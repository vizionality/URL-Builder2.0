// Competitor Ads: a competitor's ads from the Meta Ad Library and the Google Ads
// Transparency Center (read through SearchApi), made compact for storage and
// summed up for the page. Pure, unit-tested. The libraries show no spend or
// results for ordinary ads: an ad that has run a long time is only a sign it works.

export type AdPlatform = "meta" | "google";
export type CompetitorAd = {
  platform: AdPlatform;
  id: string;
  // YYYY-MM-DD: first shown, and last shown (Meta gives a recently stopped ad's
  // end date; an active ad's end date is the day it was last seen).
  start: string | null;
  last: string | null;
  days: number | null;
  active: boolean;
  // "image", "video", "carousel", "text", ... in lower case.
  format: string;
  // Meta: where it runs (facebook, instagram, ...).
  placements: string[];
  text: string;
  title: string;
  cta: string;
  link: string;
  image: string;
  // The ad in its library.
  url: string;
};

// An ad running this long is called long-running (a sign it works); one first
// shown this recently is a new launch.
export const LONG_RUNNING_DAYS = 90;
export const NEW_DAYS = 14;
// Per refresh: Meta pages of ads (each about 30), and Google ads (one page, up to 100).
export const META_PAGES = 3;
export const GOOGLE_NUM = 100;
export const MAX_ADS = 300;

const META_ID = /^[0-9]{1,30}$/;
const GOOGLE_ID = /^AR[0-9]{5,30}$/;
const DOMAIN = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const isMetaPageId = (v: unknown): v is string => typeof v === "string" && META_ID.test(v);
export const isGoogleAdvertiserId = (v: unknown): v is string => typeof v === "string" && GOOGLE_ID.test(v);

// "https://www.Example.com/shop" -> "example.com"; null when it isn't a domain.
export function cleanDomain(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let s = v.trim().toLowerCase();
  if (!s || s.length > 300) return null;
  s = s.replace(/^[a-z]+:\/\//, "");
  const cut = s.search(/[/?#:]/);
  if (cut >= 0) s = s.slice(0, cut);
  if (s.startsWith("www.")) s = s.slice(4);
  return DOMAIN.test(s) ? s : null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const httpUrl = (v: unknown) => {
  const s = str(v, 2000);
  return /^https?:\/\//i.test(s) ? s : "";
};
const day = (v: unknown) => {
  const s = str(v, 40);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
const DAY_MS = 86_400_000;
const daysFrom = (start: string | null, end: string | null) =>
  start && end ? Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1) : null;

// One Meta Ad Library ad (SearchApi engine meta_ad_library, `ads[]`).
export function metaAd(raw: unknown, today: string): CompetitorAd | null {
  const a = obj(raw);
  const id = str(a.ad_archive_id, 40);
  if (!/^[0-9]+$/.test(id)) return null;
  const snap = obj(a.snapshot);
  const card = obj(arr(snap.cards)[0]);
  const active = a.is_active === true;
  const start = day(a.start_date);
  const end = day(a.end_date);
  const last = active ? (end && end > today ? today : (end ?? today)) : end;
  const video = obj(arr(snap.videos)[0]);
  const image = obj(arr(snap.images)[0]);
  const fmt = str(snap.display_format, 30).toLowerCase();
  return {
    platform: "meta",
    id,
    start,
    last,
    days: daysFrom(start, last),
    active,
    format: fmt === "dpa" || fmt === "dco" ? "catalog" : fmt || (arr(snap.videos).length ? "video" : "image"),
    placements: arr(a.publisher_platform).map((p) => str(p, 30).toLowerCase()).filter(Boolean).slice(0, 8),
    text: str(obj(snap.body).text, 1000) || str(card.body, 1000),
    title: /\{\{/.test(str(snap.title)) ? str(card.title, 200) : str(snap.title, 200) || str(card.title, 200),
    cta: str(snap.cta_text, 40) || str(card.cta_text, 40),
    link: httpUrl(snap.link_url) || httpUrl(card.link_url),
    image:
      httpUrl(image.resized_image_url) || httpUrl(image.original_image_url) ||
      httpUrl(video.video_preview_image_url) ||
      httpUrl(card.resized_image_url) || httpUrl(card.original_image_url) || httpUrl(card.video_preview_image_url),
    url: `https://www.facebook.com/ads/library/?id=${id}`,
  };
}

// One Google Ads Transparency Center creative (engine google_ads_transparency_center, `ad_creatives[]`).
export function googleAd(raw: unknown, today: string): CompetitorAd | null {
  const a = obj(raw);
  const id = str(a.id, 40);
  if (!/^CR[0-9]+$/.test(id)) return null;
  const start = day(a.first_shown_datetime);
  const last = day(a.last_shown_datetime);
  const shown = typeof a.total_days_shown === "number" && a.total_days_shown > 0 ? Math.round(a.total_days_shown) : null;
  const advertiser = str(obj(a.advertiser).id, 40);
  return {
    platform: "google",
    id,
    start,
    last,
    days: shown ?? daysFrom(start, last),
    // Shown in the last 3 days counts as still running.
    active: last != null && Date.parse(today) - Date.parse(last) <= 3 * DAY_MS,
    format: str(a.format, 20).toLowerCase() || "unknown",
    placements: [],
    text: "",
    title: str(a.target_domain, 200),
    cta: "",
    link: "",
    image: httpUrl(a.image) || httpUrl(obj(a.image).link),
    url: httpUrl(a.details_link) || (isGoogleAdvertiserId(advertiser) ? `https://adstransparency.google.com/advertiser/${advertiser}/creative/${id}` : ""),
  };
}

// New launches: ads in this read that the read before didn't have and that
// started no earlier than 2 days before it (so an ad that only moved into the
// pages read isn't called new). None on a first read.
export function newLaunches(before: CompetitorAd[] | null, beforeAt: string | null, now: CompetitorAd[]): CompetitorAd[] {
  if (!before || !beforeAt) return [];
  const had = new Set(before.map((a) => `${a.platform}:${a.id}`));
  const from = new Date(Date.parse(beforeAt) - 2 * DAY_MS).toISOString().slice(0, 10);
  return now.filter((a) => !had.has(`${a.platform}:${a.id}`) && a.start != null && a.start >= from).slice(0, 50);
}

// Newest first, each ad once, at most MAX_ADS.
export function mergeAds(ads: (CompetitorAd | null)[]): CompetitorAd[] {
  const seen = new Set<string>();
  const out: CompetitorAd[] = [];
  for (const a of ads) {
    if (!a || seen.has(`${a.platform}:${a.id}`)) continue;
    seen.add(`${a.platform}:${a.id}`);
    out.push(a);
  }
  return out.sort((x, y) => (y.start ?? "").localeCompare(x.start ?? "")).slice(0, MAX_ADS);
}

export const isLongRunning = (a: CompetitorAd) => a.active && (a.days ?? 0) >= LONG_RUNNING_DAYS;
export const isNew = (a: CompetitorAd, today: string) =>
  a.start != null && Date.parse(today) - Date.parse(a.start) < NEW_DAYS * DAY_MS;

const META_PLACEMENTS = ["facebook", "instagram", "messenger", "audience_network", "threads"];
const META_FORMATS = ["image", "video", "carousel"];
const GOOGLE_FORMATS = ["text", "image", "video"];
const NAMES: Record<string, string> = { audience_network: "Audience Network", facebook: "Facebook", instagram: "Instagram", messenger: "Messenger", threads: "Threads" };
const nameOf = (s: string) => NAMES[s] ?? s.charAt(0).toUpperCase() + s.slice(1);

export type AdSummary = {
  total: number;
  active: number;
  longRunning: number;
  fresh: number;
  byPlatform: Record<AdPlatform, number>;
  // What the competitor runs, and what it leaves out, per library it was read from.
  formats: { platform: AdPlatform; format: string; count: number }[];
  skips: string[];
};

export function summarize(ads: CompetitorAd[], today: string, read: AdPlatform[]): AdSummary {
  const formats = new Map<string, { platform: AdPlatform; format: string; count: number }>();
  for (const a of ads) {
    const k = `${a.platform}:${a.format}`;
    const f = formats.get(k) ?? { platform: a.platform, format: a.format, count: 0 };
    f.count += 1;
    formats.set(k, f);
  }
  const skips: string[] = [];
  const meta = ads.filter((a) => a.platform === "meta");
  const google = ads.filter((a) => a.platform === "google");
  if (read.includes("meta") && meta.length) {
    const used = new Set(meta.flatMap((a) => a.placements));
    const missing = META_PLACEMENTS.filter((p) => p !== "audience_network" && !used.has(p));
    if (missing.length) skips.push(`Meta: no ads on ${missing.map(nameOf).join(", ")}`);
    const f = META_FORMATS.filter((x) => !meta.some((a) => a.format === x));
    if (f.length) skips.push(`Meta: no ${f.join(" or ")} ads`);
  }
  if (read.includes("google") && google.length) {
    const f = GOOGLE_FORMATS.filter((x) => !google.some((a) => a.format === x));
    if (f.length) skips.push(`Google: no ${f.join(" or ")} ads`);
  }
  for (const p of read) if (!ads.some((a) => a.platform === p)) skips.push(`${p === "meta" ? "Meta" : "Google"}: no active ads found`);
  return {
    total: ads.length,
    active: ads.filter((a) => a.active).length,
    longRunning: ads.filter(isLongRunning).length,
    fresh: ads.filter((a) => isNew(a, today)).length,
    byPlatform: { meta: meta.length, google: google.length },
    formats: [...formats.values()].sort((a, b) => b.count - a.count),
    skips,
  };
}

// Export: one row per ad.
export function adsCsv(competitor: string, ads: CompetitorAd[], today: string): Record<string, string>[] {
  return ads.map((a) => ({
    Competitor: competitor,
    Library: a.platform === "meta" ? "Meta" : "Google",
    "Ad ID": a.id,
    Format: a.format,
    "Runs on": a.placements.map(nameOf).join(", "),
    "First shown": a.start ?? "",
    "Last shown": a.last ?? "",
    Days: a.days == null ? "" : String(a.days),
    Active: a.active ? "Yes" : "No",
    "Long-running": isLongRunning(a) ? "Yes" : "No",
    New: isNew(a, today) ? "Yes" : "No",
    Headline: a.title,
    Text: a.text,
    "Call to action": a.cta,
    "Landing page": a.link,
    "Library link": a.url,
  }));
}
