import { after, NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { todayUtc } from "@/lib/dates";
import {
  GOOGLE_NUM,
  META_PAGES,
  cleanDomain,
  googleAd,
  isGoogleAdvertiserId,
  isMetaPageId,
  mergeAds,
  metaAd,
  summarize,
  type AdPlatform,
  type CompetitorAd,
} from "@/lib/competitor-ads";
import {
  CompetitorsSetupError,
  MAX_COMPETITORS,
  addCompetitor,
  getCompetitor,
  listCompetitors,
  removeCompetitor,
  saveCompetitorAds,
  type CompetitorRow,
} from "@/lib/competitors-store";
import { SearchApiError, searchApi, searchApiConfigured } from "@/lib/searchapi";

export const maxDuration = 60;

const libraries = (c: CompetitorRow): AdPlatform[] => [
  ...(c.meta_page_id ? (["meta"] as const) : []),
  ...(c.google_advertiser_id || c.google_domain ? (["google"] as const) : []),
];
const view = (c: CompetitorRow, today: string) => {
  const ads = c.ads ?? [];
  return {
    id: c.id,
    name: c.name,
    metaPageId: c.meta_page_id,
    metaPageName: c.meta_page_name,
    googleAdvertiserId: c.google_advertiser_id,
    googleDomain: c.google_domain,
    fetchedAt: c.fetched_at,
    error: c.fetch_error,
    ads,
    summary: c.fetched_at ? summarize(ads, today, libraries(c)) : null,
  };
};

// The client's competitors and the ads each one's last refresh read. Any team
// member; share links get nothing. Never a SearchApi request.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  try {
    const rows = await listCompetitors(me.id, client.id);
    const today = todayUtc();
    return NextResponse.json({ state: "ok", configured: searchApiConfigured(), today, competitors: rows.map((c) => view(c, today)) });
  } catch (e) {
    if (e instanceof CompetitorsSetupError) return NextResponse.json({ state: "setup", error: e.message });
    return NextResponse.json({ error: "Couldn't load competitors." }, { status: 503 });
  }
}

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

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Add, remove or refresh a competitor (analysts and up).
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const today = todayUtc();
  try {
    if (body.action === "add") {
      const name = text(body.name, 120);
      const metaPageId = body.metaPageId == null || body.metaPageId === "" ? null : body.metaPageId;
      const googleId = body.googleAdvertiserId == null || body.googleAdvertiserId === "" ? null : body.googleAdvertiserId;
      const domainIn = text(body.googleDomain, 300);
      const domain = domainIn ? cleanDomain(domainIn) : null;
      if (!name) return NextResponse.json({ error: "Give the competitor a name." }, { status: 400 });
      if (metaPageId !== null && !isMetaPageId(metaPageId)) return NextResponse.json({ error: "That Facebook page ID isn't valid." }, { status: 400 });
      if (googleId !== null && !isGoogleAdvertiserId(googleId)) return NextResponse.json({ error: "That Google advertiser ID isn't valid (it starts with AR)." }, { status: 400 });
      if (domainIn && !domain) return NextResponse.json({ error: "That website isn't a valid domain." }, { status: 400 });
      if (!metaPageId && !googleId && !domain) return NextResponse.json({ error: "Pick a Facebook page or a Google advertiser (or website)." }, { status: 400 });
      const existing = await listCompetitors(me.id, client.id);
      if (existing.length >= MAX_COMPETITORS) return NextResponse.json({ error: `Up to ${MAX_COMPETITORS} competitors per client.` }, { status: 400 });
      const row = await addCompetitor(
        me.id,
        client.id,
        {
          name,
          meta_page_id: metaPageId,
          meta_page_name: metaPageId ? text(body.metaPageName, 200) || null : null,
          google_advertiser_id: googleId,
          google_domain: googleId ? null : domain,
        },
        me.email || null
      );
      after(() => recordActivity(me, "clients.competitor_added", { name }, client));
      return NextResponse.json({ competitor: view(row, today) });
    }

    // Several suggestions at once: each by name and website (Google only).
    if (body.action === "add_many") {
      const items = Array.isArray(body.items) ? body.items.slice(0, 10) : [];
      const existing = await listCompetitors(me.id, client.id);
      const have = new Set(existing.map((c) => c.google_domain).filter(Boolean));
      const room = MAX_COMPETITORS - existing.length;
      const added: CompetitorRow[] = [];
      for (const raw of items) {
        if (added.length >= room) break;
        const it = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const domain = cleanDomain(it.googleDomain);
        const name = text(it.name, 120) || domain || "";
        if (!domain || !name || have.has(domain)) continue;
        have.add(domain);
        added.push(
          await addCompetitor(me.id, client.id, { name, meta_page_id: null, meta_page_name: null, google_advertiser_id: null, google_domain: domain }, me.email || null)
        );
      }
      if (!added.length) {
        return NextResponse.json(
          { error: room <= 0 ? `Up to ${MAX_COMPETITORS} competitors per client.` : "Those are already followed." },
          { status: 400 }
        );
      }
      after(() => {
        for (const c of added) recordActivity(me, "clients.competitor_added", { name: c.name }, client);
      });
      return NextResponse.json({ competitors: added.map((c) => view(c, today)), skipped: items.length - added.length });
    }

    const id = text(body.id, 40);
    if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "Competitor not found." }, { status: 404 });

    if (body.action === "remove") {
      const row = await removeCompetitor(me.id, client.id, id);
      if (!row) return NextResponse.json({ error: "Competitor not found." }, { status: 404 });
      after(() => recordActivity(me, "clients.competitor_removed", { name: row.name }, client));
      return NextResponse.json({ ok: true });
    }

    if (body.action === "refresh") {
      if (!searchApiConfigured()) return NextResponse.json({ error: "Competitor Ads needs SEARCHAPI_API_KEY in Vercel." }, { status: 501 });
      const limit = rateLimit(`competitors:${me.sessionUserId}`, 6, 60_000);
      if (!limit.allowed) return NextResponse.json({ error: "Too many refreshes. Wait a minute." }, { status: 429 });
      const row = await getCompetitor(me.id, client.id, id);
      if (!row) return NextResponse.json({ error: "Competitor not found." }, { status: 404 });
      const read = await readAds(row, req.signal);
      // A library that didn't answer keeps its ads from the last refresh; when
      // none answered, the whole list stays as it was, with the error.
      const kept = (row.ads ?? []).filter((a) => read.failed.includes(a.platform));
      const none = read.failed.length === libraries(row).length;
      await saveCompetitorAds(me.id, row.id, none ? null : mergeAds([...read.ads, ...kept]), read.error);
      const fresh = await getCompetitor(me.id, client.id, id);
      return NextResponse.json({ competitor: fresh ? view(fresh, today) : null });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    if (e instanceof CompetitorsSetupError) return NextResponse.json({ error: e.message, state: "setup" }, { status: 503 });
    return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 503 });
  }
}
