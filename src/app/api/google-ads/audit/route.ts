import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug, updateClient } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { recordActivity } from "@/lib/activity-store";
import { AdsSetupError, auditSnapshotRow, linkedAccounts, type AdsAccountRow } from "@/lib/google-ads-store";
import { auditNow } from "@/lib/google-ads";
import { DEFAULT_TRACKING_TEMPLATE, accountChecks, auditTotals, campaignRows, cleanTemplate } from "@/lib/campaign-audit";

export const maxDuration = 60;

// The accounts the audit covers: every linked account that isn't marked as an
// Ad Grants account (Ad Grants Health checks those).
const audited = (linked: AdsAccountRow[]) => linked.filter((a) => !a.ad_grants);

// Campaign Audit: a client's Google Ads accounts scored from the snapshot the
// last sync read (never a Google Ads request here). Any team member; share
// links get nothing.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  const setupTemplate = !("audit_tracking_template" in client);
  const expected = client.audit_tracking_template ?? null;
  const template = { expected, defaultTemplate: DEFAULT_TRACKING_TEMPLATE };

  try {
    const list = audited(await linkedAccounts(me.id, client.id));
    const accounts = list.map((a) => ({ customerId: a.customer_id, name: a.name }));
    if (!list.length) return NextResponse.json({ state: "no_accounts", accounts, ...template });
    const wanted = req.nextUrl.searchParams.get("account");
    const a = list.find((x) => x.customer_id === wanted) ?? list[0];
    const row = await auditSnapshotRow(me.id, a.customer_id);
    const base = { accounts, account: a.customer_id, ...template, error: row?.error ?? null };
    if (setupTemplate) return NextResponse.json({ state: "setup", accounts });
    if (!row?.snapshot) return NextResponse.json({ state: "waiting", ...base });
    const account = accountChecks(row.snapshot, expected);
    const campaigns = campaignRows(row.snapshot);
    return NextResponse.json({
      state: "ok",
      ...base,
      readAt: row.read_at,
      accountName: row.snapshot.account.name,
      checks: account,
      campaigns,
      totals: auditTotals(account, campaigns),
    });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ state: "setup", accounts: [] });
    throw e;
  }
}

// Admins, JSON only: `run` reads one account's audit now (SELECT only, nothing
// changes in Google Ads); `template` saves the tracking template the client
// expects (blank: the app's default).
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { action?: unknown; customerId?: unknown; template?: unknown } | null;

  if (body?.action === "template") {
    if (!("audit_tracking_template" in client)) {
      return NextResponse.json({ error: "Run supabase/migrations/20261221_campaign_audit.sql in Supabase first.", code: "setup" }, { status: 503 });
    }
    const to = cleanTemplate(body.template);
    const from = client.audit_tracking_template ?? null;
    if (to !== from) {
      await updateClient(me.id, client.slug, { audit_tracking_template: to });
      recordActivity(me, "sources.audit_template", { from, to }, client);
    }
    return NextResponse.json({ ok: true, expected: to });
  }

  if (body?.action === "run") {
    try {
      const a = audited(await linkedAccounts(me.id, client.id)).find((x) => x.customer_id === body.customerId);
      if (!a) return NextResponse.json({ error: "That account isn't audited for this client." }, { status: 404 });
      const r = await auditNow(a);
      if (r.error) return NextResponse.json({ error: r.error }, { status: 502 });
      return NextResponse.json({ ok: true });
    } catch (e) {
      if (e instanceof AdsSetupError) {
        return NextResponse.json({ error: "Run supabase/migrations/20261221_campaign_audit.sql in Supabase first.", code: "setup" }, { status: 503 });
      }
      throw e;
    }
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
