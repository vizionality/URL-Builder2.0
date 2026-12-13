import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { runAnomalyChecks } from "@/lib/anomaly-checks";

// The Anomalies tab: every check, computed on read, with who acknowledged what
// (lib/anomaly-checks.ts, which the daily email runs too).
export async function GET(request: Request) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const client = await getClientBySlug(me.id, clientParam(request)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  return NextResponse.json(await runAnomalyChecks(me.id, client));
}
