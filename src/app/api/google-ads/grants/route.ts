import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { todayIn } from "@/lib/dates";
import { AdsReportTooLargeError, AdsSetupError, grantStructure, linkedAccounts, reportRows } from "@/lib/google-ads-store";
import { adsDataEnd, adsDataStart } from "@/lib/google-ads-report";
import { grantCheck, grantFrom } from "@/lib/ad-grants";
import { structureChecks, type StructureState } from "@/lib/ad-grants-structure";

// Ad Grants Health: a client's Google Ad Grants accounts checked against the
// program's rules, month by month from the synced campaign rows, and the
// account structure the last sync read (never a Google Ads request here). Any
// team member; share links get nothing.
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

    const today = todayIn(a.time_zone);
    const dataStart = adsDataStart(a.time_zone, a.backfilled_at);
    const dataEnd = adsDataEnd(a.time_zone, a.last_synced_at);
    let from = grantFrom(today);
    if (dataStart && dataStart > from) from = dataStart;
    const rows = dataEnd && from <= dataEnd ? await reportRows(me.id, [a.customer_id], from, dataEnd) : [];
    const check = grantCheck(rows, { today, dataStart, dataEnd });
    // The account's structure as the last sync read it (20261217 migration).
    const saved = await grantStructure(me.id, a.customer_id).catch((e) => {
      if (e instanceof AdsSetupError) return "setup" as const;
      throw e;
    });
    const structure: StructureState =
      saved === "setup"
        ? { state: "setup" }
        : !saved?.snapshot
          ? { state: "waiting", error: saved?.error ?? null }
          : {
              state: "ok",
              readAt: saved.read_at,
              error: saved.error,
              campaigns: saved.snapshot.campaigns.length,
              checks: structureChecks(saved.snapshot, { usd: a.currency_code === "USD" }),
            };
    return NextResponse.json({
      state: "ok",
      ...base,
      // The grant is in US dollars: the budget check needs an account that bills in them.
      budgetApplies: a.currency_code === "USD",
      today,
      dataStart,
      dataEnd,
      updatedAt: a.last_synced_at,
      ...check,
      structure,
    });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ state: "setup", accounts: [] });
    if (e instanceof AdsReportTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
