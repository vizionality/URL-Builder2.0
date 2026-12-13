import { forbidUnless, getAppUser } from "@/lib/team";
import { NextRequest, NextResponse } from "next/server";
import { setGa4Property } from "@/lib/ga4-connection";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { recordActivity } from "@/lib/activity-store";

// Saves the GA4 property of the client in the URL (admins, on clients they can see).
export async function POST(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  const { propertyId, propertyName } = ((await req.json().catch(() => ({}))) ?? {}) as {
    propertyId?: unknown;
    propertyName?: unknown;
  };
  const id = typeof propertyId === "string" || typeof propertyId === "number" ? String(propertyId).trim() : "";
  // The numeric Property ID (not the "G-" Measurement ID).
  if (!/^\d{1,20}$/.test(id)) return NextResponse.json({ error: "propertyId must be a numeric GA4 Property ID." }, { status: 400 });
  const client = await getClientBySlug(me.id, clientParam(req));
  if (!client) return NextResponse.json({ error: "Unknown client." }, { status: 404 });
  const name = typeof propertyName === "string" ? propertyName.trim().slice(0, 200) || null : null;
  await setGa4Property(me.id, client.slug, id, name);
  if (client.property_id !== id) {
    const from = client.property_id ? { id: client.property_id, name: client.property_name } : null;
    recordActivity(me, "sources.ga4_property", { from, to: { id, name } }, client);
  }
  return NextResponse.json({ ok: true });
}
