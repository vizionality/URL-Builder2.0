// Where a Home services client shows on Google Maps for its top searches, in
// an area, against the businesses around it: SearchApi engine google_maps,
// `local_results[]`. The client's own listing (picked once, by Google's place
// ID) and "How to move up": advice worked out from those results only. Pure,
// unit-tested.
import { cleanDomain } from "@/lib/competitor-ads";

export const LOCAL_TOP = 5;
export const LOCAL_GUIDE = "https://support.google.com/business/answer/7091";

export type Gps = { lat: number; lng: number };
export type Place = {
  position: number;
  title: string;
  rating: number | null;
  reviews: number | null;
  domain: string | null;
  mine: boolean;
  // Older reads have none of these.
  placeId?: string | null;
  type?: string | null;
  gps?: Gps | null;
};
export type LocalRanking = { query: string; yourPosition: number | null; you: Place | null; top: Place[] };

// The client's own Google listing, picked on the card.
export type Listing = {
  placeId: string;
  title: string;
  address: string;
  types: string[];
  rating: number | null;
  reviews: number | null;
  gps: Gps | null;
};

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown, max = 160) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;

// The words of a business name, for matching a place without a website.
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((w) => w.length >= 3);

function gpsOf(v: unknown): Gps | null {
  const g = obj(v);
  const lat = num(g.latitude);
  const lng = num(g.longitude);
  return lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

// ---------- The search ----------

const STATES = new Set(
  "al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy dc".split(" ")
);
const NEAR = /\b(near me|near my location|nearby|close to me|around me)\b/g;

// Whether a search already names a place: it ends in a state's code ("... new
// bedford ma") or has a word of the area's name in it.
export function namesPlace(query: string, area: string): boolean {
  // Without "near me" first: "me" is also Maine's code.
  const q = query.toLowerCase().replace(NEAR, " ").split(/\s+/).filter(Boolean);
  if (q.length > 1 && STATES.has(q[q.length - 1])) return true;
  const areaWords = words(area.replace(/,\s*United States$/i, "")).filter((w) => w.length >= 4 && w !== "county");
  return areaWords.some((w) => q.includes(w));
}

// The Maps search: "near me" taken out (Maps answers it from where the
// searcher is), and the area added unless the search already names a place.
export function mapsQuery(query: string, area: string): string {
  const base = query.toLowerCase().replace(NEAR, " ").replace(/\s+/g, " ").trim() || query.trim();
  const place = area.replace(/,\s*United States$/i, "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  return (namesPlace(query, area) || !place ? base : `${base} ${place}`).trim().slice(0, 160);
}

// ---------- Places ----------

export function listingFrom(raw: unknown): Listing | null {
  const r = obj(raw);
  const placeId = str(r.place_id, 300);
  const title = str(r.title);
  if (!PLACE_ID.test(placeId) || !title) return null;
  const types = (Array.isArray(r.types) ? r.types : [r.type]).map((t) => str(t, 80)).filter(Boolean).slice(0, 10);
  return { placeId, title, address: str(r.address, 200), types, rating: num(r.rating), reviews: num(r.reviews), gps: gpsOf(r.gps_coordinates) };
}

// A listing sent back from the browser: kept only with the right shape.
export function cleanListing(v: unknown): Listing | null {
  const r = obj(v);
  const g = obj(r.gps);
  return listingFrom({
    place_id: r.placeId,
    title: r.title,
    address: r.address,
    types: r.types,
    rating: r.rating,
    reviews: r.reviews,
    gps_coordinates: { latitude: g.lat, longitude: g.lng },
  });
}

export function localRanking(
  query: string,
  results: unknown,
  client: { name: string; domain: string | null; listing?: Listing | null },
  max = 20
): LocalRanking {
  const own = client.domain ? cleanDomain(client.domain) : null;
  const nameWords = words(client.name);
  const places: Place[] = [];
  for (const raw of Array.isArray(results) ? results.slice(0, max) : []) {
    const r = obj(raw);
    const title = str(r.title);
    if (!title) continue;
    const placeId = PLACE_ID.test(str(r.place_id, 300)) ? str(r.place_id, 300) : null;
    const domain = cleanDomain(r.website) ?? cleanDomain(r.domain);
    let mine: boolean;
    if (client.listing) {
      mine = placeId === client.listing.placeId;
    } else {
      const byDomain = Boolean(own && domain && (domain === own || domain.endsWith(`.${own}`)));
      const t = words(title);
      const byName = !own || !domain ? nameWords.length > 0 && nameWords.every((w) => t.includes(w)) : false;
      mine = byDomain || byName;
    }
    places.push({
      position: typeof r.position === "number" ? r.position : places.length + 1,
      title,
      rating: num(r.rating),
      reviews: num(r.reviews),
      domain,
      mine,
      placeId,
      type: str(r.type, 80) || null,
      gps: gpsOf(r.gps_coordinates),
    });
  }
  const you = places.find((p) => p.mine) ?? null;
  return { query, yourPosition: you?.position ?? null, you, top: places.slice(0, LOCAL_TOP) };
}

export type LocalSummary = { searches: number; found: number; bestPosition: number | null; rating: number | null; reviews: number | null };

export function localSummary(rankings: LocalRanking[], listing: Listing | null = null): LocalSummary {
  const found = rankings.filter((r) => r.you);
  const best = found.map((r) => r.yourPosition!).sort((a, b) => a - b)[0] ?? null;
  const you = found[0]?.you ?? null;
  return {
    searches: rankings.length,
    found: found.length,
    bestPosition: best,
    rating: you?.rating ?? listing?.rating ?? null,
    reviews: you?.reviews ?? listing?.reviews ?? null,
  };
}

// ---------- How to move up ----------

export type Advice = { id: "listing" | "missing" | "reviews" | "rating" | "category" | "distance" | "services"; title: string; detail: string };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
function miles(a: Gps, b: Gps): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}
// Words that name a service people search for, matched in the searches.
const SERVICE_WORDS = ["repair", "replacement", "installation", "install", "emergency", "commercial", "residential", "opener", "spring", "springs", "insulated", "maintenance", "cleaning", "inspection"];

// What to work on, from the read's results and the client's listing: only the
// items the numbers back, most useful first.
export function moveUpAdvice(rankings: LocalRanking[], listing: Listing | null, area: string | null): Advice[] {
  if (!rankings.length) return [];
  const out: Advice[] = [];
  if (!listing) {
    out.push({
      id: "listing",
      title: "Pick your Google listing",
      detail: "Find it once above so every read matches you by Google's own ID and the advice can compare your reviews, category and location.",
    });
  }
  const weak = rankings.filter((r) => !r.yourPosition || r.yourPosition > 3);
  const others = (r: LocalRanking, n: number) => r.top.filter((p) => !p.mine).slice(0, n);
  const top3 = new Map<string, Place>();
  for (const r of weak) for (const p of others(r, 3)) top3.set(p.placeId ?? p.title, p);
  const leaders = [...top3.values()];

  if (rankings.every((r) => !r.you)) {
    out.push({
      id: "missing",
      title: `You're not in the first 20 on any of the ${rankings.length} searches`,
      detail:
        "Check your Google Business Profile: verified, the primary category matches what people search for, the service area covers " +
        (area ? area.replace(/,\s*United States$/i, "").replace(/,/g, ", ") : "this area") +
        ", and the business name matches your signage and website.",
    });
  }

  const you = listing ?? rankings.find((r) => r.you)?.you ?? null;
  const reviewsMedian = median(leaders.map((p) => p.reviews).filter((v): v is number => v != null));
  const ratingMedian = median(leaders.map((p) => p.rating).filter((v): v is number => v != null));
  if (you && reviewsMedian != null && weak.length) {
    const have = you.reviews ?? 0;
    if (have < reviewsMedian * 0.6) {
      out.push({
        id: "reviews",
        title: `Get about ${fmt(reviewsMedian - have)} more reviews`,
        detail: `The businesses in the top 3 where you're not have a median of ${fmt(reviewsMedian)} reviews${ratingMedian != null ? ` at ${ratingMedian.toFixed(1)} stars` : ""}. You have ${fmt(have)}${you.rating != null ? ` at ${you.rating.toFixed(1)}` : ""}. Ask every finished job for a review, and reply to them.`,
      });
    }
  }
  if (you?.rating != null && ratingMedian != null && you.rating < ratingMedian - 0.2) {
    out.push({
      id: "rating",
      title: `Lift your rating toward ${ratingMedian.toFixed(1)}`,
      detail: `Yours is ${you.rating.toFixed(1)}; the businesses above you sit around ${ratingMedian.toFixed(1)}. Answer the low reviews and ask happy customers to post theirs.`,
    });
  }

  if (listing) {
    const counts = new Map<string, number>();
    for (const r of rankings) for (const p of others(r, LOCAL_TOP)) if (p.type) counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
    const [topType, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (topType && n && n >= 3 && !listing.types.some((t) => t.toLowerCase() === topType.toLowerCase())) {
      out.push({
        id: "category",
        title: `Add "${topType}" as a category`,
        detail: `Most businesses above you are listed as ${topType}${listing.types.length ? `; yours shows ${listing.types.slice(0, 3).join(", ")}` : ""}. Make it your primary category in your Google Business Profile if it fits what you do.`,
      });
    }
  }

  if (listing?.gps) {
    const pts = leaders.map((p) => p.gps).filter((g): g is Gps => Boolean(g));
    if (pts.length >= 3) {
      const center = { lat: pts.reduce((s, g) => s + g.lat, 0) / pts.length, lng: pts.reduce((s, g) => s + g.lng, 0) / pts.length };
      const d = miles(listing.gps, center);
      if (d >= 10) {
        const best = rankings.filter((r) => r.yourPosition).sort((a, b) => a.yourPosition! - b.yourPosition!)[0];
        out.push({
          id: "distance",
          title: `You're about ${Math.round(d)} miles from the businesses that rank here`,
          detail: `Maps favors nearby businesses, so ${area ? `for ${area.replace(/,\s*United States$/i, "").replace(/,/g, ", ")}` : "here"} you're up against closer ones.${best ? ` You do best on "${best.query}" (spot ${best.yourPosition}).` : ""} Make sure your service area includes it, and give it a page on your website.`,
        });
      }
    }
  }

  const strong = rankings.filter((r) => r.yourPosition && r.yourPosition <= 3).map((r) => r.query);
  const missingWords = SERVICE_WORDS.filter((w) => weak.some((r) => r.query.split(/\s+/).includes(w)) && !strong.some((q) => q.split(/\s+/).includes(w)));
  if (missingWords.length) {
    const list = missingWords.slice(0, 3).map((w) => `"${w}"`).join(", ");
    out.push({
      id: "services",
      title: `Show up for ${list}`,
      detail: `You're not in the top 3 for searches with ${list}. List ${missingWords.length > 1 ? "them" : "it"} as ${missingWords.length > 1 ? "services" : "a service"} in your Google Business Profile and use ${missingWords.length > 1 ? "the words" : "the word"} on your website's pages.`,
    });
  }
  return out;
}
