import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser, type AppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { atLeast } from "@/lib/roles";
import { isJsonRequest } from "@/lib/request-guard";
import { recordActivity } from "@/lib/activity-store";
import { MetaApiError, listMetaAdAccounts, metaConfig, type MetaAdAccount } from "@/lib/meta-api";
import {
  MAX_META_ACCOUNTS,
  MetaSetupError,
  deleteMetaConnection,
  getMetaConnection,
  linkedMetaAccounts,
  markMetaReconnect,
  metaAccountsToSync,
  metaSyncStates,
  saveMetaClientAccounts,
  type LinkedMetaAccount,
  type MetaConnection,
} from "@/lib/meta-store";
import { daysLeft, isAdAccountId } from "@/lib/meta-core";
import { syncMetaAccounts } from "@/lib/meta-sync";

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

function setupError(e: unknown) {
  if (e instanceof MetaSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 500 });
  throw e;
}

// Meta's error code (and subcode) for the page: numbers only, never Meta's text.
function metaErrorRef(e: MetaApiError): string {
  if (e.code === null) return `HTTP ${e.status}`;
  return `code ${e.code}${e.subcode !== null ? `, subcode ${e.subcode}` : ""}`;
}

// Reads the ad accounts the login can see; a refused token is marked so the
// page (and later the sync) asks to reconnect.
async function discover(me: AppUser, conn: MetaConnection, appSecret: string) {
  if (!conn.token || conn.needsReconnect) return { state: "needs_reconnect" as const };
  try {
    return { state: "ok" as const, ...(await listMetaAdAccounts(conn.token, appSecret)) };
  } catch (e) {
    if (!(e instanceof MetaApiError)) throw e;
    if (e.kind === "auth") {
      await markMetaReconnect(me.id).catch(() => {});
      return { state: "needs_reconnect" as const };
    }
    return {
      state: "error" as const,
      error:
        e.kind === "rate"
          ? "Meta asked us to slow down. Try again in a few minutes."
          : e.kind === "permission"
            ? "Meta refused to list ad accounts for this login. Check it still has access in Business Settings."
            : `Meta returned an error (${metaErrorRef(e)}). Try again in a moment, and if it keeps happening, send this code to support.`,
    };
  }
}

// The client's linked accounts with how their sync is going (null before the
// sync migration has run).
async function withSync(ownerId: string, linked: LinkedMetaAccount[]) {
  const states = await metaSyncStates(
    ownerId,
    linked.map((a) => a.id)
  ).catch((e) => {
    if (e instanceof MetaSetupError) return null;
    throw e;
  });
  return linked.map((a) => {
    const s = states?.find((x) => x.ad_account_id === a.id);
    return { ...a, sync: states ? { status: s?.status ?? "pending", syncedAt: s?.synced_at ?? null, code: s?.error_code ?? null } : null };
  });
}

// Status for everyone on the client; with ?discover=1 (admins), every ad
// account the Meta login can read, for the picker.
export async function GET(req: NextRequest) {
  const ctx = await context(req, "viewer");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const cfg = metaConfig(req.nextUrl.origin);
  try {
    const [conn, linked] = await Promise.all([getMetaConnection(me.id), linkedMetaAccounts(me.id, client.id)]);
    const admin = atLeast(me.role, "admin");
    const base = {
      configured: !("missing" in cfg),
      connected: Boolean(conn),
      needsReconnect: Boolean(conn?.needsReconnect),
      login: admin ? (conn?.metaUserName ?? null) : null,
      daysLeft: conn ? daysLeft(conn.expiresAt) : null,
      linked: await withSync(me.id, linked),
    };
    if (req.nextUrl.searchParams.get("discover") !== "1" || !admin || !conn || "missing" in cfg) {
      return NextResponse.json(base);
    }
    const found = await discover(me, conn, cfg.appSecret);
    return NextResponse.json({ ...base, ...found, needsReconnect: found.state === "needs_reconnect" || base.needsReconnect });
  } catch (e) {
    return setupError(e);
  }
}

// Saves which ad accounts the client shows (admins). Only accounts the login
// can read now are accepted, with the names Meta gives.
export async function PUT(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const ctx = await context(req, "admin");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const body = (await req.json().catch(() => null)) as { accounts?: unknown } | null;
  const ids = Array.isArray(body?.accounts) ? [...new Set(body.accounts.filter(isAdAccountId))] : null;
  if (!ids || ids.length !== (body?.accounts as unknown[]).length) {
    return NextResponse.json({ error: "Send the ad account IDs to link." }, { status: 400 });
  }
  if (ids.length > MAX_META_ACCOUNTS) {
    return NextResponse.json({ error: `A client can show up to ${MAX_META_ACCOUNTS} Meta ad accounts.` }, { status: 400 });
  }
  const cfg = metaConfig(req.nextUrl.origin);
  if ("missing" in cfg) return NextResponse.json({ error: "Meta isn't set up on the server yet." }, { status: 503 });
  try {
    const [conn, before] = await Promise.all([getMetaConnection(me.id), linkedMetaAccounts(me.id, client.id)]);
    let chosen: MetaAdAccount[] = [];
    if (ids.length) {
      if (!conn) return NextResponse.json({ error: "Connect Meta first." }, { status: 409 });
      const found = await discover(me, conn, cfg.appSecret);
      if (found.state === "needs_reconnect") return NextResponse.json({ error: "Reconnect Meta, then try again.", code: "reconnect" }, { status: 409 });
      if (found.state === "error") return NextResponse.json({ error: found.error }, { status: 502 });
      chosen = ids.map((id) => found.accounts.find((a) => a.id === id)).filter((a): a is MetaAdAccount => Boolean(a));
      if (chosen.length !== ids.length) {
        return NextResponse.json({ error: "This Meta login can't read one of those ad accounts. Refresh the list." }, { status: 400 });
      }
    }
    await saveMetaClientAccounts(
      me.id,
      client.id,
      chosen.map((a) => ({ id: a.id, name: a.name, currency: a.currency, timeZone: a.timeZone }))
    );
    const ref = (a: { id: string; name: string | null }) => ({ id: a.id, name: a.name });
    const added = chosen.filter((a) => !before.some((b) => b.id === a.id)).map(ref);
    const removed = before.filter((b) => !ids.includes(b.id)).map(ref);
    if (added.length || removed.length) recordActivity(me, "sources.meta_accounts", { added, removed }, client);
    // Fills newly linked accounts straight away (90 days) with the time left;
    // the nightly sync picks up anything that doesn't fit.
    if (added.length) {
      const todo = (await metaAccountsToSync().catch(() => [])).filter(
        (a) => a.ownerId === me.id && added.some((x) => x.id === a.adAccountId) && !a.state?.synced_at
      );
      await syncMetaAccounts(todo, 35_000).catch((e) => console.error("meta: first sync failed:", e instanceof Error ? e.message : e));
    }
    return NextResponse.json({ linked: await withSync(me.id, await linkedMetaAccounts(me.id, client.id)) });
  } catch (e) {
    return setupError(e);
  }
}

// Disconnects Meta for the whole account (admins with every client): the
// stored token is deleted. Linked ad accounts are kept for a reconnect.
export async function DELETE(req: NextRequest) {
  const ctx = await context(req, "admin");
  if ("error" in ctx) return ctx.error;
  const { me } = ctx;
  if (me.clients !== null) return NextResponse.json({ error: "Only admins with every client can disconnect Meta." }, { status: 403 });
  try {
    const conn = await getMetaConnection(me.id);
    await deleteMetaConnection(me.id);
    if (conn) recordActivity(me, "sources.meta_disconnected", { login: conn.metaUserName });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return setupError(e);
  }
}
