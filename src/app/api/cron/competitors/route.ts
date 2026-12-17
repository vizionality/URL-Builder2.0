import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { billingFilter } from "@/lib/billing-store";
import { listCompetitors, watchedClients, type CompetitorRow } from "@/lib/competitors-store";
import { refreshCompetitor } from "@/lib/competitor-refresh";
import { searchApiConfigured } from "@/lib/searchapi";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// A watched competitor is read again once its last read is this old.
const WEEK_MS = 6.5 * 86_400_000;
// Stop starting new reads after this long (each takes up to about 25 seconds).
const BUDGET_MS = 30_000;

// Competitor Ads' weekly watch (Vercel Cron, daily at 11:00 UTC, before the
// daily email): for each client an admin turned the watch on for, every
// competitor last read a week or more ago is read again, oldest first, until
// the time runs out; the rest wait for the next day. New launches become
// alerts on the Anomalies tab, which the daily email lists.
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!searchApiConfigured()) return NextResponse.json({ skipped: "SEARCHAPI_API_KEY is not set." });
  const started = Date.now();
  const due: { ownerId: string; row: CompetitorRow }[] = [];
  // Accounts whose subscription has ended are skipped (lib/billing.ts).
  const watched = await watchedClients().catch(() => []);
  const billed = await billingFilter(watched.map((c) => c.owner_id)).catch(() => () => true);
  for (const w of watched.filter((c) => billed(c.owner_id))) {
    const rows = await listCompetitors(w.owner_id, w.client_id).catch(() => []);
    for (const row of rows) {
      if (!row.fetched_at || started - Date.parse(row.fetched_at) >= WEEK_MS) due.push({ ownerId: w.owner_id, row });
    }
  }
  due.sort((a, b) => (a.row.fetched_at ?? "").localeCompare(b.row.fetched_at ?? ""));
  let read = 0;
  let launches = 0;
  for (const d of due) {
    if (Date.now() - started > BUDGET_MS) break;
    try {
      const r = await refreshCompetitor(d.ownerId, d.row);
      read += 1;
      launches += r.launches;
    } catch (e) {
      console.error("competitor watch: read failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    }
  }
  return NextResponse.json({ due: due.length, read, launches, left: due.length - read });
}
