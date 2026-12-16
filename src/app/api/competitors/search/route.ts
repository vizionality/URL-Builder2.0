import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { rateLimit } from "@/lib/rate-limit";
import { isGoogleAdvertiserId, isMetaPageId } from "@/lib/competitor-ads";
import { SearchApiError, searchApi, searchApiConfigured } from "@/lib/searchapi";

// Finds a competitor's Facebook page (Meta Ad Library) or Google advertiser
// (Ads Transparency Center) by name, to add it on Competitor Ads. Analysts and
// up; one SearchApi request a search.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  if (!searchApiConfigured()) return NextResponse.json({ error: "Competitor Ads needs SEARCHAPI_API_KEY in Vercel." }, { status: 501 });
  const kind = req.nextUrl.searchParams.get("kind");
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if ((kind !== "meta" && kind !== "google") || q.length < 2) return NextResponse.json({ error: "Type at least 2 letters." }, { status: 400 });
  const limit = rateLimit(`competitor-search:${me.sessionUserId}`, 20, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many searches. Wait a minute." }, { status: 429 });
  try {
    if (kind === "meta") {
      const body = await searchApi({ engine: "meta_ad_library_page_search", q }, req.signal);
      const pages = (Array.isArray(body.page_results) ? body.page_results : [])
        .map((p: Record<string, unknown>) => ({
          id: String(p.page_id ?? ""),
          name: typeof p.name === "string" ? p.name.slice(0, 200) : "",
          detail: [p.category, typeof p.likes === "number" ? `${p.likes.toLocaleString("en-US")} likes` : null, p.ig_username ? `@${p.ig_username}` : null]
            .filter((x) => typeof x === "string" && x)
            .join(" · "),
        }))
        .filter((p) => isMetaPageId(p.id) && p.name)
        .slice(0, 10);
      return NextResponse.json({ results: pages });
    }
    const body = await searchApi({ engine: "google_ads_transparency_center_advertiser_search", q, num_advertisers: "10", num_domains: "5" }, req.signal);
    const advertisers = (Array.isArray(body.advertisers) ? body.advertisers : [])
      .map((a: Record<string, unknown>) => {
        const count = a.ads_count as { lower?: number; upper?: number } | undefined;
        return {
          id: String(a.id ?? ""),
          name: typeof a.name === "string" ? a.name.slice(0, 200) : "",
          detail: [typeof a.region === "string" ? a.region : null, count?.upper ? `up to ${count.upper.toLocaleString("en-US")} ads` : null, a.is_verified ? "verified" : null]
            .filter(Boolean)
            .join(" · "),
        };
      })
      .filter((a) => isGoogleAdvertiserId(a.id) && a.name);
    const domains = (Array.isArray(body.domains) ? body.domains : [])
      .map((d: Record<string, unknown>) => (typeof d.name === "string" ? d.name.slice(0, 253) : ""))
      .filter(Boolean)
      .slice(0, 5);
    return NextResponse.json({ results: advertisers.slice(0, 10), domains });
  } catch (e) {
    return NextResponse.json({ error: e instanceof SearchApiError ? e.message : "Search failed." }, { status: 502 });
  }
}
