import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { rateLimit } from "@/lib/rate-limit";
import { emailConfigured } from "@/lib/email";
import { todayUtc } from "@/lib/dates";
import { digestEmail, personalDigest } from "@/lib/digest-data";
import { unsubscribeTokenOf } from "@/lib/notifications-store";

export const maxDuration = 60;

// The signed-in person's daily email as it would read now (the Account page's
// preview): the same checks, drafts and wording as the email, with whether it
// would go out today. Each client is checked like the Anomalies tab, so it's
// limited to 6 a minute per person.
export async function GET() {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const limit = rateLimit(`digest-preview:${me.sessionUserId}`, 6, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many previews. Wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }
  try {
    const digest = await personalDigest(me, Date.now() + 40_000);
    const email = digestEmail(digest, await unsubscribeTokenOf(me.sessionUserId), todayUtc());
    return NextResponse.json(
      {
        subject: email.subject,
        html: email.html,
        text: email.text,
        worthSending: digest.worthSending,
        counts: digest.counts,
        unchecked: digest.unchecked.length,
        emailReady: emailConfigured(),
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch (e) {
    console.error("notifications: preview failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't build the preview." }, { status: 500 });
  }
}
