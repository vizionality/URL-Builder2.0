import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { billingFilter } from "@/lib/billing-store";
import { adsUsage, syncAccounts } from "@/lib/google-ads";
import { AdsSetupError, accountsToSync, pruneAdsCalls, pruneAudienceDaily, pruneImageDaily, pruneSearchTerms } from "@/lib/google-ads-store";
import { MediaSetupError, pruneUnsavedUploads } from "@/lib/media-store";
import { ActivitySetupError, pruneActivity } from "@/lib/activity-store";
import { withoutEndedTrials } from "@/lib/trial-syncs";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Nightly Google Ads sync: every linked account, most overdue first (90 days
// the first time, 30 days once a week, else the last 3), campaigns then
// search terms, then images with the time left. Stops before the app's daily
// request budget and after ~45 seconds; whatever is left goes first the next
// night. First deletes request log rows older than 30 days, search-term,
// image and audience result days older than 120, Media Library files a day old that no
// saved image uses (for up to 5 seconds) and activity log entries older than
// 2 years, so the cleanup runs even when the sync fails. Accounts whose free
// trial has ended are skipped (lib/trial-syncs.ts).
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const pruned = await pruneAdsCalls().catch((e) => {
    console.error("google-ads cron: request log cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  // Fails (and is skipped) until the search-term migration has run.
  const prunedTerms = await pruneSearchTerms().catch((e) => {
    if (!(e instanceof AdsSetupError)) console.error("google-ads cron: search term cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  // Skipped the same way until the Media Library migration has run.
  const prunedImages = await pruneImageDaily().catch((e) => {
    if (!(e instanceof AdsSetupError)) console.error("google-ads cron: image result cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  // Skipped the same way until the audiences migration has run.
  const prunedAudiences = await pruneAudienceDaily().catch((e) => {
    if (!(e instanceof AdsSetupError)) console.error("google-ads cron: audience result cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  // Skipped the same way until the Media Library migration has made the bucket.
  const prunedUploads = await pruneUnsavedUploads(Date.now() + 5_000).catch((e) => {
    if (!(e instanceof MediaSetupError)) console.error("google-ads cron: unsaved upload cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  // Skipped the same way until the activity log migration has run.
  const prunedActivity = await pruneActivity().catch((e) => {
    if (!(e instanceof ActivitySetupError)) console.error("google-ads cron: activity log cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  try {
    const { rows: current, paused } = await withoutEndedTrials(await accountsToSync(), (a) => a.owner_id);
    // Accounts whose subscription has ended are skipped too (lib/billing.ts).
    const billed = await billingFilter(current.map((a) => a.owner_id)).catch(() => () => true);
    const accounts = current.filter((a) => billed(a.owner_id));
    const { outcomes, remaining } = await syncAccounts(accounts, "sync", 45_000);
    const summary = {
      pruned,
      prunedTerms,
      prunedImages,
      prunedAudiences,
      prunedUploads,
      prunedActivity,
      accounts: accounts.length,
      pausedAfterTrial: paused,
      synced: outcomes.length,
      ok: outcomes.filter((o) => o.status === "ok").length,
      rows: outcomes.reduce((n, o) => n + o.rows, 0),
      termRows: outcomes.reduce((n, o) => n + o.termRows, 0),
      imageRows: outcomes.reduce((n, o) => n + o.imageRows, 0),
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
