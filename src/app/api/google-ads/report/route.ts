import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isIsoDate } from "@/lib/google-ads-core";
import { AdsReportTooLargeError, AdsSetupError, linkedAccounts, reportRows } from "@/lib/google-ads-store";
import { buildAdsReport, pickScope, scopeCoverage } from "@/lib/google-ads-report";
import { previousPeriod } from "@/lib/report";

// Five years: the daily series has one entry per day.
const MAX_RANGE_DAYS = 1830;

// The Google Ads tab, read from the synced tables only (never a Google Ads
// request): totals and the previous period for %Δ, a daily series and the
// campaigns, for one account or every linked account in one currency.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const startDate = p.get("startDate") ?? "";
  const endDate = p.get("endDate") ?? "";
  if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate > endDate) {
    return NextResponse.json({ error: "Invalid date range." }, { status: 400 });
  }
  if ((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 >= MAX_RANGE_DAYS) {
    return NextResponse.json({ error: "Pick a range of up to 5 years." }, { status: 400 });
  }
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  try {
    const linked = await linkedAccounts(me.id, client.id);
    const accounts = linked.map((a) => ({
      customerId: a.customer_id,
      name: a.name,
      currencyCode: a.currency_code,
      timeZone: a.time_zone,
      status: a.status,
      pending: !a.backfilled_at,
      lastSyncedAt: a.last_synced_at,
    }));
    if (!accounts.length) return NextResponse.json({ state: "no_accounts", accounts });

    const scope = pickScope(accounts, { account: p.get("account"), currency: p.get("currency") });
    const synced = linked.filter((a) => scope.customerIds.includes(a.customer_id) && a.backfilled_at);
    if (!synced.length) return NextResponse.json({ state: "waiting", accounts, scope });

    const { dataStart, updatedAt } = scopeCoverage(
      synced.map((a) => ({ timeZone: a.time_zone, backfilledAt: a.backfilled_at, lastSyncedAt: a.last_synced_at }))
    );
    const prev = previousPeriod(startDate, endDate);
    // One read covers both periods: the previous one ends the day before the range.
    const from = dataStart && dataStart > prev.start ? dataStart : prev.start;
    const rows = await reportRows(me.id, synced.map((a) => a.customer_id), from, endDate);
    const report = buildAdsReport(rows, { start: startDate, end: endDate, prevStart: prev.start, prevEnd: prev.end, dataStart });
    return NextResponse.json({ state: "ok", accounts, scope, startDate, endDate, dataStart, updatedAt, ...report });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ state: "setup", accounts: [] });
    if (e instanceof AdsReportTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
