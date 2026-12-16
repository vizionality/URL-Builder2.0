// Suggest competitors: the search phrases a client's customers use (its own
// Google Ads search terms, or Claude's from its website when there are none),
// then the businesses whose Google ads show on those searches. Pure, unit-tested.
import { firstJsonObject } from "@/lib/ai-chart";
import { cleanDomain } from "@/lib/competitor-ads";

export const MAX_PHRASES = 5;
export const MAX_PHRASE_CHARS = 80;
export const MAX_AREA_CHARS = 80;

// Words that mark a search as one for the client itself (its brand).
export function brandWords(name: string, domain: string | null): string[] {
  const out = new Set<string>();
  const root = domain ? (cleanDomain(domain) ?? "").split(".")[0] : "";
  if (root.length >= 4) out.add(root);
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.join("").length >= 4) out.add(words.join(""));
  const first = words.find((w) => w.length >= 4);
  if (first) out.add(first);
  return [...out];
}

export function cleanPhrase(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim().toLowerCase();
  return s.length >= 3 && s.length <= MAX_PHRASE_CHARS ? s : null;
}

// The client's top non-brand search terms: clicks plus 5 per conversion,
// two words or more first.
export function seedPhrases(
  rows: { search_term: string; clicks: number | string | null; conversions: number | string | null }[],
  brand: string[],
  max = MAX_PHRASES
): string[] {
  const score = new Map<string, number>();
  for (const r of rows) {
    const t = cleanPhrase(r.search_term);
    if (!t) continue;
    const flat = t.replace(/[^a-z0-9]/g, "");
    if (brand.some((b) => flat.includes(b))) continue;
    score.set(t, (score.get(t) ?? 0) + (Number(r.clicks) || 0) + 5 * (Number(r.conversions) || 0));
  }
  return [...score.entries()]
    .filter(([, s]) => s > 0)
    .sort((a, b) => Number(b[0].includes(" ")) - Number(a[0].includes(" ")) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([t]) => t);
}

// The homepage's title and meta description, read in one pass (indexOf, no
// pattern that runs back over the page).
export function pageSummary(html: string): string {
  const page = html.slice(0, 300_000);
  const lower = page.toLowerCase();
  const parts: string[] = [];
  const t = lower.indexOf("<title");
  if (t >= 0) {
    const open = lower.indexOf(">", t);
    const close = open >= 0 ? lower.indexOf("</title", open) : -1;
    if (close > open) parts.push(page.slice(open + 1, close));
  }
  let at = 0;
  while (parts.length < 2) {
    const m = lower.indexOf("<meta", at);
    if (m < 0) break;
    const end = lower.indexOf(">", m);
    if (end < 0) break;
    const tag = lower.slice(m, end);
    if (/name\s*=\s*["']?(description|og:description)/.test(tag) || /property\s*=\s*["']og:description/.test(tag)) {
      const c = tag.indexOf("content");
      const q = c >= 0 ? tag.slice(c).search(/["']/) : -1;
      if (q >= 0) {
        const start = c + q;
        const quote = tag[start];
        const stop = tag.indexOf(quote, start + 1);
        if (stop > start) parts.push(page.slice(m + start + 1, m + stop));
      }
    }
    at = end + 1;
  }
  return parts
    .map((p) => p.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" | ")
    .slice(0, 600);
}

export const PHRASES_SYSTEM =
  "You suggest what a business's customers type into Google when looking for what it sells. " +
  `Reply with one JSON object only: {"phrases": [up to ${MAX_PHRASES} short searches]}. ` +
  "Each is 2 to 6 words, lower case, the kind of search a competitor would advertise on: the product or service, " +
  "with the place when the business is local (for example \"patio furniture providence\"). " +
  "Never the business's own name. No other text.";

export function phrasesPrompt(p: { name: string; domain: string | null; sector: string | null; summary: string }): string {
  return [
    `<business>`,
    `Name: ${p.name.slice(0, 120)}`,
    p.domain ? `Website: ${p.domain}` : "",
    p.sector ? `Sector: ${p.sector}` : "",
    p.summary ? `Homepage: ${p.summary}` : "",
    `</business>`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function phrasesAnswer(text: string, brand: string[]): string[] {
  const o = firstJsonObject(text);
  const list = Array.isArray(o?.phrases) ? o.phrases : [];
  const out: string[] = [];
  for (const v of list) {
    const p = cleanPhrase(v);
    if (!p || out.includes(p) || brand.some((b) => p.replace(/[^a-z0-9]/g, "").includes(b))) continue;
    out.push(p);
    if (out.length >= MAX_PHRASES) break;
  }
  return out;
}

export type Advertiser = { domain: string; name: string; count: number; phrases: string[]; title: string };

// The advertisers in Google's results (SearchApi engine google, `ads[]`): each
// website once, with the searches it showed on; the client's own site and the
// ones already followed left out. Most searches first.
export function advertisersFrom(results: { phrase: string; ads: unknown }[], exclude: string[]): Advertiser[] {
  const skip = new Set(exclude.map((d) => cleanDomain(d)).filter((d): d is string => Boolean(d)));
  const by = new Map<string, Advertiser & { best: number }>();
  for (const r of results) {
    const ads = Array.isArray(r.ads) ? r.ads : [];
    ads.forEach((raw, i) => {
      const a = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      const domain = cleanDomain(a.domain) ?? cleanDomain(a.displayed_link) ?? cleanDomain(a.link);
      if (!domain || skip.has(domain) || [...skip].some((s) => domain.endsWith(`.${s}`))) return;
      const cur = by.get(domain) ?? {
        domain,
        name: typeof a.source === "string" && a.source.trim() ? a.source.trim().slice(0, 120) : domain,
        count: 0,
        phrases: [],
        title: typeof a.title === "string" ? a.title.slice(0, 200) : "",
        best: i,
      };
      if (!cur.phrases.includes(r.phrase)) {
        cur.phrases.push(r.phrase);
        cur.count += 1;
      }
      cur.best = Math.min(cur.best, i);
      by.set(domain, cur);
    });
  }
  return [...by.values()]
    .sort((a, b) => b.count - a.count || a.best - b.best || a.domain.localeCompare(b.domain))
    .slice(0, 15)
    .map((a) => ({ domain: a.domain, name: a.name, count: a.count, phrases: a.phrases, title: a.title }));
}

// The areas a client's campaigns target, for Suggest competitors' area: each
// enabled campaign's location targets (radius targets have no place name, so
// they're left out), named as Google names them ("Providence,Rhode Island,United
// States"), which is also how SearchApi takes a location.
const GEO = /^geoTargetConstants\/[0-9]{1,15}$/;
export const MAX_AREA_IDS = 100;
export const AREAS_QUERY =
  "SELECT campaign.id, campaign_criterion.location.geo_target_constant, campaign.status, campaign_criterion.status, " +
  "campaign_criterion.type, campaign_criterion.negative FROM campaign_criterion WHERE campaign.status = 'ENABLED' AND " +
  "campaign_criterion.status != 'REMOVED' AND campaign_criterion.type = 'LOCATION' AND campaign_criterion.negative = FALSE";

type Row = Record<string, unknown>;
const o = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});

// Location ids and how many campaigns target each, most first.
export function areaTargets(rows: Row[]): { geo: string; campaigns: number }[] {
  const by = new Map<string, Set<string>>();
  for (const r of rows) {
    const geo = o(o(o(r).campaignCriterion).location).geoTargetConstant;
    const campaign = String(o(o(r).campaign).id ?? "");
    if (typeof geo !== "string" || !GEO.test(geo)) continue;
    (by.get(geo) ?? by.set(geo, new Set()).get(geo)!).add(campaign);
  }
  return [...by.entries()].map(([geo, c]) => ({ geo, campaigns: c.size })).sort((a, b) => b.campaigns - a.campaigns || a.geo.localeCompare(b.geo)).slice(0, MAX_AREA_IDS);
}

export function geoNamesQuery(geos: string[]): string | null {
  const ids = geos.filter((g) => GEO.test(g));
  if (!ids.length) return null;
  return (
    "SELECT geo_target_constant.resource_name, geo_target_constant.canonical_name, geo_target_constant.target_type " +
    `FROM geo_target_constant WHERE geo_target_constant.resource_name IN (${ids.map((g) => `'${g}'`).join(", ")})`
  );
}

export type CampaignArea = { name: string; type: string; campaigns: number };

// Places a local search reads best in first: cities and regions, then postal
// codes, then states, then countries (too broad).
const AREA_RANK: Record<string, number> = { "Postal Code": 1, State: 2, Province: 2, Country: 3 };
export function sortAreas<T extends CampaignArea>(areas: T[]): T[] {
  return [...areas].sort(
    (a, b) => (AREA_RANK[a.type] ?? 0) - (AREA_RANK[b.type] ?? 0) || b.campaigns - a.campaigns || a.name.localeCompare(b.name)
  );
}

// Each targeted place by name; countries last (too broad for a local search).
export function campaignAreas(targets: { geo: string; campaigns: number }[], geoRows: Row[]): CampaignArea[] {
  const names = new Map<string, { name: string; type: string }>();
  for (const r of geoRows) {
    const g = o(o(r).geoTargetConstant);
    if (typeof g.resourceName === "string" && typeof g.canonicalName === "string" && g.canonicalName.trim()) {
      names.set(g.resourceName, { name: g.canonicalName.trim().slice(0, 120), type: typeof g.targetType === "string" ? g.targetType : "" });
    }
  }
  const by = new Map<string, CampaignArea>();
  for (const t of targets) {
    const n = names.get(t.geo);
    if (!n) continue;
    const cur = by.get(n.name) ?? { name: n.name, type: n.type, campaigns: 0 };
    cur.campaigns += t.campaigns;
    by.set(n.name, cur);
  }
  return sortAreas([...by.values()]);
}
