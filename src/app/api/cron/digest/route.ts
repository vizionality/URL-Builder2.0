import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { billingFilter } from "@/lib/billing-store";
import { emailConfigured, sendEmail } from "@/lib/email";
import { todayUtc } from "@/lib/dates";
import { canSeeClient } from "@/lib/roles";
import { buildDigest, checkBudget, mergeChecked, runOrder, type AccountRun, type DigestRecipient } from "@/lib/notifications";
import { digestAccounts, digestEmail, digestParts, type DigestAccount, type DigestParts } from "@/lib/digest-data";
import {
  NotificationsSetupError,
  accountRuns,
  claimDigest,
  ensureSettings,
  finishDigest,
  pruneDigests,
  recordRun,
  startedOn,
  type NotificationSettings,
} from "@/lib/notifications-store";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Checks start until 35 seconds in; emails go out until 50.
const CHECKS_UNTIL_MS = 35_000;
const SEND_UNTIL_MS = 50_000;

type Summary = {
  // Accounts with someone due an email, and those whose emails were all dealt with.
  accounts: number;
  reached: number;
  // Accounts an earlier run today already dealt with.
  doneEarlier: number;
  sent: number;
  failed: number;
  nothingNew: number;
  skipped: number;
  unchecked: number;
  // Accounts whose emails left out a part that couldn't be read.
  leftOut: number;
};

type Outcome = "sent" | "failed" | "nothing" | "taken";

// One person's email: built from the account's parts, claimed, sent and its
// result saved. "taken": another run has it.
async function sendOne(ownerId: string, r: DigestRecipient, parts: DigestParts, settings: Map<string, NotificationSettings>, today: string): Promise<Outcome> {
  const digest = buildDigest({
    recipient: r,
    findings: parts.findings,
    drafts: parts.drafts,
    plans: parts.plans,
    reminders: parts.reminders,
    reported: parts.history.get(r.userId) ?? new Set(),
    today,
    missing: parts.missing,
  });
  if (!digest.worthSending) return "nothing";
  if (!(await claimDigest(r.userId, ownerId, today))) return "taken";
  const email = digestEmail(digest, settings.get(r.userId)?.unsubscribeToken ?? null, today);
  const res = await sendEmail({ to: r.email, ...email, idempotencyKey: `digest-${r.userId}-${today}` });
  if (!res.ok) console.error("digest cron: an email failed:", res.error);
  try {
    await finishDigest(
      r.userId,
      today,
      res.ok
        ? { status: "sent", counts: digest.counts, reported: digest.reported, messageId: res.id }
        : { status: "failed", counts: digest.counts, reported: [], error: res.error }
    );
  } catch (e) {
    // The email went out (or not) all the same; its row stays "sending", so
    // no run sends it again today.
    if (e instanceof NotificationsSetupError) throw e;
    console.error("digest cron: an email's result couldn't be saved:", e instanceof Error ? e.message : e);
  }
  return res.ok ? "sent" : "failed";
}

// One account: whoever still wants and hasn't had today's email, the clients
// they see checked like the Anomalies tab (until `checkUntil`, those that
// waited longest first), the drafts waiting on someone, the plans sent to
// clients and the launch reminders due, then an email to each person
// something needs, each on their own. Each email is claimed first, so a second
// run never sends it again. Then the run is recorded (unless `run` is
// undefined: no runs table): when each client's checks finished and, when
// every email was dealt with and nothing was left out, the day.
async function sendAccount(
  account: DigestAccount,
  today: string,
  started: number,
  checkUntil: number,
  run: AccountRun | null | undefined,
  summary: Summary
): Promise<void> {
  const ids = account.recipients.map((r) => r.userId);
  const [settings, done] = await Promise.all([ensureSettings(ids), startedOn(ids, today)]);
  const due = account.recipients.filter((r) => settings.get(r.userId)?.digest === true && !done.has(r.userId));
  let reached = true;
  let checked: string[] = [];
  if (due.length) {
    summary.accounts += 1;
    const clients = account.clients.filter((c) => due.some((r) => canSeeClient(r.clients, c.slug)));
    const parts = await digestParts(
      account.ownerId,
      clients,
      due.map((r) => r.userId),
      today,
      checkUntil,
      run?.checked
    );
    checked = parts.findings.filter((f) => f.anomalies !== null).map((f) => f.client.id);
    summary.unchecked += parts.findings.length - checked.length;
    if (parts.missing.length) {
      summary.leftOut += 1;
      reached = false;
    }
    for (const r of due) {
      if (Date.now() - started > SEND_UNTIL_MS) {
        summary.skipped += 1;
        reached = false;
        continue;
      }
      try {
        const outcome = await sendOne(account.ownerId, r, parts, settings, today);
        if (outcome === "sent") summary.sent += 1;
        else if (outcome === "nothing") summary.nothingNew += 1;
        else if (outcome === "failed") {
          summary.failed += 1;
          reached = false;
        }
      } catch (e) {
        // One person's failure doesn't stop the others'.
        if (e instanceof NotificationsSetupError) throw e;
        summary.failed += 1;
        reached = false;
        console.error("digest cron: a person's email failed:", e instanceof Error ? e.message : e);
      }
    }
  }
  if (reached) summary.reached += 1;
  if (run === undefined) return;
  await recordRun(account.ownerId, {
    reachedOn: reached ? today : null,
    checked: mergeChecked(
      run?.checked ?? {},
      account.clients.map((c) => c.id),
      checked,
      new Date().toISOString()
    ),
  });
}

// The daily email (vercel.json, 12:00 UTC): the accounts whose emails today
// aren't all dealt with yet, the one that waited longest first, each with its
// share of the checks' time (until 35 seconds in), until 50 seconds in. A
// rerun the same day sends only what didn't go out. First deletes the rows of
// emails over 90 days old; without RESEND_API_KEY and EMAIL_FROM that's all
// it does.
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

  const summary: Summary = { accounts: 0, reached: 0, doneEarlier: 0, sent: 0, failed: 0, nothingNew: 0, skipped: 0, unchecked: 0, leftOut: 0 };
  try {
    // Accounts whose subscription has ended are skipped (lib/billing.ts).
    const all = await digestAccounts();
    const billed = await billingFilter(all.map((a) => a.ownerId)).catch(() => () => true);
    const accounts = all.filter((a) => billed(a.ownerId));
    // Without the runs (the migration hasn't run, or they couldn't be read):
    // every account, in the plain order, and nothing recorded.
    const runs = await accountRuns(accounts.map((a) => a.ownerId)).catch((e: unknown) => {
      console.error("digest cron: the runs couldn't be read:", e instanceof Error ? e.message : e);
      return null;
    });
    const order = runs ? runOrder(accounts, runs, today) : accounts;
    summary.doneEarlier = accounts.length - order.length;
    let clientsToGo = order.reduce((n, a) => n + a.clients.length, 0);
    for (const account of order) {
      if (Date.now() - started > SEND_UNTIL_MS) {
        summary.skipped += account.recipients.length;
        continue;
      }
      const checkUntil = Date.now() + checkBudget(started + CHECKS_UNTIL_MS - Date.now(), account.clients.length, clientsToGo);
      clientsToGo -= account.clients.length;
      try {
        await sendAccount(account, today, started, checkUntil, runs ? (runs.get(account.ownerId) ?? null) : undefined, summary);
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
