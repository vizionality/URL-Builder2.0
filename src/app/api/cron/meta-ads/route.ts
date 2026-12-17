import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { billingFilter } from "@/lib/billing-store";
import { MetaSetupError, metaAccountsToSync, pruneMetaBreakdowns, pruneUnlinkedMeta, pruneUnlinkedMetaAudits, pruneUnlinkedMetaImages } from "@/lib/meta-store";
import { todayUtc } from "@/lib/dates";
import { syncMetaAccounts } from "@/lib/meta-sync";
import { withoutEndedTrials } from "@/lib/trial-syncs";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Nightly Meta Ads sync (after the Google Ads one): first deletes the results of
// ad accounts no client shows any more, then reads every linked account's
// daily campaign results from Meta (GET only), least recently synced first,
// for about 45 seconds; whatever is left goes first the next night. Accounts
// whose free trial has ended are skipped (lib/trial-syncs.ts).
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    // Breakdown rows past 120 days (skipped until the breakdowns migration has run).
    await pruneMetaBreakdowns(todayUtc()).catch((e) => {
      if (!(e instanceof MetaSetupError)) console.error("meta-ads cron: breakdown cleanup failed:", e instanceof Error ? e.message : e);
    });
    await pruneUnlinkedMetaImages().catch((e) => {
      if (!(e instanceof MetaSetupError)) console.error("meta-ads cron: image cleanup failed:", e instanceof Error ? e.message : e);
    });
    await pruneUnlinkedMetaAudits().catch((e) => {
      if (!(e instanceof MetaSetupError)) console.error("meta-ads cron: audit cleanup failed:", e instanceof Error ? e.message : e);
    });
    const pruned = await pruneUnlinkedMeta();
    const { rows: current, paused } = await withoutEndedTrials(await metaAccountsToSync(), (a) => a.ownerId);
    // Accounts whose subscription has ended are skipped too (lib/billing.ts).
    const billed = await billingFilter(current.map((a) => a.ownerId)).catch(() => () => true);
    const accounts = current.filter((a) => billed(a.ownerId));
    const { outcomes, remaining } = await syncMetaAccounts(accounts, 45_000);
    const summary = {
      pruned,
      accounts: accounts.length,
      pausedAfterTrial: paused,
      synced: outcomes.length,
      ok: outcomes.filter((o) => o.status === "ok").length,
      rows: outcomes.reduce((n, o) => n + o.rows, 0),
      problems: outcomes.filter((o) => o.status !== "ok").map((o) => ({ adAccountId: o.adAccountId, status: o.status })),
      remaining,
    };
    console.log("meta-ads cron:", JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (e) {
    if (e instanceof MetaSetupError) return NextResponse.json({ error: e.message }, { status: 500 });
    console.error("meta-ads cron failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Sync failed." }, { status: 500 });
  }
}
