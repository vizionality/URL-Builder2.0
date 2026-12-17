import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { donorSecret } from "@/lib/donations-key";
import { importedDonation } from "@/lib/donations-server";
import type { CsvField, Donation, ImportRow } from "@/lib/donations";
import { DonationsSetupError, deleteDonations, upsertDonations } from "@/lib/donations-store";

const MAX_ROWS = 5000;
const FIELDS: CsvField[] = ["id", "date", "amount", "currency", "recurring", "email", "campaign", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "url"];

// Imports donations from a CSV (analysts, JSON only, up to 5,000 rows a
// request; the browser sends a big file in parts). Each row's email becomes a
// donor code here and isn't kept. DELETE removes every imported donation.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  if (!rateLimit(`donations-import:${me.sessionUserId}`, 20, 60_000).allowed) {
    return NextResponse.json({ error: "Too many imports in a minute. Wait a moment." }, { status: 429 });
  }
  const body = (await req.json().catch(() => null)) as { rows?: unknown; order?: unknown; file?: unknown; last?: unknown } | null;
  if (!Array.isArray(body?.rows) || body.rows.length === 0 || body.rows.length > MAX_ROWS) {
    return NextResponse.json({ error: `Send 1 to ${MAX_ROWS.toLocaleString("en-US")} rows.` }, { status: 400 });
  }
  const order = body.order === "dmy" ? "dmy" : "mdy";
  const secret = donorSecret();
  const ok: Donation[] = [];
  let skipped = 0;
  for (const raw of body.rows) {
    if (!raw || typeof raw !== "object") {
      skipped++;
      continue;
    }
    const row: ImportRow = {};
    for (const f of FIELDS) {
      const v = (raw as Record<string, unknown>)[f];
      if (typeof v === "string" && v.trim()) row[f] = v.trim().slice(0, 2000);
    }
    const d = importedDonation(row, secret, order);
    if ("error" in d) skipped++;
    else ok.push(d);
  }
  try {
    const saved = await upsertDonations(me.id, client.id, "csv", ok);
    if (body.last === true) {
      const file = typeof body.file === "string" ? body.file.slice(0, 120) : null;
      recordActivity(me, "sources.donations_imported", { file, rows: saved }, client);
    }
    return NextResponse.json({ saved, skipped });
  } catch (e) {
    if (e instanceof DonationsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 503 });
    throw e;
  }
}

export async function DELETE(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  try {
    await deleteDonations(me.id, client.id, "csv");
    recordActivity(me, "sources.donations_import_removed", {}, client);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof DonationsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 503 });
    throw e;
  }
}
