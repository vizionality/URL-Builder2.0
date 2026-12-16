import { after, NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { todayUtc } from "@/lib/dates";
import { cleanDomain, isGoogleAdvertiserId, isMetaPageId, summarize } from "@/lib/competitor-ads";
import {
  CompetitorsSetupError,
  MAX_COMPETITORS,
  addCompetitor,
  getCompetitor,
  listCompetitors,
  removeCompetitor,
  setWatch,
  watchOn,
  WatchSetupError,
  type CompetitorRow,
} from "@/lib/competitors-store";
import { searchApiConfigured } from "@/lib/searchapi";
import { libraries, refreshCompetitor } from "@/lib/competitor-refresh";

export const maxDuration = 60;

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
    newAds: c.new_ads ?? [],
    newAdsOn: c.new_ads_on ?? null,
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
    const [rows, watch] = await Promise.all([listCompetitors(me.id, client.id), watchOn(me.id, client.id).catch(() => false)]);
    const today = todayUtc();
    return NextResponse.json({
      state: "ok",
      configured: searchApiConfigured(),
      today,
      // The weekly watch: on, off, or "setup" before its migration runs.
      watch: watch === null ? "setup" : watch ? "on" : "off",
      canWatch: atLeast(me.role, "admin"),
      competitors: rows.map((c) => view(c, today)),
    });
  } catch (e) {
    if (e instanceof CompetitorsSetupError) return NextResponse.json({ state: "setup", error: e.message });
    return NextResponse.json({ error: "Couldn't load competitors." }, { status: 503 });
  }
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

    // The weekly watch for this client (admins).
    if (body.action === "watch") {
      const deniedAdmin = forbidUnless(me, "admin");
      if (deniedAdmin) return deniedAdmin;
      const on = body.on === true;
      try {
        await setWatch(me.id, client.id, on, me.email || null);
      } catch (e) {
        if (e instanceof WatchSetupError) return NextResponse.json({ error: e.message }, { status: 503 });
        throw e;
      }
      after(() => recordActivity(me, on ? "clients.competitor_watch_on" : "clients.competitor_watch_off", {}, client));
      return NextResponse.json({ watch: on ? "on" : "off" });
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
      await refreshCompetitor(me.id, row, req.signal);
      const fresh = await getCompetitor(me.id, client.id, id);
      return NextResponse.json({ competitor: fresh ? view(fresh, today) : null });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    if (e instanceof CompetitorsSetupError) return NextResponse.json({ error: e.message, state: "setup" }, { status: 503 });
    return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 503 });
  }
}
