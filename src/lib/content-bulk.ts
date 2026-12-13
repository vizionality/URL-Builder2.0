// Content and the Bulk Builder: a Bulk row's "Draft a post" (Content opens
// with the row's link and campaign filled in), and what Content's Link and
// Campaign fields suggest from the Bulk Builder. Pure, unit-tested.
import { PLATFORM_IDS, PLATFORMS, checkLink, cleanCampaign, isPlatform, type Platform } from "@/lib/content";
import type { BulkProject, BulkRow, UtmOptions } from "@/lib/types";

// The most links and campaigns suggested.
export const MAX_LINK_SUGGESTIONS = 100;
export const MAX_CAMPAIGN_SUGGESTIONS = 300;

// A query string's name as browsers read it ("+" is a space).
function paramName(s: string): string {
  const spaced = s.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

// The page's link without its UTM tags (utm_source, utm_term, utm_id, ...),
// keeping its other parameters and #fragment: Content tags it again for each
// post.
export function plainLink(url: string): string {
  const s = url.trim();
  const hash = s.indexOf("#");
  const fragment = hash < 0 ? "" : s.slice(hash);
  const main = hash < 0 ? s : s.slice(0, hash);
  const q = main.indexOf("?");
  if (q < 0) return s;
  const kept = main
    .slice(q + 1)
    .split("&")
    .filter((p) => p && !/^utm_/i.test(paramName(p.split("=")[0]).trim()));
  return main.slice(0, q) + (kept.length ? `?${kept.join("&")}` : "") + fragment;
}

// The page a post can link to from a Bulk row's website URL (or a link typed
// elsewhere): without UTM tags, and only a link Content takes. Null otherwise.
export function postLinkFor(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const check = checkLink(plainLink(url));
  return check.ok ? check.url : null;
}

// LinkedIn or Facebook, when a row's UTM Source is that platform's.
function platformFor(source: string): Platform | null {
  const s = source.trim().toLowerCase();
  return PLATFORM_IDS.find((p) => PLATFORMS[p].utmSource === s) ?? null;
}

// What Content's composer starts with when it opens from a Bulk row.
export type DraftPrefill = { link: string; campaign: string; platform: Platform | null };

// The URL parameters the prefill uses, removed once Content has read them.
export const PREFILL_PARAMS = ["link", "campaign", "platform"] as const;

// The query that opens Content from a Bulk row (link=&campaign=&platform=),
// or null when the row has no website URL a post can link to. The platform
// comes along when the row's source is linkedin or facebook.
export function draftPostQuery(row: Pick<BulkRow, "baseUrl" | "source" | "campaign">): string | null {
  const link = postLinkFor(row.baseUrl);
  if (!link) return null;
  const params = new URLSearchParams({ link });
  const campaign = cleanCampaign(row.campaign);
  if (campaign) params.set("campaign", campaign);
  const platform = platformFor(row.source);
  if (platform) params.set("platform", platform);
  return params.toString();
}

// The prefill in Content's URL, checked again (anyone can write such a link):
// a link Content takes, the campaign as Content would save it, and LinkedIn or
// Facebook. Null without a usable link.
export function readDraftPrefill(params: URLSearchParams): DraftPrefill | null {
  const link = postLinkFor(params.get("link") ?? "");
  if (!link) return null;
  const platform = params.get("platform");
  return { link, campaign: cleanCampaign(params.get("campaign") ?? ""), platform: isPlatform(platform) ? platform : null };
}

// ---------------------------------------------------------------------------
// Suggestions

type Dated = { value: string; at: number | null };

// The first of these times that reads, in milliseconds.
function when(...times: unknown[]): number | null {
  for (const s of times) {
    const t = typeof s === "string" && s ? Date.parse(s) : NaN;
    if (Number.isFinite(t)) return t;
  }
  return null;
}

// Each value once, the most recently used first; those never dated follow in
// the order given.
function recentFirst(entries: Dated[]): string[] {
  const latest = new Map<string, number | null>();
  for (const { value, at } of entries) {
    if (!value) continue;
    const prev = latest.get(value);
    if (prev === undefined || (at !== null && (prev === null || at > prev))) latest.set(value, at);
  }
  return [...latest]
    .map(([value, at], i) => ({ value, at, i }))
    .sort((a, b) => (a.at === b.at ? a.i - b.i : a.at === null ? 1 : b.at === null ? -1 : b.at - a.at))
    .map((x) => x.value);
}

export type ComposerSuggestions = { links: string[]; campaigns: string[] };

// What Content's Link and Campaign fields suggest. Links: the pages the
// client's Bulk Builder rows and earlier drafts link to (without UTM tags).
// Campaigns: the Bulk Builder's, as Content would save them, then UTM
// Options'. The most recently used first (a row's Posted date or when its
// link was built; a draft's posted or last saved time). The builder data is
// read as it comes (it's saved from the browser), skipping what doesn't read.
export function composerSuggestions(
  projects: BulkProject[],
  options: UtmOptions,
  drafts: { linkUrl: string | null; postedAt: string | null; updatedAt: string }[] = []
): ComposerSuggestions {
  const rows: Partial<BulkRow>[] = (Array.isArray(projects) ? projects : []).flatMap((p) =>
    Array.isArray(p?.rows) ? p.rows.filter((r) => r && typeof r === "object") : []
  );
  const links = recentFirst([
    ...rows.map((r) => ({ value: postLinkFor(r.baseUrl) ?? "", at: when(r.postedAt, r.builtAt) })),
    ...drafts.map((d) => ({ value: postLinkFor(d.linkUrl) ?? "", at: when(d.postedAt, d.updatedAt) })),
  ]).slice(0, MAX_LINK_SUGGESTIONS);
  const campaigns = recentFirst([
    ...rows.map((r) => ({ value: cleanCampaign(r.campaign), at: when(r.postedAt, r.builtAt) })),
    ...(Array.isArray(options?.campaigns) ? options.campaigns : []).map((c) => ({ value: cleanCampaign(c), at: null })),
  ]).slice(0, MAX_CAMPAIGN_SUGGESTIONS);
  return { links, campaigns };
}
