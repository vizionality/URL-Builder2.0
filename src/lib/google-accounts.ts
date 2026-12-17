// Connected Google logins (several per user in agency mode) and the user's plan.
import { createAdminClient } from "@/lib/supabase/admin";
import { parsePlan, type Plan } from "@/lib/plans";
import { startsAsTrial, trialEndFrom, trialState, type TrialState } from "@/lib/trial";

export type GoogleAccount = {
  id: string;
  email: string;
  refresh_token: string;
  // Scopes the login granted (null until known) and, when Google rejected its
  // refresh token, when that happened. Columns from the Google Ads migration.
  scopes?: string[] | null;
  needs_reconnect_at?: string | null;
  last_error?: string | null;
};

// "*" so reads keep working before the Google Ads migration adds its columns.
export async function listGoogleAccounts(userId: string): Promise<GoogleAccount[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("google_accounts")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as GoogleAccount[];
}

export async function getGoogleAccount(userId: string, id: string | null | undefined): Promise<GoogleAccount | null> {
  if (!id) return null;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("google_accounts")
    .select("*")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as GoogleAccount) ?? null;
}

// PostgREST / Postgres "no such column": the Google Ads migration hasn't run.
function isMissingColumn(error: { code?: string } | null): boolean {
  return error?.code === "PGRST204" || error?.code === "42703";
}

// Add or refresh a login (same email updates its token). A fresh token clears
// any reconnect marker; scopes are recorded when Google listed them.
export async function upsertGoogleAccount(userId: string, email: string, refreshToken: string, scopes?: string[]): Promise<void> {
  const admin = createAdminClient();
  const base = { user_id: userId, email, refresh_token: refreshToken, updated_at: new Date().toISOString() };
  const extra = { needs_reconnect_at: null, last_error: null, ...(scopes?.length ? { scopes } : {}) };
  let { error } = await admin.from("google_accounts").upsert({ ...base, ...extra }, { onConflict: "user_id,email" });
  if (isMissingColumn(error)) ({ error } = await admin.from("google_accounts").upsert(base, { onConflict: "user_id,email" }));
  if (error) throw error;
}

// Saves the scopes Google reported on a token refresh when they changed, and
// clears a stale reconnect marker (the token works again). Best effort.
export async function rememberScopes(userId: string, account: GoogleAccount, scopes: string[] | null): Promise<void> {
  const changed = scopes !== null && (account.scopes ?? []).join(" ") !== scopes.join(" ");
  if (!changed && !account.needs_reconnect_at) return;
  const admin = createAdminClient();
  await admin
    .from("google_accounts")
    .update({ ...(changed ? { scopes } : {}), needs_reconnect_at: null, last_error: null, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("id", account.id);
}

// Google rejected this login's refresh token: someone has to reconnect it.
export async function markNeedsReconnect(userId: string, accountId: string, message: string): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("google_accounts")
    .update({ needs_reconnect_at: new Date().toISOString(), last_error: message.slice(0, 300), updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("id", accountId);
}

export type PlanInfo = { plan: Plan; trial: TrialState | null };

// The account's plan, and for a trial when it ends. A row in user_plans decides (a trial row ends at its
// trial_ends_at, else a month after sign-up); with no row, an account made since trials began is a trial
// (lib/trial.ts) and an older one is business. `createdAt`: the owner's sign-up time when the caller has it,
// which saves reading it. Team members pass the owner's id: the owner's plan is theirs.
export async function getPlanInfo(userId: string, createdAt?: string | null, now = Date.now()): Promise<PlanInfo> {
  const admin = createAdminClient();
  // "*" so the read keeps working before the trial migration adds trial_ends_at.
  const { data, error } = await admin.from("user_plans").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Couldn't read the plan: ${error.message}`);
  if (data && parsePlan(data.plan) !== "trial") return { plan: parsePlan(data.plan), trial: null };
  let created = createdAt ?? null;
  if (!data || !data.trial_ends_at) {
    if (created === null) {
      const { data: owner } = await admin.auth.admin.getUserById(userId);
      created = owner?.user?.created_at ?? null;
    }
    if (!data && !startsAsTrial(created)) return { plan: "business", trial: null };
  }
  const endsAt = typeof data?.trial_ends_at === "string" ? data.trial_ends_at : trialEndFrom(created ?? "");
  return { plan: "trial", trial: trialState(endsAt, now) };
}

// Just the plan. A failed read is business, as it always was here: the limits it guards are the old ones.
export async function getPlan(userId: string): Promise<Plan> {
  return (await getPlanInfo(userId).catch(() => null))?.plan ?? "business";
}
