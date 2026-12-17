import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isIsoDate } from "@/lib/dates";
import { previousPeriod } from "@/lib/report";
import { asRoiRows, summarizeSubmissions } from "@/lib/form-submissions";
import { FormsSetupError, submissionRows } from "@/lib/form-submissions-store";
import { summarizeRoi } from "@/lib/donation-roi";
import { adSpend } from "@/lib/donation-ads";

// The Form submissions page (any team member, not share links): the client's
// submissions in the range against the period before, by day, form kind, page
// and campaign, and cost per sign-up against the Google Ads and Meta spend the
// nightly syncs stored (`ads`, null when neither is linked).
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const p = req.nextUrl.searchParams;
  if (p.has("share")) return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  const start = p.get("startDate") ?? "";
  const end = p.get("endDate") ?? "";
  if (!isIsoDate(start) || !isIsoDate(end) || start > end || (Date.parse(end) - Date.parse(start)) / 86_400_000 > 1830) {
    return NextResponse.json({ error: "Pick a range of up to 5 years." }, { status: 400 });
  }
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  try {
    const prev = previousPeriod(start, end);
    const rows = await submissionRows(me.id, client.id, prev.start, end);
    const summary = summarizeSubmissions(rows, { start, end, prevStart: prev.start, prevEnd: prev.end });
    const spend = await adSpend(me.id, client.id, start, end, null);
    const roi = asRoiRows(rows);
    const ads =
      spend.google || spend.meta || spend.notes.length
        ? { google: spend.google, meta: spend.meta, notes: spend.notes, currency: spend.currency, ...summarizeRoi(roi.rows, spend.rows, { start, end, firstSeen: roi.firstSeen }) }
        : null;
    return NextResponse.json({ state: "ok", startDate: start, endDate: end, ...summary, ads });
  } catch (e) {
    if (e instanceof FormsSetupError) return NextResponse.json({ state: "setup" });
    throw e;
  }
}
