import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { getClientBySlug } from "@/lib/clients";
import { todayUtc } from "@/lib/dates";
import { requestUser } from "@/lib/portal";
import { rateLimit } from "@/lib/rate-limit";
import { isReportMonth, portalReport } from "@/lib/client-report";
import { loadReport } from "@/lib/client-report-data";
import { ReportsSetupError, getReportShare, getSummary } from "@/lib/client-report-store";

// GA4, Search Console and the synced Google Ads rows, read in parallel.
export const maxDuration = 60;

// Reports a portal link may open a minute (each one reads GA4, Search Console
// and the database; the browser keeps each month for 5 minutes).
const SHARE_RATE_LIMIT = 10;

const noStore = { headers: { "cache-control": "no-store" } };

// A client's monthly report (`month`, YYYY-MM): GA4 with the client's bot
// filter, the month's goals, Search Console, Google Ads (synced rows only)
// and the posts that went out, against the month before and a year earlier.
// Computed on read, never stored. Any team member who can see the client; a
// portal link (`share=<token>`) only for months shared from the Reports page.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  if (params.has("share")) return sharedReport(req, params);
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const month = params.get("month");
  if (!isReportMonth(month, todayUtc())) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  try {
    const loaded = await loadReport({ ownerId: me.id, client, month, ai: false, signal: req.signal });
    if (!loaded) {
      return NextResponse.json({ error: "This month's report starts after its first full day.", code: "not_started" }, { status: 400 });
    }
    return NextResponse.json(loaded.report, noStore);
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    console.error("Report: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the report. Try again." }, { status: 500 });
  }
}

// A portal link's copy of a shared month: the report as the client sees it
// (portalReport: no setup steps or internal ids) and the summary's text (not
// who wrote it). A month that isn't shared answers 404.
async function sharedReport(req: Request, params: URLSearchParams): Promise<NextResponse> {
  const { user, clientSlug } = await requestUser(req, { allowShare: true });
  if (!user || !clientSlug) return NextResponse.json({ error: "This link isn't active." }, { status: 401 });
  const limit = rateLimit(`report-share:${params.get("share")}`, SHARE_RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many reports opened in a minute. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }
  const month = params.get("month");
  if (!isReportMonth(month, todayUtc())) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  const client = await getClientBySlug(user.id, clientSlug).catch(() => null);
  if (!client) return NextResponse.json({ error: "This link isn't active." }, { status: 404 });
  try {
    if (!(await getReportShare(user.id, client.id, month))) {
      return NextResponse.json({ error: "This month's report isn't shared.", code: "not_shared" }, { status: 404 });
    }
    const [loaded, saved] = await Promise.all([
      loadReport({ ownerId: user.id, client, month, ai: false, signal: req.signal }),
      getSummary(user.id, client.id, month),
    ]);
    if (!loaded) {
      return NextResponse.json({ error: "This month's report starts after its first full day.", code: "not_started" }, { status: 400 });
    }
    return NextResponse.json({ ...portalReport(loaded.report), summary: saved?.summary ?? null }, noStore);
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    if (err instanceof ReportsSetupError) console.warn(err.message);
    else console.error("Shared report: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the report. Try again later." }, { status: 500 });
  }
}
