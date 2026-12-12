import { getAppUser } from "@/lib/team";
import { clientParam } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { applyBotFilter } from "@/lib/bot-filter";
import { pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import { ga4FailureMessage, runReport } from "@/lib/ga4-api";
import { isIsoDate } from "@/lib/dates";

// Two small GA4 reports for the builder pages, for the client in `client=`,
// without the client's bot filter traffic: sessions by campaign (Campaign
// Sessions) and campaign x source x medium (UTM Options' Import from GA4).
const REPORTS = {
  "campaign-sessions": {
    dimensions: [{ name: "sessionCampaignName" }],
    metrics: [{ name: "sessions" }],
  },
  "utm-breakdown": {
    dimensions: [{ name: "sessionCampaignName" }, { name: "sessionSource" }, { name: "sessionMedium" }],
    metrics: [{ name: "sessions" }],
  },
} as const;
type ReportType = keyof typeof REPORTS;

const isReportType = (v: unknown): v is ReportType => typeof v === "string" && Object.hasOwn(REPORTS, v);

export async function POST(req: NextRequest) {
  const parsed = await req.json().catch(() => null);
  const { startDate, endDate, reportType } = parsed ?? {};
  if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate > endDate) {
    return NextResponse.json({ error: "Pick a start and end date." }, { status: 400 });
  }
  if (!isReportType(reportType)) {
    return NextResponse.json({ error: "Unknown reportType." }, { status: 400 });
  }
  const user = await getAppUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const slug = clientParam(req);
  const conn = await getGa4Connection(user.id, slug);
  if (!conn) {
    return NextResponse.json({ error: "Google Analytics is not connected." }, { status: 501 });
  }
  if (!conn.property_id) {
    return NextResponse.json({ error: "No GA4 property selected." }, { status: 400 });
  }

  let accessToken: string;
  try {
    accessToken = await getAccessToken(conn.refresh_token);
  } catch (err) {
    console.error("GA4 token refresh failed:", err);
    return NextResponse.json({ error: "Google auth expired. Reconnect Google Analytics." }, { status: 401 });
  }

  const filters = parsePageFilters(new URLSearchParams());
  await applyBotFilter(filters, user.id, slug);
  try {
    const raw = await runReport(conn.property_id, accessToken, {
      dateRanges: [{ startDate, endDate }],
      ...REPORTS[reportType],
      ...pageFilterExpr(filters),
    });
    const rows = raw.map((row) => ({
      dimensions: (row.dimensionValues ?? []).map((d) => d.value ?? ""),
      metrics: (row.metricValues ?? []).map((m) => m.value ?? ""),
    }));
    return NextResponse.json({ rows });
  } catch (err) {
    // Log the upstream detail server-side; return a plain message to the client.
    console.error("GA4 report request failed:", err);
    return NextResponse.json({ error: ga4FailureMessage(err) }, { status: 502 });
  }
}
