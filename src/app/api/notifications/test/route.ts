import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { rateLimit } from "@/lib/rate-limit";
import { isJsonRequest } from "@/lib/request-guard";
import { emailConfigured, sendEmail } from "@/lib/email";
import { todayUtc } from "@/lib/dates";
import { digestEmail, personalDigest } from "@/lib/digest-data";
import { unsubscribeTokenOf } from "@/lib/notifications-store";

export const maxDuration = 60;

// Sends the signed-in person their daily email now, to their sign-in address,
// even on a day it wouldn't go out ("Test: " before the subject). It isn't
// recorded, so tomorrow's email still counts its alerts as new. 3 an hour.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Invalid request." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (!emailConfigured()) return NextResponse.json({ error: "Email isn't set up yet: RESEND_API_KEY and EMAIL_FROM are missing." }, { status: 503 });
  if (!me.email) return NextResponse.json({ error: "Your account has no email address." }, { status: 400 });
  const limit = rateLimit(`digest-test:${me.sessionUserId}`, 3, 60 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "That's 3 test emails this hour. Try again later." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }
  try {
    const digest = await personalDigest(me, Date.now() + 40_000);
    const email = digestEmail(digest, await unsubscribeTokenOf(me.sessionUserId), todayUtc());
    const res = await sendEmail({ to: me.email, ...email, subject: `Test: ${email.subject}` });
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 502 });
    return NextResponse.json({ ok: true, to: me.email });
  } catch (e) {
    console.error("notifications: test email failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't send the test email." }, { status: 500 });
  }
}
