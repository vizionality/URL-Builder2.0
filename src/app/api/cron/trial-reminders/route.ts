import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { emailConfigured, sendEmail } from "@/lib/email";
import { SITE_URL } from "@/lib/site";
import { billingConfigured } from "@/lib/stripe";
import { trialReminderEmail } from "@/lib/trial-reminder";
import { claimReminder, dueReminders, finishReminder, TrialRemindersSetupError } from "@/lib/trial-reminder-store";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const SEND_UNTIL_MS = 45_000;

// The emails before a free trial ends (vercel.json, daily at 15:00 UTC). Each is claimed before it's sent, so a second
// run never repeats it. Nothing is sent until email and billing are both set up: the email asks people to subscribe.
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!emailConfigured() || !billingConfigured()) {
    console.log("trial reminders: email or billing isn't set up, so nothing was sent.");
    return NextResponse.json({ ok: true, emailReady: emailConfigured(), billingReady: billingConfigured() });
  }
  const started = Date.now();
  const summary = { due: 0, sent: 0, failed: 0, sentEarlier: 0, skipped: 0, unchecked: 0 };
  try {
    const { due, unchecked } = await dueReminders(started);
    summary.due = due.length;
    summary.unchecked = unchecked;
    for (const r of due) {
      if (Date.now() - started > SEND_UNTIL_MS) {
        summary.skipped += 1;
        continue;
      }
      if (!(await claimReminder(r))) {
        summary.sentEarlier += 1;
        continue;
      }
      const email = trialReminderEmail(r.kind, r.endsAt, started, SITE_URL);
      const res = await sendEmail({ to: r.email, ...email, idempotencyKey: `trial-${r.kind}-${r.userId}-${r.endsAt}` });
      if (res.ok) summary.sent += 1;
      else {
        summary.failed += 1;
        console.error("trial reminders: an email failed:", res.error);
      }
      // If this can't be saved the row stays "sending", so no run sends the email again.
      await finishReminder(r, res).catch((e) => console.error("trial reminders: a result couldn't be saved:", e instanceof Error ? e.message : e));
    }
  } catch (e) {
    const setup = e instanceof TrialRemindersSetupError;
    console.error("trial reminders failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: setup ? e.message : "The trial reminders run failed.", ...summary }, { status: setup ? 503 : 500 });
  }
  console.log("trial reminders:", JSON.stringify(summary));
  return NextResponse.json({ ok: true, emailReady: true, billingReady: true, ...summary });
}
