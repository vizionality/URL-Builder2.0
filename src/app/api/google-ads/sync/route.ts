import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { adsUsage, clientAdsStatus, syncAccounts } from "@/lib/google-ads";
import { AdsSetupError, linkedAccounts } from "@/lib/google-ads-store";

export const maxDuration = 60;

// "Sync now" on the setup page: pulls the client's linked Ads accounts right
// away (one request each) instead of waiting for the nightly job.
export async function POST(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  try {
    const rows = await linkedAccounts(me.id, client.id);
    if (!rows.length) return NextResponse.json({ error: "No Ads accounts are linked to this client." }, { status: 400 });
    const { outcomes, remaining } = await syncAccounts(rows, "interactive", 40_000);
    return NextResponse.json({
      synced: outcomes.length,
      remaining,
      accounts: await clientAdsStatus(me.id, client.id, true),
      usage: await adsUsage(),
    });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 500 });
    throw e;
  }
}
