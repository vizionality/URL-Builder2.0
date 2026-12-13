import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { NextResponse } from "next/server";
import { clientGoogleLogin, removeGoogleLogin } from "@/lib/ga4-connection";
import { recordActivity } from "@/lib/activity-store";

// Disconnects the Google login the client in the URL reads Google Analytics
// with: Google revokes its access and the app forgets it, for every client and
// Google Ads account that uses it. Admins with access to every client only,
// since the login is shared across the account.
export async function POST(request: Request) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  if (me.clients !== null) {
    return NextResponse.json(
      { error: "Only an admin with access to every client can disconnect a Google login.", code: "forbidden" },
      { status: 403 }
    );
  }
  const client = await getClientBySlug(me.id, clientParam(request));
  if (!client) return NextResponse.json({ error: "Unknown client." }, { status: 404 });
  const login = await clientGoogleLogin(me.id, client);
  if (!login) return NextResponse.json({ ok: true, email: null });
  try {
    await removeGoogleLogin(me.id, login);
  } catch (err) {
    console.error("ga4 disconnect: remove failed:", err);
    return NextResponse.json({ error: "Google revoked access, but the login couldn't be removed here. Try again." }, { status: 500 });
  }
  recordActivity(me, "sources.google_disconnected", { login: login.email });
  return NextResponse.json({ ok: true, email: login.email });
}
