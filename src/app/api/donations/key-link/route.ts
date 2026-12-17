import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { hasDonationsKey } from "@/lib/donations-key";
import { PLATFORM_INFO, isPlatform, type Platform } from "@/lib/donations";
import { KEY_LINK_DAYS, keyLinkHash, newKeyLinkToken } from "@/lib/donations-server";
import { DonationsSetupError, KeyRequestsSetupError, createKeyRequest, revokeKeyRequests } from "@/lib/donations-store";

const noStore = { headers: { "cache-control": "no-store" } };

async function context(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(me, "admin");
  if (denied) return { error: denied };
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  return { me, client };
}

function setup(e: unknown) {
  if (e instanceof DonationsSetupError || e instanceof KeyRequestsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 503 });
  throw e;
}

// A key request link (admins, JSON only, { platform }): a private link the
// client opens without an account to paste that platform's API key. The token is in this
// answer only (the database keeps its hash); a new link cancels the last one.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const ctx = await context(req);
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  if (!rateLimit(`donations-key-link:${me.sessionUserId}`, 10, 60_000).allowed) {
    return NextResponse.json({ error: "Too many tries. Wait a minute and try again." }, { status: 429 });
  }
  if (!hasDonationsKey()) return NextResponse.json({ error: "DONATIONS_KEY isn't set on the server yet.", code: "not_configured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { platform?: unknown } | null;
  const platform: Platform = isPlatform(body?.platform) ? body.platform : "givebutter";
  try {
    const token = newKeyLinkToken();
    const expiresAt = new Date(Date.now() + KEY_LINK_DAYS * 86_400_000).toISOString();
    const link = await createKeyRequest(me.id, client.id, platform, keyLinkHash(token), me.sessionUserId, expiresAt);
    recordActivity(me, "sources.donations_key_link", { platform: PLATFORM_INFO[platform].name, action: "created" }, client);
    return NextResponse.json({ token, expiresAt: link.expiresAt }, noStore);
  } catch (e) {
    return setup(e);
  }
}

// Cancels the client's open link for a platform (admins, ?platform=).
export async function DELETE(req: NextRequest) {
  const ctx = await context(req);
  if ("error" in ctx) return ctx.error;
  const p = req.nextUrl.searchParams.get("platform");
  const platform: Platform = isPlatform(p) ? p : "givebutter";
  try {
    const n = await revokeKeyRequests(ctx.me.id, ctx.client.id, platform);
    if (n) recordActivity(ctx.me, "sources.donations_key_link", { platform: PLATFORM_INFO[platform].name, action: "cancelled" }, ctx.client);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return setup(e);
  }
}
