import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { profileOf } from "@/lib/onboarding";
import { cleanListing, listingFrom, mapsQuery, type Listing } from "@/lib/local-rankings";
import { deleteSnapshot, saveSnapshot, SnapshotsSetupError } from "@/lib/search-snapshots-store";
import { SearchApiError, searchApi, searchApiConfigured } from "@/lib/searchapi";

// The client's own Google listing for "Your place on Google Maps": GET finds
// candidates by name (and the area) on Google Maps, one SearchApi search;
// POST saves the one picked, or clears it. Analysts and up, Home services clients.
async function setup(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(me, "analyst");
  if (denied) return { error: denied };
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  if (profileOf(client).sector !== "home_services") return { error: NextResponse.json({ error: "This is for Home services clients." }, { status: 400 }) };
  return { me, client };
}

export async function GET(req: NextRequest) {
  const s = await setup(req);
  if ("error" in s) return s.error;
  if (!searchApiConfigured()) return NextResponse.json({ error: "This needs SEARCHAPI_API_KEY in Vercel." }, { status: 501 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
  const area = (req.nextUrl.searchParams.get("area") ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ error: "Type the business name." }, { status: 400 });
  const limit = rateLimit(`seo-listing:${s.me.sessionUserId}`, 6, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many searches. Wait a minute." }, { status: 429 });
  try {
    const data = await searchApi({ engine: "google_maps", q: mapsQuery(q, area) }, req.signal);
    const list = (Array.isArray(data.local_results) ? data.local_results : []).map(listingFrom).filter((l): l is Listing => Boolean(l)).slice(0, 10);
    return NextResponse.json({ results: list });
  } catch (e) {
    return NextResponse.json({ error: e instanceof SearchApiError ? e.message : "The search failed." }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const s = await setup(req);
  if ("error" in s) return s.error;
  const body = (await req.json().catch(() => ({}))) as { listing?: unknown };
  const listing = body.listing === null ? null : cleanListing(body.listing);
  if (body.listing !== null && !listing) return NextResponse.json({ error: "That listing isn't valid." }, { status: 400 });
  try {
    if (listing) await saveSnapshot<Listing>(s.me.id, s.client.id, "local_listing", listing, null, null);
    else await deleteSnapshot(s.me.id, s.client.id, "local_listing");
  } catch (e) {
    if (e instanceof SnapshotsSetupError) return NextResponse.json({ error: "Run supabase/migrations/20261226_local_listing.sql in Supabase first." }, { status: 503 });
    return NextResponse.json({ error: "Couldn't save the listing." }, { status: 503 });
  }
  return NextResponse.json({ listing });
}
