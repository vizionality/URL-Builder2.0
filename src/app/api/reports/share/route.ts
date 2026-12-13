import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { todayUtc } from "@/lib/dates";
import { atLeast } from "@/lib/roles";
import { isReportMonth } from "@/lib/client-report";
import { ReportsSetupError, listReportShares, shareReport, unshareReport } from "@/lib/client-report-store";
import { listActiveShares } from "@/lib/portal";
import { recordActivity } from "@/lib/activity-store";

const noStore = { headers: { "cache-control": "no-store" } };

function failure(err: unknown, what: string): NextResponse {
  if (err instanceof ReportsSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Report sharing: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}

// The client's months shown in its portal links (any team member who can see
// the client) and, for analysts and admins, its active portal links, newest
// first, for Copy link (the same people the Client portal page lists them
// to). Not on shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  try {
    const months = await listReportShares(me.id, client.id);
    const links = atLeast(me.role, "analyst")
      ? (await listActiveShares(me.id, client.slug)).map(({ token, hasPassword, createdAt }) => ({ token, hasPassword, createdAt }))
      : null;
    return NextResponse.json({ months, links }, noStore);
  } catch (err) {
    return failure(err, "load the shared months");
  }
}

// Shows a month's report in the client's portal links (analysts and admins,
// JSON only). Sharing a month that's already shared changes nothing.
export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const month = body.month;
  if (!isReportMonth(month, todayUtc())) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  try {
    const { created } = await shareReport(me.id, client.id, month, me.email || null);
    if (created) recordActivity(me, "sharing.report_shown", { month }, client);
    return NextResponse.json({ months: await listReportShares(me.id, client.id) }, noStore);
  } catch (err) {
    return failure(err, "share the report");
  }
}

// Stops showing a month's report in the client's portal links (analysts and
// admins, JSON only). The report and its summary stay.
export async function DELETE(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const month = body.month;
  if (!isReportMonth(month, todayUtc())) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  try {
    if (await unshareReport(me.id, client.id, month)) recordActivity(me, "sharing.report_hidden", { month }, client);
    return NextResponse.json({ months: await listReportShares(me.id, client.id) }, noStore);
  } catch (err) {
    return failure(err, "stop sharing the report");
  }
}
