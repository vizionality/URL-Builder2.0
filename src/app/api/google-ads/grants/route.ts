import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { recordActivity } from "@/lib/activity-store";
import { AdsReportTooLargeError, AdsSetupError, linkedAccounts, tickGrantChecklist } from "@/lib/google-ads-store";
import { grantData } from "@/lib/ad-grants-data";
import { MANUAL_RULES, isManualRuleId } from "@/lib/ad-grants";

// Ad Grants Health: a client's Google Ad Grants accounts checked against the
// program's rules, month by month from the synced campaign rows, the account
// structure the last sync read and the hand checklist (never a Google Ads
// request here). Any team member; share links get nothing.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  try {
    const linked = await linkedAccounts(me.id, client.id);
    if (linked.length && !("ad_grants" in linked[0])) return NextResponse.json({ state: "setup", accounts: [] });
    const grants = linked.filter((a) => a.ad_grants);
    const accounts = grants.map((a) => ({ customerId: a.customer_id, name: a.name, currencyCode: a.currency_code, timeZone: a.time_zone }));
    if (!grants.length) return NextResponse.json({ state: "no_grants", accounts });

    const wanted = req.nextUrl.searchParams.get("account");
    const a = grants.find((g) => g.customer_id === wanted) ?? grants[0];
    const base = { accounts, account: a.customer_id, currency: a.currency_code, timeZone: a.time_zone, status: a.status };
    if (!a.backfilled_at) return NextResponse.json({ state: "waiting", ...base });

    const { check, ...g } = await grantData(me.id, a);
    return NextResponse.json({
      state: "ok",
      ...base,
      // The grant is in US dollars: the budget check needs an account that bills in them.
      budgetApplies: a.currency_code === "USD",
      ...g,
      updatedAt: a.last_synced_at,
      ...check,
    });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ state: "setup", accounts: [] });
    if (e instanceof AdsReportTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

// Ticks one of the hand-checked rules on an Ad Grants account as checked today
// (the account's own date). Analysts and up; JSON only. Nothing is sent to
// Google Ads.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { customerId?: unknown; rule?: unknown } | null;
  if (!body || typeof body.customerId !== "string" || !isManualRuleId(body.rule)) {
    return NextResponse.json({ error: "Pick an account and a rule." }, { status: 400 });
  }
  try {
    const a = (await linkedAccounts(me.id, client.id)).find((x) => x.customer_id === body.customerId && x.ad_grants);
    if (!a) return NextResponse.json({ error: "That isn't one of this client's Ad Grants accounts." }, { status: 404 });
    const { today } = await grantData(me.id, a, 1);
    await tickGrantChecklist(me.id, a.customer_id, body.rule, today, { id: me.sessionUserId, email: me.email || null });
    const rule = MANUAL_RULES.find((r) => r.id === body.rule)!;
    recordActivity(me, "ads.grants_checked", { account: { id: a.customer_id, name: a.name }, rule: rule.title }, client);
    const { checklist } = await grantData(me.id, a, 1);
    return NextResponse.json({ ok: true, checklist });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 503 });
    throw e;
  }
}
