import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { getGa4Connection, setGscSite } from "@/lib/ga4-connection";
import { recordActivity } from "@/lib/activity-store";

// Saves (or clears, with siteUrl null) the Search Console site of the client in
// the URL (admins, on clients they can see).
export async function POST(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  const siteUrl = typeof body?.siteUrl === "string" && body.siteUrl.trim() ? body.siteUrl.trim().slice(0, 500) : null;
  const client = await getClientBySlug(me.id, clientParam(req));
  if (!client) return NextResponse.json({ error: "Unknown client." }, { status: 404 });
  if (!(await getGa4Connection(me.id, client.slug))) return NextResponse.json({ error: "Connect Google first." }, { status: 400 });
  try {
    await setGscSite(me.id, client.slug, siteUrl);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Couldn't save. Has the Search Console migration been run?" }, { status: 500 });
  }
  if ((client.gsc_site_url ?? null) !== siteUrl) recordActivity(me, "sources.gsc_site", { from: client.gsc_site_url ?? null, to: siteUrl }, client);
  return NextResponse.json({ ok: true, siteUrl });
}
