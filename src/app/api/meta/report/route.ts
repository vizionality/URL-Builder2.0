import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isIsoDate } from "@/lib/dates";
import { pickScope } from "@/lib/google-ads-report";
import { buildMetaReport, metaDataEnd } from "@/lib/meta-report";
import { previousPeriod } from "@/lib/report";
import {
  MetaReportTooLargeError,
  MetaSetupError,
  linkedMetaAccounts,
  metaFirstDays,
  metaReportRows,
  metaSyncStates,
} from "@/lib/meta-store";

const MAX_RANGE_DAYS = 1830;

// The Meta Ads tab, read from the synced tables only (never a Meta request):
// totals and the previous period for %Δ, a daily series and the campaigns, for
// one ad account or every linked account in one currency.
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
    const linked = await linkedMetaAccounts(me.id, client.id);
    const states = await metaSyncStates(me.id, linked.map((a) => a.id));
    const accounts = linked.map((a) => {
      const s = states.find((x) => x.ad_account_id === a.id);
      return { id: a.id, name: a.name, currency: a.currency, timeZone: a.timeZone, status: s?.status ?? "pending", syncedAt: s?.synced_at ?? null };
    });
    if (!accounts.length) return NextResponse.json({ state: "no_accounts", accounts });

    const picked = pickScope(
      accounts.map((a) => ({ customerId: a.id, currencyCode: a.currency })),
      { account: p.get("account"), currency: p.get("currency") }
    );
    const scope = { account: picked.account, currency: picked.currency, ids: picked.customerIds };
    const synced = accounts.filter((a) => scope.ids.includes(a.id) && a.syncedAt);
    if (!synced.length) return NextResponse.json({ state: "waiting", accounts, scope });

    const firsts = await metaFirstDays(me.id, synced.map((a) => a.id));
    // The first day every account in view has data for; accounts without rows
    // yet don't hold the others back.
    const dataStart = [...firsts.values()].sort().pop() ?? null;
    let updatedAt: string | null = null;
    let dataEnd: string | null = null;
    for (const a of synced) {
      if (!updatedAt || Date.parse(a.syncedAt!) < Date.parse(updatedAt)) updatedAt = a.syncedAt;
      const end = metaDataEnd(a.timeZone, a.syncedAt);
      if (end && (!dataEnd || end < dataEnd)) dataEnd = end;
    }
    const prev = previousPeriod(startDate, endDate);
    const from = dataStart && dataStart > prev.start ? dataStart : prev.start;
    const rows = await metaReportRows(me.id, synced.map((a) => a.id), from, endDate);
    const report = buildMetaReport(rows, { start: startDate, end: endDate, prevStart: prev.start, prevEnd: prev.end, dataStart });
    return NextResponse.json({ state: "ok", accounts, scope, startDate, endDate, dataStart, dataEnd, updatedAt, ...report });
  } catch (e) {
    if (e instanceof MetaSetupError) return NextResponse.json({ state: "setup", accounts: [] });
    if (e instanceof MetaReportTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
