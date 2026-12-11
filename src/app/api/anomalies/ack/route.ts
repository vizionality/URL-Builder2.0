import { NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { getGa4Connection } from "@/lib/ga4-connection";
import { isIsoDate } from "@/lib/google-ads-core";
import { daysBetween } from "@/lib/indicators/dates";
import { setSignalsAcknowledged } from "@/lib/indicators/store";
import { AnomalySetupError, deleteAnomalyAck, saveAnomalyAck } from "@/lib/anomaly-store";
import { isAckableId, parseGa4BreakId } from "@/lib/anomalies";

// POST { id, through } acknowledges an alert on the Anomalies tab; DELETE
// with the same body reopens it. A GA4 level shift also marks its Signals rows
// (fired from the episode's start through `through`, its last signal).
export async function POST(request: Request) {
  return setAck(request, true);
}

export async function DELETE(request: Request) {
  return setAck(request, false);
}

async function setAck(request: Request, on: boolean) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(request)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  let body: { id?: unknown; through?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!isAckableId(body.id)) return NextResponse.json({ error: "This alert can't be acknowledged." }, { status: 400 });
  const id = body.id;

  const shift = parseGa4BreakId(id);
  try {
    if (shift) {
      const through =
        isIsoDate(body.through) && body.through >= shift.startedOn && daysBetween(shift.startedOn, body.through) <= 400 ? body.through : shift.startedOn;
      // The property comes from the server-side connection, never the request.
      const conn = await getGa4Connection(me.id, client.slug);
      if (conn?.property_id) await setSignalsAcknowledged(me.id, conn.property_id, shift.metric, shift.direction, shift.startedOn, through, on);
    }
    if (on) await saveAnomalyAck(me.id, client.id, id, me.email || null);
    else await deleteAnomalyAck(me.id, client.id, id);
  } catch (e) {
    // Without the table, a GA4 shift is still marked on its Signals rows.
    if (e instanceof AnomalySetupError) {
      if (shift) return NextResponse.json({ ok: true, acknowledgedAt: on ? new Date().toISOString() : null, acknowledgedBy: null });
      return NextResponse.json({ error: e.message }, { status: 503 });
    }
    console.error("anomaly ack failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, acknowledgedAt: on ? new Date().toISOString() : null, acknowledgedBy: on ? me.email || null : null });
}
