import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { hasDonationsKey } from "@/lib/donations-key";
import { keyLinkState } from "@/lib/donations-server";
import { PLATFORMS, PLATFORM_INFO, cleanCredentials, credentialsProblem, isPlatform, type Platform } from "@/lib/donations";
import { addDays, todayUtc } from "@/lib/dates";
import { PlatformError } from "@/lib/donation-api";
import { testCredentials } from "@/lib/donation-platforms";
import {
  DonationsSetupError,
  KeyRequestsSetupError,
  clientConnections,
  deleteConnection,
  donationCounts,
  getConnection,
  latestKeyRequests,
  saveConnection,
  type KeyRequest,
} from "@/lib/donations-store";
import { syncConnection } from "@/lib/donations-sync";
import { FormsSetupError, submissionCount } from "@/lib/form-submissions-store";

// How many form submissions the app has (null before their migration runs).
async function formsCount(ownerId: string, clientId: string): Promise<number | null> {
  try {
    return await submissionCount(ownerId, clientId);
  } catch (e) {
    if (e instanceof FormsSetupError) return null;
    throw e;
  }
}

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
  if (e instanceof FormsSetupError) return NextResponse.json({ error: e.message, code: "forms_setup" }, { status: 503 });
  throw e;
}

// The newest key request link per platform (null before the links migration runs).
async function keyLinks(ownerId: string, clientId: string): Promise<Partial<Record<Platform, KeyRequest>> | null> {
  try {
    return await latestKeyRequests(ownerId, clientId);
  } catch (e) {
    if (e instanceof KeyRequestsSetupError) return null;
    throw e;
  }
}

// Each platform's connection for the client (status, never the key), its
// newest key request link, how many donations the app has from each source
// and how many form submissions.
export async function GET(req: NextRequest) {
  const ctx = await context(req, "viewer");
  if ("error" in ctx) return ctx.error;
  try {
    const [conns, counts, links, forms] = await Promise.all([
      clientConnections(ctx.me.id, ctx.client.id),
      donationCounts(ctx.me.id, ctx.client.id),
      keyLinks(ctx.me.id, ctx.client.id),
      formsCount(ctx.me.id, ctx.client.id),
    ]);
    const platforms = Object.fromEntries(
      PLATFORMS.map((p) => {
        const c = conns.find((x) => x.platform === p);
        const l = links?.[p];
        return [
          p,
          {
            connection: c ? { status: c.status, syncedAt: c.syncedAt, connectedAt: c.connectedAt, errorCode: c.errorCode } : null,
            keyLink: l ? { state: keyLinkState(l), createdAt: l.createdAt, expiresAt: l.expiresAt, usedAt: l.usedAt } : null,
          },
        ];
      })
    );
    return NextResponse.json({ configured: hasDonationsKey(), linksReady: links !== null, formsReady: forms !== null, platforms, counts: { ...counts, forms: forms ?? 0 } });
  } catch (e) {
    return setup(e);
  }
}

function failure(platform: Platform, e: PlatformError) {
  const name = PLATFORM_INFO[platform].name;
  if (e.kind === "auth") {
    const what = PLATFORM_INFO[platform].needsLogin ? "this login email and API key" : "this API key";
    return NextResponse.json({ error: `${name} didn't accept ${what}. Check and paste again.`, code: "reconnect" }, { status: 400 });
  }
  if (e.kind === "rate") return NextResponse.json({ error: `${name} asked us to slow down. Try again in a few minutes.` }, { status: 429 });
  return NextResponse.json({ error: `${name} returned an error (${e.status}). Try again later.` }, { status: 502 });
}

// Connects a platform (admins, JSON only): { platform, apiKey, login? } (the
// credentials are tested with one read before they're kept), or
// { platform, action: "sync" } to read now.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const ctx = await context(req, "admin");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  if (!rateLimit(`donations-connect:${me.sessionUserId}`, 6, 60_000).allowed) {
    return NextResponse.json({ error: "Too many tries. Wait a minute and try again." }, { status: 429 });
  }
  if (!hasDonationsKey()) return NextResponse.json({ error: "DONATIONS_KEY isn't set on the server yet.", code: "not_configured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { platform?: unknown; apiKey?: unknown; login?: unknown; action?: unknown } | null;
  const platform: Platform = isPlatform(body?.platform) ? body.platform : "givebutter";
  const name = PLATFORM_INFO[platform].name;
  try {
    if (body?.action !== "sync") {
      const problem = credentialsProblem(platform, body ?? {});
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      let creds = cleanCredentials(platform, body ?? {});
      try {
        creds = await testCredentials(platform, creds, addDays(todayUtc(), -1));
      } catch (e) {
        if (e instanceof PlatformError) return failure(platform, e);
        throw e;
      }
      const before = await getConnection(me.id, client.id, platform);
      await saveConnection(me.id, client.id, platform, creds, me.sessionUserId);
      recordActivity(me, "sources.donations_connected", { platform: name, again: Boolean(before) }, client);
    }
    const conn = await getConnection(me.id, client.id, platform);
    if (!conn) return NextResponse.json({ error: `Connect ${name} first.` }, { status: 409 });
    const r = await syncConnection(conn);
    if (r.status === "reconnect") return failure(platform, new PlatformError("auth", 401));
    if (r.status === "rate_limited") return failure(platform, new PlatformError("rate", 429));
    if (r.status === "error") return failure(platform, new PlatformError("other", Number(r.code) || 0));
    return NextResponse.json({
      ok: true,
      read: r.read,
    });
  } catch (e) {
    return setup(e);
  }
}

// Disconnects a platform (admins, ?platform=): deletes the stored key; its
// donations stay.
export async function DELETE(req: NextRequest) {
  const ctx = await context(req, "admin");
  if ("error" in ctx) return ctx.error;
  const p = req.nextUrl.searchParams.get("platform");
  const platform: Platform = isPlatform(p) ? p : "givebutter";
  try {
    await deleteConnection(ctx.me.id, ctx.client.id, platform);
    recordActivity(ctx.me, "sources.donations_disconnected", { platform: PLATFORM_INFO[platform].name }, ctx.client);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return setup(e);
  }
}
