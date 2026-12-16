// Reading a competitor's ads again (Refresh on Competitor Ads, and the weekly
// watch): both libraries through SearchApi, the list saved, and the ads that
// appeared since the read before kept as new launches. Server-only.
import { todayUtc } from "@/lib/dates";
import {
  GOOGLE_NUM,
  META_PAGES,
  googleAd,
  mergeAds,
  metaAd,
  newLaunches,
  type AdPlatform,
  type CompetitorAd,
} from "@/lib/competitor-ads";
import { saveCompetitorAds, saveNewAds, type CompetitorRow } from "@/lib/competitors-store";
import { SearchApiError, searchApi } from "@/lib/searchapi";

export const libraries = (c: CompetitorRow): AdPlatform[] => [
  ...(c.meta_page_id ? (["meta"] as const) : []),
  ...(c.google_advertiser_id || c.google_domain ? (["google"] as const) : []),
];

// Reads a competitor's active ads from both libraries (a few SearchApi requests).
async function readAds(c: CompetitorRow, signal: AbortSignal): Promise<{ ads: CompetitorAd[]; error: string | null; failed: AdPlatform[] }> {
  const today = todayUtc();
  const found: (CompetitorAd | null)[] = [];
  const errors: string[] = [];
  const failed: AdPlatform[] = [];
  if (c.meta_page_id) {
    try {
      let token = "";
      for (let page = 0; page < META_PAGES; page++) {
        const body = await searchApi(
          token
            ? { engine: "meta_ad_library", next_page_token: token }
            : { engine: "meta_ad_library", page_id: c.meta_page_id, active_status: "active", country: "ALL" },
          signal
        );
        const ads = Array.isArray(body.ads) ? body.ads : [];
        found.push(...ads.map((a) => metaAd(a, today)));
        const next = (body.pagination as { next_page_token?: unknown } | undefined)?.next_page_token;
        if (typeof next !== "string" || !next) break;
        token = next;
      }
    } catch (e) {
      failed.push("meta");
      errors.push(`Meta: ${e instanceof SearchApiError ? e.message : "couldn't read the library."}`);
    }
  }
  if (c.google_advertiser_id || c.google_domain) {
    try {
      const body = await searchApi(
        {
          engine: "google_ads_transparency_center",
          ...(c.google_advertiser_id ? { advertiser_id: c.google_advertiser_id } : { domain: c.google_domain ?? "" }),
          time_period: "last_30_days",
          num: String(GOOGLE_NUM),
        },
        signal
      );
      const ads = Array.isArray(body.ad_creatives) ? body.ad_creatives : [];
      found.push(...ads.map((a) => googleAd(a, today)));
    } catch (e) {
      failed.push("google");
      errors.push(`Google: ${e instanceof SearchApiError ? e.message : "couldn't read the library."}`);
    }
  }
  return { ads: mergeAds(found), error: errors.length ? errors.join(" ") : null, failed };
}


// A library that didn't answer keeps its ads from the last read; when none
// answered, the whole list stays as it was, with the error.
export async function refreshCompetitor(ownerId: string, row: CompetitorRow, signal?: AbortSignal): Promise<{ launches: number; error: string | null }> {
  const read = await readAds(row, signal ?? new AbortController().signal);
  const kept = (row.ads ?? []).filter((a) => read.failed.includes(a.platform));
  const none = read.failed.length === libraries(row).length;
  const ads = none ? null : mergeAds([...read.ads, ...kept]);
  await saveCompetitorAds(ownerId, row.id, ads, read.error);
  if (!ads) return { launches: 0, error: read.error };
  const launches = newLaunches(row.ads, row.fetched_at, ads);
  await saveNewAds(ownerId, row.id, launches, todayUtc());
  return { launches: launches.length, error: read.error };
}
