import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isIsoDate } from "@/lib/dates";
import { pickScope } from "@/lib/google-ads-report";
import { buildWhereWho } from "@/lib/meta-where-who";
import {
  BREAKDOWN_RETENTION_DAYS,
  MetaReportTooLargeError,
  MetaSetupError,
  linkedMetaAccounts,
  metaBreakdownRows,
  metaSyncStates,
} from "@/lib/meta-store";

// The Search Terms page's Meta tab: where (placements) and who (age and
// gender, regions) the ads reached, from the synced breakdown rows only (never a
// Meta request), for one ad account or every linked account in one currency.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const startDate = p.get("startDate") ?? "";
  const endDate = p.get("endDate") ?? "";
  if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate > endDate) {
    return NextResponse.json({ error: "Invalid date range." }, { status: 400 });
  }
  if ((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 >= BREAKDOWN_RETENTION_DAYS) {
    return NextResponse.json({ error: `Pick a range of up to ${BREAKDOWN_RETENTION_DAYS} days: the app keeps these results that long.` }, { status: 400 });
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
    const rows = await metaBreakdownRows(me.id, synced.map((a) => a.id), startDate, endDate);
    const updatedAt = synced.map((a) => a.syncedAt!).sort()[0] ?? null;
    return NextResponse.json({ state: "ok", accounts, scope, startDate, endDate, updatedAt, ...buildWhereWho(rows) });
  } catch (e) {
    if (e instanceof MetaSetupError) return NextResponse.json({ state: "setup", accounts: [] });
    if (e instanceof MetaReportTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
