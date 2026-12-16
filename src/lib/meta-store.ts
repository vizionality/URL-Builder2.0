import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken, encryptToken } from "@/lib/meta-crypto";

// The only file that reads or writes meta_connections and meta_ad_account_links.

export const META_MIGRATION = "20261227_meta_ads.sql";

export class MetaSetupError extends Error {
  constructor() {
    super(`Meta Ads tables are missing. Run supabase/migrations/${META_MIGRATION} in Supabase.`);
    this.name = "MetaSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new MetaSetupError();
  throw error;
}

export type MetaConnection = {
  metaUserId: string;
  metaUserName: string | null;
  expiresAt: string | null;
  connectedAt: string;
  needsReconnect: boolean;
  // Null when the stored token can't be decrypted (META_TOKEN_KEY changed):
  // the page then asks to reconnect.
  token: string | null;
};

export async function getMetaConnection(ownerId: string): Promise<MetaConnection | null> {
  const { data, error } = await createAdminClient()
    .from("meta_connections")
    .select("meta_user_id, meta_user_name, token_encrypted, token_expires_at, connected_at, needs_reconnect_at")
    .eq("owner_id", ownerId)
    .maybeSingle();
  check(error);
  if (!data) return null;
  let token: string | null = null;
  try {
    token = decryptToken(data.token_encrypted);
  } catch {
    token = null;
  }
  return {
    metaUserId: data.meta_user_id,
    metaUserName: data.meta_user_name,
    expiresAt: data.token_expires_at,
    connectedAt: data.connected_at,
    needsReconnect: Boolean(data.needs_reconnect_at) || !token,
    token,
  };
}

export async function saveMetaConnection(
  ownerId: string,
  connectedBy: string,
  user: { id: string; name: string | null },
  token: string,
  expiresAt: Date | null
): Promise<void> {
  const { error } = await createAdminClient()
    .from("meta_connections")
    .upsert(
      {
        owner_id: ownerId,
        meta_user_id: user.id,
        meta_user_name: user.name,
        token_encrypted: encryptToken(token),
        token_expires_at: expiresAt?.toISOString() ?? null,
        connected_by: connectedBy,
        connected_at: new Date().toISOString(),
        needs_reconnect_at: null,
      },
      { onConflict: "owner_id" }
    );
  check(error);
}

// Meta refused the token: keep the row (and the links) so reconnecting picks up
// where it left off, but stop using it.
export async function markMetaReconnect(ownerId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("meta_connections")
    .update({ needs_reconnect_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .is("needs_reconnect_at", null);
  check(error);
}

// Deletes the stored token. The ad account links stay, so reconnecting the
// same login brings the clients back as they were.
export async function deleteMetaConnection(ownerId: string): Promise<void> {
  const { error } = await createAdminClient().from("meta_connections").delete().eq("owner_id", ownerId);
  check(error);
}

export type LinkedMetaAccount = { id: string; name: string | null; currency: string | null; timeZone: string | null };

export async function linkedMetaAccounts(ownerId: string, clientId: string): Promise<LinkedMetaAccount[]> {
  const { data, error } = await createAdminClient()
    .from("meta_ad_account_links")
    .select("ad_account_id, name, currency, time_zone")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("created_at", { ascending: true });
  check(error);
  return (data ?? []).map((r) => ({ id: r.ad_account_id, name: r.name, currency: r.currency, timeZone: r.time_zone }));
}

export const MAX_META_ACCOUNTS = 20;

// Replaces the client's linked ad accounts with this list.
export async function saveMetaClientAccounts(ownerId: string, clientId: string, accounts: LinkedMetaAccount[]): Promise<void> {
  const db = createAdminClient();
  const keep = accounts.map((a) => a.id);
  let del = db.from("meta_ad_account_links").delete().eq("owner_id", ownerId).eq("client_id", clientId);
  if (keep.length) del = del.not("ad_account_id", "in", `(${keep.join(",")})`);
  check((await del).error);
  if (!accounts.length) return;
  const { error } = await db.from("meta_ad_account_links").upsert(
    accounts.map((a) => ({
      owner_id: ownerId,
      client_id: clientId,
      ad_account_id: a.id,
      name: a.name,
      currency: a.currency,
      time_zone: a.timeZone,
    })),
    { onConflict: "owner_id,client_id,ad_account_id" }
  );
  check(error);
}
