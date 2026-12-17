import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { hasDonationsKey } from "@/lib/donations-key";
import { DonationsSetupError, deleteConnection, donationCounts, getConnection, saveConnection } from "@/lib/donations-store";
import { syncConnection } from "@/lib/donations-sync";

export const maxDuration = 60;

async function context(req: NextRequest, role: "viewer" | "admin") {
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(me, role);
  if (denied) return { error: denied };
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  return { me, client };
}

function setup(e: unknown) {
  if (e instanceof DonationsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 503 });
  throw e;
}

// The client's Givebutter connection and how many donations the app has.
export async function GET(req: NextRequest) {
  const ctx = await context(req, "viewer");
  if ("error" in ctx) return ctx.error;
  try {
    const [conn, counts] = await Promise.all([getConnection(ctx.me.id, ctx.client.id, "givebutter"), donationCounts(ctx.me.id, ctx.client.id)]);
    return NextResponse.json({
      configured: hasDonationsKey(),
      givebutter: conn ? { status: conn.status, syncedAt: conn.syncedAt, connectedAt: conn.connectedAt, errorCode: conn.errorCode } : null,
      counts,
    });
  } catch (e) {
    return setup(e);
  }
}

const API_KEY = /^[A-Za-z0-9|._-]{20,400}$/;

// Connects Givebutter (admins, JSON only): { apiKey }, or { action: "sync" }
// to read now. The key is tested with a read before it's kept.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const ctx = await context(req, "admin");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  if (!rateLimit(`donations-connect:${me.sessionUserId}`, 6, 60_000).allowed) {
    return NextResponse.json({ error: "Too many tries. Wait a minute and try again." }, { status: 429 });
  }
  if (!hasDonationsKey()) return NextResponse.json({ error: "DONATIONS_KEY isn't set on the server yet.", code: "not_configured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { apiKey?: unknown; action?: unknown } | null;
  try {
    if (body?.action !== "sync") {
      const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
      if (!API_KEY.test(apiKey)) return NextResponse.json({ error: "Paste the API key from Givebutter (Settings, Integrations, API)." }, { status: 400 });
      const before = await getConnection(me.id, client.id, "givebutter");
      await saveConnection(me.id, client.id, "givebutter", apiKey, me.sessionUserId);
      recordActivity(me, "sources.donations_connected", { platform: "Givebutter", again: Boolean(before) }, client);
    }
    const conn = await getConnection(me.id, client.id, "givebutter");
    if (!conn) return NextResponse.json({ error: "Connect Givebutter first." }, { status: 409 });
    const r = await syncConnection(conn);
    if (r.status === "reconnect") return NextResponse.json({ error: "Givebutter didn't accept this API key. Check it and paste it again.", code: "reconnect" }, { status: 400 });
    if (r.status === "rate_limited") return NextResponse.json({ error: "Givebutter asked us to slow down. Try again in a few minutes." }, { status: 429 });
    if (r.status === "error") return NextResponse.json({ error: `Givebutter returned an error (${r.code}). Try again later.` }, { status: 502 });
    return NextResponse.json({
      ok: true,
      read: { seen: r.read!.seen, donations: r.read!.donations.length, withUtm: r.read!.withUtm, truncated: r.read!.truncated },
    });
  } catch (e) {
    return setup(e);
  }
}

// Disconnects Givebutter (admins): deletes the stored key; donations stay.
export async function DELETE(req: NextRequest) {
  const ctx = await context(req, "admin");
  if ("error" in ctx) return ctx.error;
  try {
    await deleteConnection(ctx.me.id, ctx.client.id, "givebutter");
    recordActivity(ctx.me, "sources.donations_disconnected", { platform: "Givebutter" }, ctx.client);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return setup(e);
  }
}
