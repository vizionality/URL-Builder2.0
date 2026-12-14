import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { emailConfigured, sendEmail } from "@/lib/email";
import { addDays, todayUtc } from "@/lib/dates";
import { canSeeClient } from "@/lib/roles";
import { DIGEST_MEMORY_DAYS, buildDigest } from "@/lib/notifications";
import { accountDrafts, accountPlans, accountReminders, clientFindings, digestAccounts, digestEmail, type DigestAccount } from "@/lib/digest-data";
import {
  NotificationsSetupError,
  claimDigest,
  digestHistory,
  ensureSettings,
  finishDigest,
  pruneDigests,
  startedOn,
} from "@/lib/notifications-store";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Checks start until 35 seconds in; emails go out until 50.
const CHECKS_UNTIL_MS = 35_000;
const SEND_UNTIL_MS = 50_000;

type Summary = { accounts: number; sent: number; failed: number; nothingNew: number; skipped: number; unchecked: number };

// One account: whoever still wants and hasn't had today's email, the clients
// they see checked like the Anomalies tab, the drafts waiting on someone, the
// plans sent to clients and the launch reminders due, then an email to each
// person something needs. Each email is claimed first, so a second run never
// sends it again.
async function sendAccount(account: DigestAccount, today: string, started: number, summary: Summary): Promise<void> {
  const ids = account.recipients.map((r) => r.userId);
  const [settings, done] = await Promise.all([ensureSettings(ids), startedOn(ids, today)]);
  const due = account.recipients.filter((r) => settings.get(r.userId)?.digest === true && !done.has(r.userId));
  if (!due.length) return;
  summary.accounts += 1;
  const clients = account.clients.filter((c) => due.some((r) => canSeeClient(r.clients, c.slug)));
  const [findings, drafts, plans, reminders, history] = await Promise.all([
    clientFindings(account.ownerId, clients, started + CHECKS_UNTIL_MS),
    accountDrafts(account.ownerId, clients),
    accountPlans(account.ownerId, clients),
    accountReminders(account.ownerId, clients, today),
    digestHistory(
      due.map((r) => r.userId),
      addDays(today, -DIGEST_MEMORY_DAYS)
    ),
  ]);
  summary.unchecked += findings.filter((f) => f.anomalies === null).length;
  for (const r of due) {
    if (Date.now() - started > SEND_UNTIL_MS) {
      summary.skipped += 1;
      continue;
    }
    const digest = buildDigest({ recipient: r, findings, drafts, plans, reminders, reported: history.get(r.userId) ?? new Set(), today });
    if (!digest.worthSending) {
      summary.nothingNew += 1;
      continue;
    }
    if (!(await claimDigest(r.userId, account.ownerId, today))) continue;
    const email = digestEmail(digest, settings.get(r.userId)?.unsubscribeToken ?? null, today);
    const res = await sendEmail({ to: r.email, ...email, idempotencyKey: `digest-${r.userId}-${today}` });
    await finishDigest(
      r.userId,
      today,
      res.ok
        ? { status: "sent", counts: digest.counts, reported: digest.reported, messageId: res.id }
        : { status: "failed", counts: digest.counts, reported: [], error: res.error }
    );
    if (res.ok) summary.sent += 1;
    else {
      summary.failed += 1;
      console.error("digest cron: an email failed:", res.error);
    }
  }
}

// The daily email (vercel.json, 12:00 UTC): each account with clients in turn,
// until 50 seconds in (a rerun the same day sends only what didn't go out).
// First deletes the rows of emails over 90 days old; without RESEND_API_KEY and
// EMAIL_FROM that's all it does.
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const started = Date.now();
  const today = todayUtc();
  // Skipped until the notifications migration has run.
  const pruned = await pruneDigests(today).catch((e) => {
    if (!(e instanceof NotificationsSetupError)) console.error("digest cron: cleanup failed:", e instanceof Error ? e.message : e);
    return null;
  });
  if (!emailConfigured()) {
    console.log("digest cron: email isn't set up (RESEND_API_KEY and EMAIL_FROM), so nothing was sent.");
    return NextResponse.json({ ok: true, emailReady: false, pruned });
  }

  const summary: Summary = { accounts: 0, sent: 0, failed: 0, nothingNew: 0, skipped: 0, unchecked: 0 };
  try {
    for (const account of await digestAccounts()) {
      if (Date.now() - started > SEND_UNTIL_MS) {
        summary.skipped += account.recipients.length;
        continue;
      }
      try {
        await sendAccount(account, today, started, summary);
      } catch (e) {
        if (e instanceof NotificationsSetupError) throw e;
        console.error("digest cron: an account failed:", e instanceof Error ? e.message : e);
      }
    }
  } catch (e) {
    if (e instanceof NotificationsSetupError) return NextResponse.json({ error: e.message, ...summary }, { status: 503 });
    console.error("digest cron failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "The daily email run failed.", ...summary }, { status: 500 });
  }
  console.log("digest cron:", JSON.stringify(summary));
  return NextResponse.json({ ok: true, emailReady: true, pruned, ...summary });
}
