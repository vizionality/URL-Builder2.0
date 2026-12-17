import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { profileOf } from "@/lib/onboarding";
import { auditTotals, metaAuditChecks, type MetaAuditSnapshot } from "@/lib/meta-audit";
import { metaConfig } from "@/lib/meta-api";
import { auditAccount } from "@/lib/meta-sync";
import { MetaSetupError, getMetaAudit, getMetaConnection, linkedMetaAccounts } from "@/lib/meta-store";
import { isAdAccountId } from "@/lib/meta-core";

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

// The Meta Campaign Audit for one of the client's ad accounts (?account=, else
// the first): the last settings read, scored on read. Never a Meta request.
export async function GET(req: NextRequest) {
  const ctx = await context(req, "viewer");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  try {
    const linked = await linkedMetaAccounts(me.id, client.id);
    const accounts = linked.map((a) => ({ id: a.id, name: a.name }));
    if (!accounts.length) return NextResponse.json({ state: "no_accounts", accounts });
    const wanted = req.nextUrl.searchParams.get("account");
    const account = accounts.find((a) => a.id === wanted)?.id ?? accounts[0].id;
    const row = await getMetaAudit(me.id, account);
    if (!row?.snapshot) return NextResponse.json({ state: "waiting", accounts, account, error: row?.error ?? null });
    const checks = metaAuditChecks(row.snapshot as MetaAuditSnapshot, { sector: profileOf(client).sector });
    return NextResponse.json({ state: "ok", accounts, account, readAt: row.read_at, error: row.error, checks, totals: auditTotals(checks) });
  } catch (e) {
    if (e instanceof MetaSetupError) return NextResponse.json({ state: "setup", accounts: [] });
    throw e;
  }
}

// Audit now (admins): reads the ad account's settings from Meta (GET only).
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const ctx = await context(req, "admin");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  if (!rateLimit(`meta-audit:${me.sessionUserId}`, 3, 60_000).allowed) {
    return NextResponse.json({ error: "Too many audits. Try again in a minute." }, { status: 429 });
  }
  const body = (await req.json().catch(() => null)) as { account?: unknown } | null;
  if (!isAdAccountId(body?.account)) return NextResponse.json({ error: "Pick an ad account." }, { status: 400 });
  const cfg = metaConfig(req.nextUrl.origin);
  if ("missing" in cfg) return NextResponse.json({ error: "Meta isn't set up on the server yet." }, { status: 503 });
  try {
    const linked = await linkedMetaAccounts(me.id, client.id);
    if (!linked.some((a) => a.id === body!.account)) return NextResponse.json({ error: "That ad account isn't linked to this client." }, { status: 404 });
    const conn = await getMetaConnection(me.id);
    if (!conn?.token || conn.needsReconnect) return NextResponse.json({ error: "Reconnect Meta on the Integrations page, then try again.", code: "reconnect" }, { status: 409 });
    const result = await auditAccount(me.id, body!.account as string, conn.token, cfg.appSecret);
    if (result === "setup") return NextResponse.json({ error: "Run supabase/migrations/20261230_meta_ads_audit.sql in Supabase first.", code: "setup" }, { status: 500 });
    if (result !== "ok") {
      const msg =
        result.kind === "auth"
          ? "Meta stopped accepting the login. Reconnect Meta on the Integrations page."
          : result.kind === "rate"
            ? "Meta asked us to slow down. Try again in a few minutes."
            : result.kind === "permission"
              ? "This Meta login can't read the ad account's settings."
              : `Meta returned an error (${result.code ?? result.status}). Try again later.`;
      return NextResponse.json({ error: msg }, { status: 502 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof MetaSetupError) return NextResponse.json({ error: "Run the Meta migrations in Supabase first.", code: "setup" }, { status: 500 });
    throw e;
  }
}
