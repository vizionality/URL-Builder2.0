import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { emailConfigured } from "@/lib/email";
import { isJsonRequest } from "@/lib/request-guard";
import { NotificationsSetupError, getSettings, lastSent, setDigest } from "@/lib/notifications-store";

const noStore = { "cache-control": "no-store" };

// The signed-in person's daily email setting (the Account page): whether it's
// on, the day the last one went out and whether email is set up. Each person
// has their own, whichever account they work in.
export async function GET() {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const emailReady = emailConfigured();
  try {
    const [settings, last] = await Promise.all([getSettings(me.sessionUserId), lastSent(me.sessionUserId)]);
    return NextResponse.json({ setup: "ok", digest: settings.digest, lastSent: last, emailReady }, { headers: noStore });
  } catch (e) {
    if (e instanceof NotificationsSetupError) return NextResponse.json({ setup: "missing", digest: false, lastSent: null, emailReady, error: e.message }, { headers: noStore });
    console.error("notifications: settings unavailable:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't load your email settings." }, { status: 500 });
  }
}

// Turns the daily email on or off: { digest: boolean }.
export async function PUT(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Invalid request." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (typeof body?.digest !== "boolean") return NextResponse.json({ error: "Send { digest: true } or { digest: false }." }, { status: 400 });
  try {
    const settings = await setDigest(me.sessionUserId, body.digest);
    return NextResponse.json({ digest: settings.digest }, { headers: noStore });
  } catch (e) {
    if (e instanceof NotificationsSetupError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error("notifications: couldn't save the setting:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't save your email setting." }, { status: 500 });
  }
}
