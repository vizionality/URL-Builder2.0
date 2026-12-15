import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { listGoogleAccounts } from "@/lib/google-accounts";
import { getGa4Connection } from "@/lib/ga4-connection";
import { ADS_SCOPE, getAccessToken } from "@/lib/google-oauth";
import {
  AdsApiError,
  adsAccess,
  adsUsage,
  clientAdsStatus,
  discoverAdsAccounts,
  ga4LinkedAdsIds,
  syncAccounts,
} from "@/lib/google-ads";
import { AdsSetupError, GRANTS_MIGRATION, linkedAccounts, saveClientAccounts, setAdGrants, type LinkInput } from "@/lib/google-ads-store";
import { isJsonRequest } from "@/lib/request-guard";
import { recordActivity } from "@/lib/activity-store";
import { MAX_LINKED_ACCOUNTS, adsStatusMessage, formatCustomerId, isTimeZone, normalizeCustomerId, statusForKind } from "@/lib/google-ads-core";

export const maxDuration = 60;

async function adminAndClient(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(me, "admin");
  if (denied) return { error: denied };
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  return { me, client };
}

function setupError(e: unknown) {
  if (e instanceof AdsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 500 });
  throw e;
}

// Setup page picker. Without ?discover=1: the client's Google logins and
// whether the chosen one has granted Google Ads (no Ads requests). With it:
// every Ads account that login can reach (a few Ads requests), plus the ones
// already linked to the client's GA4 property, pre-ticked by the page.
export async function GET(req: NextRequest) {
  const ctx = await adminAndClient(req);
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;

  let linked: string[];
  let linkedLogin: string | null;
  try {
    const rows = await linkedAccounts(me.id, client.id);
    linked = rows.map((a) => a.customer_id);
    linkedLogin = rows[0]?.google_account_id ?? null;
  } catch (e) {
    return setupError(e);
  }

  const logins = await listGoogleAccounts(me.id).catch(() => []);
  const wanted = req.nextUrl.searchParams.get("login");
  const login =
    logins.find((l) => l.id === wanted) ??
    logins.find((l) => l.id === linkedLogin) ??
    logins.find((l) => l.id === client.google_account_id) ??
    logins[0] ??
    null;
  const loginList = logins.map((l) => ({
    id: l.id,
    email: l.email,
    hasAds: l.scopes ? l.scopes.includes(ADS_SCOPE) : null,
    needsReconnect: Boolean(l.needs_reconnect_at),
  }));
  const base = { loginId: login?.id ?? null, linked };
  if (!login) return NextResponse.json({ ...base, logins: loginList, state: "no_logins" });

  const access = await adsAccess(me.id, login);
  if ("problem" in access) {
    return NextResponse.json({
      ...base,
      logins: loginList.map((l) => (l.id === login.id ? { ...l, needsReconnect: access.problem === "needs_reconnect" } : l)),
      state: access.problem === "needs_reconnect" ? "needs_reconnect" : "error",
      error: access.problem === "unreachable" ? "Couldn't reach Google. Try again in a moment." : undefined,
    });
  }
  const current = loginList.map((l) => (l.id === login.id ? { ...l, hasAds: access.hasAds, needsReconnect: false } : l));
  if (!access.hasAds) return NextResponse.json({ ...base, logins: current, state: "needs_ads_scope" });
  if (req.nextUrl.searchParams.get("discover") !== "1") return NextResponse.json({ ...base, logins: current, state: "ready" });

  const suggested = await (async () => {
    if (!client.property_id) return [];
    const conn = await getGa4Connection(me.id, client.slug).catch(() => null);
    const token = conn?.refresh_token ? await getAccessToken(conn.refresh_token).catch(() => null) : null;
    return token ? ga4LinkedAdsIds(client.property_id, token).catch(() => []) : [];
  })();

  try {
    const discovery = await discoverAdsAccounts(access.token, me.id);
    return NextResponse.json({ ...base, logins: current, state: "ok", ...discovery, suggested, usage: await adsUsage() });
  } catch (e) {
    if (!(e instanceof AdsApiError)) throw e;
    // A login with no Google Ads accounts at all.
    if (e.code === "NOT_ADS_USER") {
      return NextResponse.json({ ...base, logins: current, state: "ok", accounts: [], managers: [], skipped: [], truncated: false, suggested, usage: await adsUsage() });
    }
    const status = statusForKind(e.kind);
    return NextResponse.json({
      ...base,
      logins: current,
      state: e.kind === "scope" ? "needs_ads_scope" : e.kind === "auth" ? "needs_reconnect" : "error",
      error: status === "error" ? `Google Ads returned an error (${e.code ?? e.kind}). Try again later.` : adsStatusMessage(status, login.email),
      usage: await adsUsage().catch(() => null),
    });
  }
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

// Saves which Ads accounts the client shows and the login that reads them,
// then fills new accounts (90 days) and re-checks ones that changed login or
// had a problem, so the page shows real statuses straight away. Anything that
// doesn't fit in the time left is picked up by the nightly sync.
export async function PUT(req: NextRequest) {
  const ctx = await adminAndClient(req);
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;

  const body = await req.json().catch(() => ({}));
  const logins = await listGoogleAccounts(me.id).catch(() => []);
  const login = logins.find((l) => l.id === body?.loginId);
  if (!login) return NextResponse.json({ error: "Pick a Google login." }, { status: 400 });
  const raw: unknown[] = Array.isArray(body?.accounts) ? body.accounts : [];
  if (raw.length > MAX_LINKED_ACCOUNTS) return NextResponse.json({ error: `Link up to ${MAX_LINKED_ACCOUNTS} Ads accounts per client.` }, { status: 400 });

  const accounts = new Map<string, LinkInput>();
  for (const item of raw) {
    const a = (item ?? {}) as Record<string, unknown>;
    const customerId = normalizeCustomerId(a.customerId);
    const loginCustomerId = a.loginCustomerId == null ? null : normalizeCustomerId(a.loginCustomerId);
    if (!customerId || (a.loginCustomerId != null && !loginCustomerId)) {
      return NextResponse.json({ error: "One of the accounts has an invalid ID." }, { status: 400 });
    }
    const currency = text(a.currencyCode, 3);
    accounts.set(customerId, {
      customerId,
      loginCustomerId,
      name: text(a.name, 120) ?? formatCustomerId(customerId),
      currencyCode: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
      timeZone: isTimeZone(a.timeZone) ? a.timeZone : null,
    });
  }

  try {
    const before = new Map((await linkedAccounts(me.id, client.id)).map((a) => [a.customer_id, a]));
    // Linked accounts this login can't list, kept as they are.
    const keep = (Array.isArray(body?.keep) ? body.keep : [])
      .map(normalizeCustomerId)
      .filter((id: string | null): id is string => id !== null && before.has(id) && !accounts.has(id));
    if (accounts.size + keep.length > MAX_LINKED_ACCOUNTS) {
      return NextResponse.json({ error: `Link up to ${MAX_LINKED_ACCOUNTS} Ads accounts per client.` }, { status: 400 });
    }
    await saveClientAccounts(me.id, client.id, login.id, [...accounts.values()], keep);
    const after = await linkedAccounts(me.id, client.id);
    const linkedNow = new Set(after.map((a) => a.customer_id));
    const added = after.filter((a) => !before.has(a.customer_id)).map((a) => ({ id: a.customer_id, name: a.name }));
    const removed = [...before.values()].filter((a) => !linkedNow.has(a.customer_id)).map((a) => ({ id: a.customer_id, name: a.name }));
    if (added.length || removed.length) recordActivity(me, "sources.ads_accounts", { login: login.email, added, removed }, client);
    const toSync = after.filter(
      (a) => !a.backfilled_at || a.status !== "ok" || before.get(a.customer_id)?.google_account_id !== a.google_account_id
    );
    const { outcomes, remaining } = await syncAccounts(toSync, "interactive", 25_000);
    return NextResponse.json({
      ok: true,
      synced: outcomes.length,
      remaining,
      accounts: await clientAdsStatus(me.id, client.id, true),
      usage: await adsUsage(),
    });
  } catch (e) {
    return setupError(e);
  }
}

// Marks a linked account as a Google Ad Grants account, or not (admins, JSON
// only). Only the app's own row changes: nothing is sent to Google Ads.
export async function PATCH(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const ctx = await adminAndClient(req);
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const body = await req.json().catch(() => ({}));
  const customerId = normalizeCustomerId(body?.customerId);
  if (!customerId || typeof body?.adGrants !== "boolean") {
    return NextResponse.json({ error: "Send customerId and adGrants." }, { status: 400 });
  }
  try {
    const account = (await linkedAccounts(me.id, client.id)).find((a) => a.customer_id === customerId);
    if (!account) return NextResponse.json({ error: "That account isn't linked to this client." }, { status: 404 });
    if (!("ad_grants" in account)) throw new AdsSetupError(GRANTS_MIGRATION);
    if (account.ad_grants !== body.adGrants) {
      await setAdGrants(me.id, customerId, body.adGrants);
      recordActivity(me, "sources.ad_grants", { account: { id: customerId, name: account.name }, on: body.adGrants }, client);
    }
    return NextResponse.json({ ok: true, accounts: await clientAdsStatus(me.id, client.id, true) });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 503 });
    throw e;
  }
}
