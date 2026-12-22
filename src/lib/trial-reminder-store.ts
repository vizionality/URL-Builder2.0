// Who gets a trial reminder (lib/trial-reminder.ts) and which ones went out (migration 20270112_trial_reminders.sql).
// Server-only: only this module queries the table, through the service role.
import { getBilling } from "@/lib/billing-store";
import { getPlanInfo } from "@/lib/google-accounts";
import { createAdminClient } from "@/lib/supabase/admin";
import { TRIAL_DAYS } from "@/lib/trial";
import { reminderDue, type ReminderKind } from "@/lib/trial-reminder";

export const TRIAL_REMINDERS_MIGRATION = "20270112_trial_reminders.sql";
const MISSING = ["42P01", "PGRST205", "PGRST204", "42703"];
const USERS_PER_PAGE = 1000;

// The table doesn't exist yet: the migration hasn't been run.
export class TrialRemindersSetupError extends Error {
  constructor() {
    super(`Trial reminders need their table. Run supabase/migrations/${TRIAL_REMINDERS_MIGRATION} in Supabase.`);
    this.name = "TrialRemindersSetupError";
  }
}

function check(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  if (MISSING.includes(error.code ?? "")) throw new TrialRemindersSetupError();
  throw new Error(`Trial reminders: ${error.message ?? "a read or write failed"}`);
}

export type DueReminder = { userId: string; email: string; endsAt: string; kind: ReminderKind };

// Everyone with a reminder due now, the trial ending soonest first, and how many people couldn't be checked (they are
// tried again the next day). Left out: people on someone else's team (that account's owner has the trial), emails never
// confirmed, free accounts, and anyone who has ever subscribed (Stripe tells them about renewals).
export async function dueReminders(now: number): Promise<{ due: DueReminder[]; unchecked: number }> {
  const admin = createAdminClient();
  const { data: rows, error } = await admin.from("user_plans").select("user_id").eq("plan", "trial").limit(1000);
  check(error);
  const trialRows = new Set((rows ?? []).map((r) => String(r.user_id)));

  // With no plan row a trial runs from sign-up, so only recent accounts can have one.
  const since = now - (TRIAL_DAYS + 1) * 24 * 60 * 60 * 1000;
  const people: { id: string; email: string; createdAt: string }[] = [];
  for (let page = 1; ; page++) {
    const { data, error: usersError } = await admin.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    check(usersError);
    const users = data?.users ?? [];
    for (const u of users) {
      if (!u.email || !u.email_confirmed_at) continue;
      if (trialRows.has(u.id) || Date.parse(u.created_at) >= since) people.push({ id: u.id, email: u.email, createdAt: u.created_at });
    }
    if (users.length < USERS_PER_PAGE) break;
  }

  const due: DueReminder[] = [];
  let unchecked = 0;
  let next = 0;
  const worker = async () => {
    for (let n = next++; n < people.length; n = next++) {
      const person = people[n];
      try {
        const { trial } = await getPlanInfo(person.id, person.createdAt, now);
        const kind = trial ? reminderDue(trial.endsAt, now) : null;
        if (!trial || !kind) continue;
        const [billing, team] = await Promise.all([
          getBilling(person.id),
          admin.from("team_members").select("id").eq("member_user_id", person.id).limit(1),
        ]);
        if (team.error) throw new Error(team.error.message);
        if (billing?.comped || billing?.status || team.data?.length) continue;
        due.push({ userId: person.id, email: person.email, endsAt: trial.endsAt, kind });
      } catch (e) {
        unchecked += 1;
        console.error("trial reminders: an account couldn't be checked:", e instanceof Error ? e.message : e);
      }
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker));
  due.sort((x, y) => Date.parse(x.endsAt) - Date.parse(y.endsAt));
  return { due, unchecked };
}

const rowOf = (r: DueReminder) => ({ user_id: r.userId, trial_ends_at: r.endsAt, kind: r.kind });

// Takes a reminder before it's sent, so two runs never send it twice: true for a new one, or one that failed before.
export async function claimReminder(r: DueReminder): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("trial_reminders")
    .upsert({ ...rowOf(r), status: "sending" }, { onConflict: "user_id,trial_ends_at,kind", ignoreDuplicates: true })
    .select("user_id");
  check(error);
  if (data?.length) return true;
  const { data: retried, error: retryError } = await admin
    .from("trial_reminders")
    .update({ status: "sending", error: null, updated_at: new Date().toISOString() })
    .match({ ...rowOf(r), status: "failed" })
    .select("user_id");
  check(retryError);
  return Boolean(retried?.length);
}

export async function finishReminder(r: DueReminder, result: { ok: true; id: string | null } | { ok: false; error: string }): Promise<void> {
  const { error } = await createAdminClient()
    .from("trial_reminders")
    .update({
      status: result.ok ? "sent" : "failed",
      message_id: result.ok ? result.id : null,
      error: result.ok ? null : result.error.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .match(rowOf(r));
  check(error);
}
