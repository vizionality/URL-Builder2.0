import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { billingFilter } from "@/lib/billing-store";
import { DonationsSetupError, allConnections } from "@/lib/donations-store";
import { syncConnection } from "@/lib/donations-sync";
import { withoutEndedTrials } from "@/lib/trial-syncs";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Nightly donations sync: each connected platform, least recently synced
// first, for about 45 seconds (GET only); the rest go first the next night.
// Connections whose owner's free trial has ended are skipped (lib/trial-syncs.ts).
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const { rows: current, paused } = await withoutEndedTrials(await allConnections(), (c) => c.ownerId);
    // Accounts whose subscription has ended are skipped too (lib/billing.ts).
    const billed = await billingFilter(current.map((c) => c.ownerId)).catch(() => () => true);
    const conns = current.filter((c) => billed(c.ownerId));
    const deadline = Date.now() + 45_000;
    const results: { status: string }[] = [];
    for (const c of conns) {
      if (Date.now() > deadline) break;
      results.push(await syncConnection(c));
    }
    const summary = { connections: conns.length, pausedAfterTrial: paused, synced: results.length, ok: results.filter((r) => r.status === "ok").length, problems: results.filter((r) => r.status !== "ok").length };
    console.log("donations cron:", JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (e) {
    if (e instanceof DonationsSetupError) return NextResponse.json({ error: e.message }, { status: 500 });
    console.error("donations cron failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Sync failed." }, { status: 500 });
  }
}
