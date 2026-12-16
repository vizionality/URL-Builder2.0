import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug, updateClient } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { recordActivity } from "@/lib/activity-store";
import {
  AdsSetupError,
  auditFix,
  auditFixes,
  auditSnapshotRow,
  insertAuditFix,
  linkedAccounts,
  markAuditFixUndone,
  saveAuditSnapshot,
  type AdsAccountRow,
} from "@/lib/google-ads-store";
import { auditNow, updateCampaignSetting } from "@/lib/google-ads";
import { atLeast } from "@/lib/roles";
import {
  DEFAULT_TRACKING_TEMPLATE,
  FIX_KINDS,
  FIX_LABEL,
  MAX_FIX_CAMPAIGNS,
  accountChecks,
  auditTotals,
  campaignRows,
  cleanTemplate,
  fixFor,
  fixValueText,
  isFixKind,
  withFix,
  type AuditSnapshot,
  type FixKind,
} from "@/lib/campaign-audit";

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
    // Fix (admins, once the fixes table exists): what each failing campaign would get.
    const fixesReady = atLeast(me.role, "admin") ? await auditFixes(me.id, a.customer_id).then((f) => f, (e) => (e instanceof AdsSetupError ? null : Promise.reject(e))) : null;
    const fixable: Record<string, Partial<Record<FixKind, { from: string; to: string }>>> = {};
    if (fixesReady) {
      for (const c of row.snapshot.campaigns) {
        for (const kind of FIX_KINDS) {
          const f = fixFor(c, kind, row.snapshot.account, expected);
          if (f) (fixable[c.id] ??= {})[kind] = { from: fixValueText(kind, f.from), to: fixValueText(kind, f.to) };
        }
      }
    }
    return NextResponse.json({
      state: "ok",
      ...base,
      canFix: Boolean(fixesReady),
      fixable,
      fixes: (fixesReady ?? []).map((f) => ({
        id: f.id,
        campaignId: f.campaign_id,
        campaign: f.campaign_name ?? f.campaign_id,
        setting: FIX_LABEL[f.kind],
        from: fixValueText(f.kind, f.from_value),
        to: fixValueText(f.kind, f.to_value),
        status: f.status,
        by: f.applied_by_email,
        at: f.applied_at,
        undoneBy: f.undone_by_email,
        undoneAt: f.undone_at,
      })),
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
  if (body?.action === "fix" || body?.action === "undo") {
    try {
      const list = audited(await linkedAccounts(me.id, client.id));
      if (body.action === "fix") return await fix(me, client, list, body as { customerId?: unknown; campaignIds?: unknown; kind?: unknown });
      return await undo(me, client, list, body as { fixId?: unknown });
    } catch (e) {
      if (e instanceof AdsSetupError) {
        return NextResponse.json({ error: "Run supabase/migrations/20261222_campaign_audit_fixes.sql in Supabase first.", code: "setup" }, { status: 503 });
      }
      throw e;
    }
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}

type Me = NonNullable<Awaited<ReturnType<typeof getAppUser>>>;
type Client = NonNullable<Awaited<ReturnType<typeof getClientBySlug>>>;
const ref = (a: AdsAccountRow) => ({ id: a.customer_id, name: a.name });

// Changes one setting on up to MAX_FIX_CAMPAIGNS campaigns, each still failing
// the check in the last audit read: the location option to Presence, or a
// missing tracking template to the client's expected one. Each change is one
// campaigns:mutate request, recorded with the value it replaced for Undo.
async function fix(me: Me, client: Client, list: AdsAccountRow[], body: { customerId?: unknown; campaignIds?: unknown; kind?: unknown }) {
  const a = list.find((x) => x.customer_id === body.customerId);
  if (!a) return NextResponse.json({ error: "That account isn't audited for this client." }, { status: 404 });
  if (!isFixKind(body.kind)) return NextResponse.json({ error: "Unknown fix." }, { status: 400 });
  const kind = body.kind;
  const ids = Array.isArray(body.campaignIds) ? [...new Set(body.campaignIds.filter((v): v is string => typeof v === "string" && /^\d{1,20}$/.test(v)))] : [];
  if (!ids.length || ids.length > MAX_FIX_CAMPAIGNS) {
    return NextResponse.json({ error: `Pick 1 to ${MAX_FIX_CAMPAIGNS} campaigns.` }, { status: 400 });
  }
  const row = await auditSnapshotRow(me.id, a.customer_id);
  if (!row?.snapshot) return NextResponse.json({ error: "Audit the account first." }, { status: 409 });
  await auditFixes(me.id, a.customer_id, 1); // throws AdsSetupError before any change when the table is missing
  const expected = client.audit_tracking_template ?? null;
  let snapshot: AuditSnapshot = row.snapshot;
  const results: { campaignId: string; campaign: string; ok: boolean; message?: string }[] = [];
  for (const id of ids) {
    const c = snapshot.campaigns.find((x) => x.id === id);
    const f = c ? fixFor(c, kind, snapshot.account, expected) : null;
    if (!c || !f) {
      results.push({ campaignId: id, campaign: c?.name ?? id, ok: false, message: "Nothing to fix any more. Run the audit again to check." });
      continue;
    }
    const r = await updateCampaignSetting(a, id, kind, f.to);
    if (!r.ok) {
      results.push({ campaignId: id, campaign: c.name, ok: false, message: r.message });
      continue;
    }
    await insertAuditFix({
      owner_id: me.id,
      customer_id: a.customer_id,
      campaign_id: id,
      campaign_name: c.name,
      kind,
      from_value: f.from,
      to_value: f.to,
      applied_by: me.sessionUserId,
      applied_by_email: me.email,
    });
    snapshot = withFix(snapshot, id, kind, f.to);
    results.push({ campaignId: id, campaign: c.name, ok: true });
  }
  const done = results.filter((r) => r.ok);
  if (done.length) {
    await saveAuditSnapshot(me.id, a.customer_id, { snapshot, at: row.read_at ?? new Date().toISOString() });
    const to = kind === "presence" ? "Presence" : (expected ?? DEFAULT_TRACKING_TEMPLATE);
    recordActivity(me, "ads.audit_fixed", { account: ref(a), setting: FIX_LABEL[kind], to, campaigns: done.map((r) => r.campaign) }, client);
  }
  return NextResponse.json({ ok: true, results });
}

// Puts back the value a fix replaced, when the campaign still has the value the
// fix set (else someone changed it since, and Undo leaves it).
async function undo(me: Me, client: Client, list: AdsAccountRow[], body: { fixId?: unknown }) {
  const id = typeof body.fixId === "string" && /^[0-9a-f-]{36}$/i.test(body.fixId) ? body.fixId : null;
  const f = id ? await auditFix(me.id, id) : null;
  const a = f ? list.find((x) => x.customer_id === f.customer_id) : null;
  if (!f || !a) return NextResponse.json({ error: "That change isn't found." }, { status: 404 });
  if (f.status !== "applied") return NextResponse.json({ error: "That change was already undone." }, { status: 409 });
  const row = await auditSnapshotRow(me.id, a.customer_id);
  const c = row?.snapshot?.campaigns.find((x) => x.id === f.campaign_id);
  const now = c ? (f.kind === "presence" ? c.geoPositive : (c.trackingTemplate ?? "")) : null;
  if (c && now !== f.to_value) {
    return NextResponse.json({ error: "The campaign's setting changed since this fix, so Undo would overwrite someone's change. Change it in Google Ads instead." }, { status: 409 });
  }
  const r = await updateCampaignSetting(a, f.campaign_id, f.kind, f.from_value);
  if (!r.ok) return NextResponse.json({ error: r.message }, { status: 502 });
  await markAuditFixUndone(me.id, f.id, me.email);
  if (row?.snapshot) await saveAuditSnapshot(me.id, a.customer_id, { snapshot: withFix(row.snapshot, f.campaign_id, f.kind, f.from_value), at: row.read_at ?? new Date().toISOString() });
  recordActivity(me, "ads.audit_undone", { account: ref(a), setting: FIX_LABEL[f.kind], to: fixValueText(f.kind, f.from_value), campaign: f.campaign_name ?? f.campaign_id }, client);
  return NextResponse.json({ ok: true });
}
