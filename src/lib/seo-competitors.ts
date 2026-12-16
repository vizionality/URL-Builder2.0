// Who ranks on Google for a client's top Search Console queries (SEO tab, Home
// services clients): the queries, each one's organic results from SearchApi
// (engine google), where the client's own site shows, and the sites that show
// most often. Pure, unit-tested.
import { cleanDomain } from "@/lib/competitor-ads";
import { cleanPhrase } from "@/lib/competitor-suggest";

export const SEO_QUERIES = 5;
export const TOP_RESULTS = 10;

type Row = { keys?: string[]; clicks: number; impressions: number; position: number };

// The client's top non-brand queries by clicks, then impressions.
export function topQueries(rows: Row[], brand: string[], max = SEO_QUERIES): { query: string; clicks: number; impressions: number; position: number }[] {
  const out: { query: string; clicks: number; impressions: number; position: number }[] = [];
  const sorted = [...rows].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  for (const r of sorted) {
    const q = cleanPhrase(r.keys?.[0]);
    if (!q || out.some((o) => o.query === q)) continue;
    if (brand.some((b) => q.replace(/[^a-z0-9]/g, "").includes(b))) continue;
    out.push({ query: q, clicks: r.clicks, impressions: r.impressions, position: r.position });
    if (out.length >= max) break;
  }
  return out;
}

export type SerpResult = { position: number; domain: string; title: string; link: string };
export type QueryRanking = {
  query: string;
  // Search Console's average position over the last 28 days.
  gscPosition: number | null;
  // Where the client's site shows in this read (first page only), or null.
  yourPosition: number | null;
  results: SerpResult[];
};

const sameSite = (domain: string, own: string) => domain === own || domain.endsWith(`.${own}`);

// One query's organic results (SearchApi `organic_results[]`).
export function rankingFor(query: string, gscPosition: number | null, organic: unknown, ownDomain: string | null): QueryRanking {
  const own = ownDomain ? cleanDomain(ownDomain) : null;
  const results: SerpResult[] = [];
  for (const raw of Array.isArray(organic) ? organic : []) {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const domain = cleanDomain(r.domain) ?? cleanDomain(r.link);
    const link = typeof r.link === "string" && /^https?:\/\//i.test(r.link) ? r.link.slice(0, 500) : "";
    if (!domain) continue;
    results.push({
      position: typeof r.position === "number" ? r.position : results.length + 1,
      domain,
      title: typeof r.title === "string" ? r.title.slice(0, 200) : "",
      link,
    });
    if (results.length >= TOP_RESULTS) break;
  }
  const mine = own ? results.find((r) => sameSite(r.domain, own)) : undefined;
  return { query, gscPosition, yourPosition: mine?.position ?? null, results };
}

export type Rival = { domain: string; queries: number; bestPosition: number; averagePosition: number };

// The sites that show on the most of the client's queries (the client's own
// left out), best average position first among ties.
export function rivals(rankings: QueryRanking[], ownDomain: string | null, max = 10): Rival[] {
  const own = ownDomain ? cleanDomain(ownDomain) : null;
  const by = new Map<string, { positions: number[] }>();
  for (const q of rankings) {
    const seen = new Set<string>();
    for (const r of q.results) {
      if ((own && sameSite(r.domain, own)) || seen.has(r.domain)) continue;
      seen.add(r.domain);
      (by.get(r.domain) ?? by.set(r.domain, { positions: [] }).get(r.domain)!).positions.push(r.position);
    }
  }
  return [...by.entries()]
    .map(([domain, v]) => ({
      domain,
      queries: v.positions.length,
      bestPosition: Math.min(...v.positions),
      averagePosition: Math.round((v.positions.reduce((a, b) => a + b, 0) / v.positions.length) * 10) / 10,
    }))
    .sort((a, b) => b.queries - a.queries || a.averagePosition - b.averagePosition || a.domain.localeCompare(b.domain))
    .slice(0, max);
}
