// Where a Home services client shows on Google Maps for its top searches, in
// an area, against the businesses around it: SearchApi engine google_maps,
// `local_results[]`. Pure, unit-tested.
import { cleanDomain } from "@/lib/competitor-ads";

export const LOCAL_TOP = 5;

export type Place = { position: number; title: string; rating: number | null; reviews: number | null; domain: string | null; mine: boolean };
export type LocalRanking = { query: string; yourPosition: number | null; you: Place | null; top: Place[] };

// The words of a business name, for matching a place without a website.
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((w) => w.length >= 3);

// The Maps search: the query with the place ("pellet stove worcester massachusetts").
export function mapsQuery(query: string, area: string): string {
  const place = area.replace(/,\s*United States$/i, "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  return `${query} ${place}`.trim().slice(0, 160);
}

export function localRanking(query: string, results: unknown, client: { name: string; domain: string | null }, max = 20): LocalRanking {
  const own = client.domain ? cleanDomain(client.domain) : null;
  const nameWords = words(client.name);
  const places: Place[] = [];
  for (const raw of Array.isArray(results) ? results.slice(0, max) : []) {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const title = typeof r.title === "string" ? r.title.slice(0, 160) : "";
    if (!title) continue;
    const domain = cleanDomain(r.website) ?? cleanDomain(r.domain);
    const byDomain = Boolean(own && domain && (domain === own || domain.endsWith(`.${own}`)));
    const t = words(title);
    const byName = !own || !domain ? nameWords.length > 0 && nameWords.every((w) => t.includes(w)) : false;
    places.push({
      position: typeof r.position === "number" ? r.position : places.length + 1,
      title,
      rating: typeof r.rating === "number" ? r.rating : null,
      reviews: typeof r.reviews === "number" ? r.reviews : null,
      domain,
      mine: byDomain || byName,
    });
  }
  const you = places.find((p) => p.mine) ?? null;
  return { query, yourPosition: you?.position ?? null, you, top: places.slice(0, LOCAL_TOP) };
}

export type LocalSummary = { searches: number; found: number; bestPosition: number | null; rating: number | null; reviews: number | null };

export function localSummary(rankings: LocalRanking[]): LocalSummary {
  const found = rankings.filter((r) => r.you);
  const best = found.map((r) => r.yourPosition!).sort((a, b) => a - b)[0] ?? null;
  const you = found[0]?.you ?? null;
  return { searches: rankings.length, found: found.length, bestPosition: best, rating: you?.rating ?? null, reviews: you?.reviews ?? null };
}
