import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isIsoDate } from "@/lib/dates";
import { previousPeriod } from "@/lib/report";
import { summarizeDonations } from "@/lib/donations";
import { DonationsSetupError, donationRows, firstSeen } from "@/lib/donations-store";
import { summarizeRoi } from "@/lib/donation-roi";
import { adSpend } from "@/lib/donation-ads";

// The Donations page (any team member, not share links): the client's
// donations in the range against the period before, day by day and by
// campaign, and cost per donor against the Google Ads and Meta spend the
// nightly syncs stored (`ads`, null when neither is connected).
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
    const rows = await donationRows(me.id, client.id, prev.start, end);
    const keys = rows.map((r) => r.donor_key).filter((k): k is string => !!k);
    const first = await firstSeen(me.id, client.id, keys);
    const summary = summarizeDonations(rows, { start, end, prevStart: prev.start, prevEnd: prev.end, firstSeen: first });
    const spend = await adSpend(me.id, client.id, start, end, summary.currency);
    const inCurrency = rows.filter((r) => (r.currency ?? "") === (summary.currency ?? ""));
    const ads =
      spend.google || spend.meta || spend.notes.length
        ? { google: spend.google, meta: spend.meta, notes: spend.notes, ...summarizeRoi(inCurrency, spend.rows, { start, end, firstSeen: first }) }
        : null;
    return NextResponse.json({ state: "ok", startDate: start, endDate: end, ...summary, ads });
  } catch (e) {
    if (e instanceof DonationsSetupError) return NextResponse.json({ state: "setup" });
    throw e;
  }
}
