// Connected Google logins (several per user in agency mode) and the user's plan.
import { createAdminClient } from "@/lib/supabase/admin";
import { parsePlan, type Plan } from "@/lib/plans";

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

export async function getPlan(userId: string): Promise<Plan> {
  const admin = createAdminClient();
  const { data } = await admin.from("user_plans").select("plan").eq("user_id", userId).maybeSingle();
  return parsePlan(data?.plan);
}
