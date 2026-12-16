import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug, type ClientRecord } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { addDays, todayUtc } from "@/lib/dates";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { GscAccessError, searchAnalytics } from "@/lib/gsc";
import { profileOf } from "@/lib/onboarding";
import { brandWords, MAX_AREA_CHARS } from "@/lib/competitor-suggest";
import { rankingFor, rivals, topQueries, type QueryRanking } from "@/lib/seo-competitors";
import { getSnapshot, saveSnapshot, SnapshotsSetupError } from "@/lib/search-snapshots-store";
import { SearchApiError, searchApi, searchApiConfigured } from "@/lib/searchapi";

export const maxDuration = 60;

type Data = { rankings: QueryRanking[] };
const homeServices = (c: ClientRecord) => profileOf(c).sector === "home_services";
const ownDomain = (c: ClientRecord, site: string | null) =>
  c.domain || (site ? site.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").split("/")[0] : null);

// Who ranks for the client's top Search Console queries, from the last
// refresh (never a SearchApi request). Team members, Home services clients.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  if (!homeServices(client)) return NextResponse.json({ state: "off" });
  try {
    const row = await getSnapshot<Data>(me.id, client.id, "seo_competitors");
    const conn = await getGa4Connection(me.id, client.slug).catch(() => null);
    const own = ownDomain(client, conn?.gsc_site_url ?? null);
    const rankings = row?.data?.rankings ?? [];
    return NextResponse.json({
      state: "ok",
      configured: searchApiConfigured(),
      hasSite: Boolean(conn?.gsc_site_url),
      area: row?.area ?? null,
      fetchedAt: row?.fetched_at ?? null,
      error: row?.error ?? null,
      rankings,
      rivals: rivals(rankings, own),
    });
  } catch (e) {
    if (e instanceof SnapshotsSetupError) return NextResponse.json({ state: "setup", error: e.message });
    return NextResponse.json({ error: "Couldn't load this." }, { status: 503 });
  }
}

// Refresh: the top 5 non-brand queries of the last 28 days, each searched on
// Google through SearchApi (in the area when given). Analysts and up.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  if (!homeServices(client)) return NextResponse.json({ error: "This is for Home services clients." }, { status: 400 });
  if (!searchApiConfigured()) return NextResponse.json({ error: "This needs SEARCHAPI_API_KEY in Vercel." }, { status: 501 });
  const limit = rateLimit(`seo-competitors:${me.sessionUserId}`, 3, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many refreshes. Wait a minute." }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { area?: unknown };
  const area = typeof body.area === "string" ? body.area.replace(/\s+/g, " ").trim().slice(0, MAX_AREA_CHARS) : "";

  const conn = await getGa4Connection(me.id, client.slug).catch(() => null);
  if (!conn?.gsc_site_url) return NextResponse.json({ error: "Pick this client's Search Console site on Integrations first." }, { status: 400 });
  let queries: ReturnType<typeof topQueries>;
  try {
    const token = await getAccessToken(conn.gsc_refresh_token ?? conn.refresh_token);
    const end = addDays(todayUtc(), -2);
    const rows = await searchAnalytics(token, conn.gsc_site_url, { startDate: addDays(end, -27), endDate: end, dimensions: ["query"], rowLimit: 100 });
    queries = topQueries(rows, brandWords(client.name, client.domain));
  } catch (e) {
    const msg = e instanceof GscAccessError ? "Search Console didn't allow reading this site. Reconnect it on Integrations." : "Couldn't read Search Console.";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
  if (!queries.length) return NextResponse.json({ error: "Search Console has no non-brand searches for this site in the last 28 days." }, { status: 400 });

  const own = ownDomain(client, conn.gsc_site_url);
  const rankings: QueryRanking[] = [];
  let lastError = "";
  await Promise.all(
    queries.map(async (q) => {
      try {
        const data = await searchApi({ engine: "google", q: q.query, ...(area ? { location: area } : {}) }, req.signal);
        rankings.push(rankingFor(q.query, q.position || null, data.organic_results, own));
      } catch (e) {
        lastError = e instanceof SearchApiError ? e.message : "The search failed.";
      }
    })
  );
  const ordered = queries.map((q) => rankings.find((r) => r.query === q.query)).filter((r): r is QueryRanking => Boolean(r));
  try {
    await saveSnapshot<Data>(me.id, client.id, "seo_competitors", ordered.length ? { rankings: ordered } : null, area || null, lastError || null);
  } catch (e) {
    if (e instanceof SnapshotsSetupError) return NextResponse.json({ error: e.message }, { status: 503 });
    return NextResponse.json({ error: "Couldn't save the results." }, { status: 503 });
  }
  if (!ordered.length) return NextResponse.json({ error: lastError || "The searches failed." }, { status: 502 });
  return NextResponse.json({ ok: true });
}
