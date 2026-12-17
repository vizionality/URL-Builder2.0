import { NextResponse } from "next/server";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { getClientForLink } from "@/lib/clients";
import { clientIp } from "@/lib/plan-review-access";
import { addDays, todayUtc } from "@/lib/dates";
import { PLATFORM_INFO, cleanCredentials, credentialsProblem } from "@/lib/donations";
import { KEY_LINK_TOKEN_RE, keyLinkHash, keyLinkState } from "@/lib/donations-server";
import { hasDonationsKey } from "@/lib/donations-key";
import { PlatformError } from "@/lib/donation-api";
import { testCredentials } from "@/lib/donation-platforms";
import { syncConnection } from "@/lib/donations-sync";
import {
  DonationsSetupError,
  KeyRequestsSetupError,
  claimKeyRequest,
  getConnection,
  keyRequestByHash,
  releaseKeyRequest,
  saveConnection,
} from "@/lib/donations-store";

export const maxDuration = 60;

const inactive = () => NextResponse.json({ error: "This link isn't active. Ask the team for a new one." }, { status: 404 });

// The client pastes their platform's API key on a key request link (public,
// JSON only: the link's token `t`, `apiKey` and, for Donorbox, `login`). The
// key is checked with one read first; only a key the platform accepts uses up the link. Then it's saved
// encrypted, the first read runs, and the key is never shown again.
export async function POST(req: Request) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Invalid request." }, { status: 415 });
  const body = (await req.json().catch(() => null)) as { t?: unknown; apiKey?: unknown; login?: unknown } | null;
  const token = typeof body?.t === "string" ? body.t : "";
  if (!KEY_LINK_TOKEN_RE.test(token)) return inactive();
  if (!rateLimit(`connect-key:${clientIp(req).slice(0, 64)}:${token}`, 5, 60_000).allowed || !rateLimit(`connect-key:${token}`, 10, 60_000).allowed) {
    return NextResponse.json({ error: "Too many tries. Wait a minute and try again." }, { status: 429 });
  }
  if (!hasDonationsKey()) return NextResponse.json({ error: "This link can't be used right now. Ask the team." }, { status: 503 });
  try {
    const link = await keyRequestByHash(keyLinkHash(token));
    if (!link || keyLinkState(link) !== "active") return inactive();
    const info = PLATFORM_INFO[link.platform];
    const problem = credentialsProblem(link.platform, body ?? {});
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    let creds = cleanCredentials(link.platform, body ?? {});
    try {
      creds = await testCredentials(link.platform, creds, addDays(todayUtc(), -1));
    } catch (e) {
      if (!(e instanceof PlatformError)) throw e;
      if (e.kind === "auth") {
        const what = info.needsLogin ? "this email and key" : "this key";
        return NextResponse.json({ error: `${info.name} didn't accept ${what}. Check that you copied all of the key, or create a new one.` }, { status: 400 });
      }
      if (e.kind === "rate") return NextResponse.json({ error: `${info.name} asked us to slow down. Try again in a few minutes.` }, { status: 429 });
      return NextResponse.json({ error: `${info.name} returned an error (${e.status}). Try again in a few minutes.` }, { status: 502 });
    }
    if (!(await claimKeyRequest(link.id))) return inactive();
    const before = await getConnection(link.ownerId, link.clientId, link.platform);
    try {
      await saveConnection(link.ownerId, link.clientId, link.platform, creds, link.createdBy);
    } catch (e) {
      await releaseKeyRequest(link.id).catch(() => {});
      throw e;
    }
    const client = await getClientForLink(link.ownerId, link.clientId).catch(() => null);
    recordActivity(
      { id: link.ownerId, sessionUserId: null, email: null },
      "sources.donations_connected",
      { platform: info.name, again: Boolean(before), viaLink: true },
      client ? { slug: client.slug, name: client.name } : null
    );
    // The first read; when it fails, the nightly sync tries again.
    const conn = await getConnection(link.ownerId, link.clientId, link.platform);
    const r = conn ? await syncConnection(conn).catch(() => null) : null;
    return NextResponse.json({ ok: true, count: r?.status === "ok" && !r.read!.waiting ? r.read!.count : null, kind: info.kind });
  } catch (e) {
    if (e instanceof DonationsSetupError || e instanceof KeyRequestsSetupError) return inactive();
    console.error("Key request link: couldn't save:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Something went wrong. Try again in a minute." }, { status: 500 });
  }
}
