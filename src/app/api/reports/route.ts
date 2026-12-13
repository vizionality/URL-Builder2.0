import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { todayUtc } from "@/lib/dates";
import { isReportMonth } from "@/lib/client-report";
import { loadReport } from "@/lib/client-report-data";

// GA4, Search Console and the synced Google Ads rows, read in parallel.
export const maxDuration = 60;

// A client's monthly report (`month`, YYYY-MM): GA4 with the client's bot
// filter, the month's goals, Search Console, Google Ads (synced rows only)
// and the posts that went out, against the month before and a year earlier.
// Computed on read, never stored. Any team member who can see the client; not
// on shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const month = new URL(req.url).searchParams.get("month");
  if (!isReportMonth(month, todayUtc())) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  try {
    const loaded = await loadReport({ ownerId: me.id, client, month, ai: false, signal: req.signal });
    if (!loaded) {
      return NextResponse.json({ error: "This month's report starts after its first full day.", code: "not_started" }, { status: 400 });
    }
    return NextResponse.json(loaded.report, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    console.error("Report: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the report. Try again." }, { status: 500 });
  }
}
