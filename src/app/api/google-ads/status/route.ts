import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { atLeast } from "@/lib/roles";
import { adsUsage, clientAdsStatus } from "@/lib/google-ads";
import { AdsSetupError } from "@/lib/google-ads-store";

// A client's linked Google Ads accounts and their sync status (database only,
// no Ads requests). Admins also get Google's error text and the app's request
// count for the last 24 hours.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  const canManage = atLeast(me.role, "admin");
  try {
    const accounts = await clientAdsStatus(me.id, client.id, canManage);
    return NextResponse.json({ accounts, canManage, usage: canManage ? await adsUsage() : null });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ accounts: [], canManage, usage: null, setupNeeded: true });
    throw e;
  }
}
