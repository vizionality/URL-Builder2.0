import { createAdminClient } from "@/lib/supabase/admin";
import { getClientBySlug, updateClient } from "@/lib/clients";
import { getGoogleAccount, listGoogleAccounts, upsertGoogleAccount } from "@/lib/google-accounts";
import { ANALYTICS_SCOPE, revokeToken } from "@/lib/google-oauth";

export type Ga4Connection = {
  user_id: string;
  refresh_token: string;
  email: string | null;
  property_id: string | null;
  property_name: string | null;
  gsc_site_url: string | null;
  // Token for Search Console when the client's site is under another Google login.
  gsc_refresh_token?: string;
};

// The user's Google connection. With a client slug, the property and Search
// Console site are that client's (null if the slug isn't one of theirs, or one
// the person can't see), read with the Google logins the client points at.
// Without a client there is no property or site: the account-wide selection
// from before clients existed may belong to a client the person can't see.
export async function getGa4Connection(
  userId: string,
  clientSlug?: string | null
): Promise<Ga4Connection | null> {
  const conn = await readConnection(userId);
  if (!clientSlug) return conn && { ...conn, property_id: null, property_name: null, gsc_site_url: null };
  const client = await getClientBySlug(userId, clientSlug).catch(() => null);
  const [account, gscAccount] = await Promise.all([
    getGoogleAccount(userId, client?.google_account_id).catch(() => null),
    getGoogleAccount(userId, client?.gsc_google_account_id).catch(() => null),
  ]);
  const base = conn ?? (account ? emptyConnection(userId) : null);
  if (!base) return null;
  const token = account?.refresh_token ?? base.refresh_token;
  return {
    ...base,
    refresh_token: token,
    email: account?.email ?? base.email,
    property_id: client?.property_id ?? null,
    property_name: client?.property_name ?? null,
    gsc_site_url: client?.gsc_site_url ?? null,
    gsc_refresh_token: gscAccount?.refresh_token ?? token,
  };
}

function emptyConnection(userId: string): Ga4Connection {
  return { user_id: userId, refresh_token: "", email: null, property_id: null, property_name: null, gsc_site_url: null };
}

async function readConnection(userId: string): Promise<Ga4Connection | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ga4_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (data) return data as Ga4Connection;
  // No default login row: fall back to the first connected Google account.
  const [first] = await listGoogleAccounts(userId).catch(() => []);
  return first ? { ...emptyConnection(userId), refresh_token: first.refresh_token, email: first.email } : null;
}

export async function saveGa4Token(
  userId: string,
  refreshToken: string,
  email: string | null,
  scopes?: string[]
): Promise<void> {
  if (email) await upsertGoogleAccount(userId, email, refreshToken, scopes).catch((e) => console.error("google_accounts upsert:", e));
  // A login that only allowed Google Ads (connected from the Google Ads page)
  // can't read Analytics, so it never becomes the default GA4 connection.
  if (scopes?.length && !scopes.includes(ANALYTICS_SCOPE)) return;
  const admin = createAdminClient();
  // Another Google login than the default one: it is only added to
  // google_accounts, so existing clients keep reading with their own login.
  const { data: existing } = await admin.from("ga4_connections").select("email").eq("user_id", userId).maybeSingle();
  if (existing && email && existing.email && existing.email !== email) return;
  const { error } = await admin.from("ga4_connections").upsert(
    {
      user_id: userId,
      refresh_token: refreshToken,
      email,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  if (error) throw error;
}

// A client's GA4 property. The caller has checked the person can see the
// client (getClientBySlug).
export async function setGa4Property(
  userId: string,
  clientSlug: string,
  propertyId: string,
  propertyName: string | null
): Promise<void> {
  return updateClient(userId, clientSlug, { property_id: propertyId, property_name: propertyName });
}

// The Search Console site shown on a client's SEO Dashboard (e.g.
// "sc-domain:example.com"). The caller has checked the client.
export async function setGscSite(userId: string, clientSlug: string, siteUrl: string | null): Promise<void> {
  return updateClient(userId, clientSlug, { gsc_site_url: siteUrl });
}

export type GoogleLogin = {
  // The google_accounts row (null for a default login saved before that table).
  accountId: string | null;
  email: string | null;
  refreshToken: string;
};

// The Google login a client's Google Analytics reads with: its own, else the
// account's default one (what getGa4Connection uses).
export async function clientGoogleLogin(userId: string, client: { google_account_id: string | null }): Promise<GoogleLogin | null> {
  const own = await getGoogleAccount(userId, client.google_account_id);
  if (own) return { accountId: own.id, email: own.email, refreshToken: own.refresh_token };
  const conn = await readConnection(userId);
  if (!conn?.refresh_token) return null;
  const accounts = await listGoogleAccounts(userId);
  const same = conn.email ? accounts.find((a) => a.email === conn.email) : undefined;
  return { accountId: same?.id ?? null, email: conn.email, refreshToken: conn.refresh_token };
}

// Disconnects a Google login everywhere at once: Google revokes its access,
// and the app forgets it (its google_accounts row, whose clients and Google
// Ads accounts then point at no login, and the default connection when it is
// the same login). Removing it here but not at Google, or the other way
// round, would leave a login that looks connected and fails.
export async function removeGoogleLogin(userId: string, login: GoogleLogin): Promise<void> {
  await revokeToken(login.refreshToken);
  const admin = createAdminClient();
  if (login.accountId) {
    const { error } = await admin.from("google_accounts").delete().eq("user_id", userId).eq("id", login.accountId);
    if (error) throw error;
  }
  const { data: conn, error: readError } = await admin.from("ga4_connections").select("email").eq("user_id", userId).maybeSingle();
  if (readError) throw readError;
  if (conn && (!login.accountId || (login.email && conn.email === login.email))) {
    const { error } = await admin.from("ga4_connections").delete().eq("user_id", userId);
    if (error) throw error;
  }
}
