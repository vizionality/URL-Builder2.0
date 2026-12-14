// The daily email's tables (migration 20261018_notifications.sql): each
// person's setting and unsubscribe token, and the emails sent; and how far the
// runs got with each account (migration 20261214_notification_runs.sql).
// Server-only: only this module queries them, always through the service role.
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays } from "@/lib/dates";
import { allRows, chunked, paged } from "@/lib/db-paging";
import { DIGEST_MAX_REPORTED, DIGEST_RETENTION_DAYS, isUnsubscribeToken, type AccountRun, type DigestCounts } from "@/lib/notifications";

export const NOTIFICATIONS_MIGRATION = "20261018_notifications.sql";
export const RUNS_MIGRATION = "20261214_notification_runs.sql";

const MISSING = ["42P01", "PGRST205", "PGRST204", "42703"];

// The tables don't exist yet: the migration hasn't been run.
export class NotificationsSetupError extends Error {
  constructor() {
    super(`The daily email needs its tables. Run supabase/migrations/${NOTIFICATIONS_MIGRATION} in Supabase.`);
    this.name = "NotificationsSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (MISSING.includes(error.code ?? "")) throw new NotificationsSetupError();
  throw error;
}

export type NotificationSettings = { digest: boolean; unsubscribeToken: string };
type SettingsRow = { user_id: string; digest: boolean; unsubscribe_token: string };

const settingsOf = (r: SettingsRow): NotificationSettings => ({ digest: r.digest, unsubscribeToken: r.unsubscribe_token });

// Each person's settings, made (daily email on) the first time they're read.
export async function ensureSettings(userIds: string[]): Promise<Map<string, NotificationSettings>> {
  const ids = [...new Set(userIds)];
  const out = new Map<string, NotificationSettings>();
  if (!ids.length) return out;
  const admin = createAdminClient();
  const { error } = await admin
    .from("notification_settings")
    .upsert(
      ids.map((user_id) => ({ user_id })),
      { onConflict: "user_id", ignoreDuplicates: true }
    );
  check(error);
  for (const part of chunked(ids)) {
    const { data, error: readError } = await admin.from("notification_settings").select("user_id, digest, unsubscribe_token").in("user_id", part);
    check(readError);
    for (const r of (data ?? []) as SettingsRow[]) out.set(r.user_id, settingsOf(r));
  }
  return out;
}

export async function getSettings(userId: string): Promise<NotificationSettings> {
  const found = (await ensureSettings([userId])).get(userId);
  if (!found) throw new Error("Couldn't read the email settings.");
  return found;
}

// The person's unsubscribe token; null until the migration has run.
export async function unsubscribeTokenOf(userId: string): Promise<string | null> {
  try {
    return (await getSettings(userId)).unsubscribeToken;
  } catch (e) {
    if (e instanceof NotificationsSetupError) return null;
    throw e;
  }
}

// Turns the daily email on or off; the unsubscribe token stays the same.
export async function setDigest(userId: string, on: boolean): Promise<NotificationSettings> {
  const { data, error } = await createAdminClient()
    .from("notification_settings")
    .upsert({ user_id: userId, digest: on, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
    .select("user_id, digest, unsubscribe_token")
    .single();
  check(error);
  return settingsOf(data as SettingsRow);
}

// Turns the daily email off for whoever the link was for. False when no one
// has that token.
export async function unsubscribe(token: string): Promise<boolean> {
  if (!isUnsubscribeToken(token)) return false;
  const { data, error } = await createAdminClient()
    .from("notification_settings")
    .update({ digest: false, updated_at: new Date().toISOString() })
    .eq("unsubscribe_token", token.toLowerCase())
    .select("user_id");
  check(error);
  return (data ?? []).length > 0;
}

export type DigestStatus = "sending" | "sent" | "failed";

// The alerts the emails each person got since `since` listed: every email,
// 100 people a request and a page at a time.
export async function digestHistory(userIds: string[], since: string): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const db = createAdminClient();
  for (const ids of chunked(userIds)) {
    const rows = await allRows<{ id: number; user_id: string; reported: string[] | null }>(
      (after) =>
        paged(db.from("notification_digests").select("id, user_id, reported").in("user_id", ids).eq("status", "sent").gte("sent_on", since), after),
      check
    );
    for (const r of rows) {
      const keys = out.get(r.user_id) ?? new Set<string>();
      for (const k of r.reported ?? []) keys.add(k);
      out.set(r.user_id, keys);
    }
  }
  return out;
}

// The people whose email for `sentOn` was started (sending or sent), so a
// rerun skips them; a failed one is tried again. One row a person and day, so
// 100 people's fit in a request.
export async function startedOn(userIds: string[], sentOn: string): Promise<Set<string>> {
  const out = new Set<string>();
  const db = createAdminClient();
  for (const ids of chunked(userIds)) {
    const { data, error } = await db.from("notification_digests").select("user_id").in("user_id", ids).eq("sent_on", sentOn).neq("status", "failed");
    check(error);
    for (const r of (data ?? []) as { user_id: string }[]) out.add(r.user_id);
  }
  return out;
}

// Claims a person's email for the day, so two runs never both send it. A
// failed one can be claimed again; one still "sending" (a run that stopped
// midway) is left alone, as it may have gone out.
export async function claimDigest(userId: string, ownerId: string, sentOn: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("notification_digests")
    .upsert({ user_id: userId, owner_id: ownerId, sent_on: sentOn, status: "sending" }, { onConflict: "user_id,sent_on", ignoreDuplicates: true })
    .select("id");
  check(error);
  if ((data ?? []).length) return true;
  const { data: retried, error: retryError } = await admin
    .from("notification_digests")
    .update({ status: "sending", owner_id: ownerId, error: null, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("sent_on", sentOn)
    .eq("status", "failed")
    .select("id");
  check(retryError);
  return (retried ?? []).length > 0;
}

// Records how the day's email went: what it counted and the alerts it listed
// (only kept for one that went out), or why it failed.
export async function finishDigest(
  userId: string,
  sentOn: string,
  result: { status: "sent" | "failed"; counts: DigestCounts; reported: string[]; messageId?: string | null; error?: string | null }
): Promise<void> {
  const { error } = await createAdminClient()
    .from("notification_digests")
    .update({
      status: result.status,
      counts: result.counts,
      reported: result.status === "sent" ? result.reported.slice(0, DIGEST_MAX_REPORTED) : [],
      message_id: result.messageId ? result.messageId.slice(0, 200) : null,
      error: result.error ? result.error.slice(0, 500) : null,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("sent_on", sentOn);
  check(error);
}

// The day of the person's latest email that went out, if any.
export async function lastSent(userId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("notification_digests")
    .select("sent_on")
    .eq("user_id", userId)
    .eq("status", "sent")
    .order("sent_on", { ascending: false })
    .limit(1)
    .maybeSingle();
  check(error);
  return typeof data?.sent_on === "string" ? data.sent_on : null;
}

// Deletes the rows of emails more than 90 days old.
export async function pruneDigests(today: string): Promise<number> {
  const { error, count } = await createAdminClient()
    .from("notification_digests")
    .delete({ count: "exact" })
    .lt("sent_on", addDays(today, -DIGEST_RETENTION_DAYS));
  check(error);
  return count ?? 0;
}

// How far the runs got with these accounts; null until the runs migration has
// run (the cron then goes in its plain order and records nothing). One row an
// account, so 100 accounts' fit in a request.
export async function accountRuns(ownerIds: string[]): Promise<Map<string, AccountRun> | null> {
  const out = new Map<string, AccountRun>();
  const db = createAdminClient();
  for (const ids of chunked(ownerIds)) {
    const { data, error } = await db.from("notification_runs").select("owner_id, reached_on, checked").in("owner_id", ids);
    if (error && MISSING.includes(error.code ?? "")) {
      console.log(`digest cron: run supabase/migrations/${RUNS_MIGRATION} so each run starts with the accounts that waited longest.`);
      return null;
    }
    if (error) throw error;
    for (const r of (data ?? []) as { owner_id: string; reached_on: string | null; checked: unknown }[]) {
      out.set(r.owner_id, { reachedOn: r.reached_on, checked: cleanChecked(r.checked) });
    }
  }
  return out;
}

function cleanChecked(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, t] of Object.entries(v)) if (typeof t === "string") out[k] = t;
  return out;
}

// Saves how far a run got with an account: when each client's checks finished
// and, once all its people's emails were dealt with, the day. Best effort: a
// failure is logged and never stops the run.
export async function recordRun(ownerId: string, run: { reachedOn: string | null; checked: Record<string, string> }): Promise<void> {
  const { error } = await createAdminClient()
    .from("notification_runs")
    .upsert(
      { owner_id: ownerId, checked: run.checked, ...(run.reachedOn ? { reached_on: run.reachedOn } : {}), updated_at: new Date().toISOString() },
      { onConflict: "owner_id" }
    );
  if (error) console.error("digest cron: the run couldn't be recorded:", error.message?.slice(0, 200) ?? "unknown");
}
