import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-store";
import { donorSecret } from "@/lib/donations-key";
import { enSubmission } from "@/lib/engaging-networks";
import type { EnRow, Submission } from "@/lib/form-submissions";
import { FormsSetupError, upsertSubmissions } from "@/lib/form-submissions-store";

const MAX_ROWS = 5000;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Imports older Engaging Networks form submissions from an export file
// (analysts, JSON only, up to 5,000 form rows a request; the browser reads the
// file and sends only the cells kept, in parts). Each email becomes a
// supporter code here and isn't kept. Rows have the same IDs as the nightly
// read's, so days both cover are counted once.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  if (!rateLimit(`forms-import:${me.sessionUserId}`, 30, 60_000).allowed) {
    return NextResponse.json({ error: "Too many imports in a minute. Wait a moment." }, { status: 429 });
  }
  const body = (await req.json().catch(() => null)) as { rows?: unknown; file?: unknown; last?: unknown } | null;
  if (!Array.isArray(body?.rows) || body.rows.length === 0 || body.rows.length > MAX_ROWS) {
    return NextResponse.json({ error: `Send 1 to ${MAX_ROWS.toLocaleString("en-US")} rows.` }, { status: 400 });
  }
  const secret = donorSecret();
  const ok: Submission[] = [];
  let skipped = 0;
  for (const raw of body.rows) {
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    const row: EnRow | null = o
      ? {
          supporterId: str(o.supporterId, 40),
          email: str(o.email, 500),
          created: str(o.created, 40),
          pageId: str(o.pageId, 40),
          type: str(o.type, 10),
          page: str(o.page, 300),
          date: str(o.date, 40),
          time: str(o.time, 20),
          appeal: str(o.appeal, 300),
          utm: (Array.isArray(o.utm) ? o.utm : []).slice(0, 5).map((v) => str(v, 300)),
        }
      : null;
    const s = row ? enSubmission(row, secret) : null;
    if (s) ok.push(s);
    else skipped++;
  }
  try {
    const saved = await upsertSubmissions(me.id, client.id, "engagingnetworks", ok);
    if (body.last === true) {
      const file = typeof body.file === "string" ? body.file.slice(0, 120) : null;
      recordActivity(me, "sources.forms_imported", { file, rows: saved }, client);
    }
    return NextResponse.json({ saved, skipped });
  } catch (e) {
    if (e instanceof FormsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 503 });
    throw e;
  }
}
