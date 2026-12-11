import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { adsUsage, syncAccounts } from "@/lib/google-ads";
import { AdsSetupError, accountsToSync, pruneAdsCalls } from "@/lib/google-ads-store";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Vercel Cron (vercel.json) sends "Authorization: Bearer <CRON_SECRET>".
function authorized(req: Request): boolean {
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET}`);
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}

// Nightly Google Ads sync: every linked account, most overdue first (90 days
// the first time, 30 days once a week, else the last 3). Stops before the
// app's daily request budget and after ~45 seconds; whatever is left goes
// first the next night. First deletes request log rows older than 30 days, so
// the cleanup runs even when the sync fails.
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const pruned = await pruneAdsCalls().catch((e) => {
    console.error("google-ads cron: request log cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  try {
    const accounts = await accountsToSync();
    const { outcomes, remaining } = await syncAccounts(accounts, "sync", 45_000);
    const summary = {
      pruned,
      accounts: accounts.length,
      synced: outcomes.length,
      ok: outcomes.filter((o) => o.status === "ok").length,
      rows: outcomes.reduce((n, o) => n + o.rows, 0),
      problems: outcomes.filter((o) => o.status !== "ok").map((o) => ({ customerId: o.customerId, status: o.status })),
      remaining,
      usage: await adsUsage().catch(() => null),
    };
    console.log("google-ads cron:", JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ error: e.message }, { status: 500 });
    console.error("google-ads cron failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Sync failed." }, { status: 500 });
  }
}
