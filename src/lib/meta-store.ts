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

// ---------- Nightly sync (part 2) ----------

export type MetaSyncStatus = "pending" | "ok" | "reconnect" | "no_access" | "rate_limited" | "error";

export type MetaSyncState = {
  ad_account_id: string;
  synced_at: string | null;
  full_synced_at: string | null;
  status: MetaSyncStatus;
  error_code: string | null;
};

export type MetaAccountToSync = { ownerId: string; adAccountId: string; timeZone: string | null; state: MetaSyncState | null };

// Every linked ad account (once, whichever clients show it), least recently
// synced first.
export async function metaAccountsToSync(): Promise<MetaAccountToSync[]> {
  const db = createAdminClient();
  const { data: links, error } = await db.from("meta_ad_account_links").select("owner_id, ad_account_id, time_zone").limit(10000);
  check(error);
  const { data: states, error: e2 } = await db
    .from("meta_ads_sync")
    .select("owner_id, ad_account_id, synced_at, full_synced_at, status, error_code")
    .limit(10000);
  check(e2);
  const byKey = new Map<string, MetaAccountToSync>();
  for (const l of links ?? []) {
    const key = `${l.owner_id}:${l.ad_account_id}`;
    if (!byKey.has(key)) byKey.set(key, { ownerId: l.owner_id, adAccountId: l.ad_account_id, timeZone: l.time_zone, state: null });
  }
  for (const s of states ?? []) {
    const a = byKey.get(`${s.owner_id}:${s.ad_account_id}`);
    if (a) a.state = s as MetaSyncState;
  }
  return [...byKey.values()].sort((a, b) => (a.state?.synced_at ?? "").localeCompare(b.state?.synced_at ?? ""));
}

export async function metaSyncStates(ownerId: string, ids: string[]): Promise<MetaSyncState[]> {
  if (!ids.length) return [];
  const { data, error } = await createAdminClient()
    .from("meta_ads_sync")
    .select("ad_account_id, synced_at, full_synced_at, status, error_code")
    .eq("owner_id", ownerId)
    .in("ad_account_id", ids);
  check(error);
  return (data ?? []) as MetaSyncState[];
}

export async function saveMetaSyncState(
  ownerId: string,
  adAccountId: string,
  patch: { status: MetaSyncStatus; error_code?: string | null; synced_at?: string; full_synced_at?: string }
): Promise<void> {
  const { error } = await createAdminClient()
    .from("meta_ads_sync")
    .upsert({ owner_id: ownerId, ad_account_id: adAccountId, error_code: null, ...patch }, { onConflict: "owner_id,ad_account_id" });
  check(error);
}

export type MetaDailyInput = {
  date: string;
  campaignId: string;
  campaignName: string;
  objective: string | null;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  leads: number;
  purchases: number;
  purchaseValue: number;
  actions: Record<string, number>;
};

// Replaces the account's rows in [since, until] with these (a campaign that no
// longer has results there loses its old rows).
export async function replaceMetaDaily(
  ownerId: string,
  adAccountId: string,
  since: string,
  until: string,
  rows: MetaDailyInput[]
): Promise<void> {
  const db = createAdminClient();
  const now = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("meta_ads_campaign_daily").upsert(
      rows.slice(i, i + 500).map((r) => ({
        owner_id: ownerId,
        ad_account_id: adAccountId,
        date: r.date,
        campaign_id: r.campaignId,
        campaign_name: r.campaignName,
        objective: r.objective,
        spend: r.spend,
        impressions: r.impressions,
        reach: r.reach,
        clicks: r.clicks,
        link_clicks: r.linkClicks,
        leads: r.leads,
        purchases: r.purchases,
        purchase_value: r.purchaseValue,
        actions: r.actions,
        updated_at: now,
      })),
      { onConflict: "owner_id,ad_account_id,date,campaign_id" }
    );
    check(error);
  }
  // Rows in the window this sync didn't write are stale.
  const { error } = await db
    .from("meta_ads_campaign_daily")
    .delete()
    .eq("owner_id", ownerId)
    .eq("ad_account_id", adAccountId)
    .gte("date", since)
    .lte("date", until)
    .lt("updated_at", now);
  check(error);
}

// Deletes the results and sync state of ad accounts no client shows any more.
export async function pruneUnlinkedMeta(): Promise<number> {
  const db = createAdminClient();
  const { data: links, error } = await db.from("meta_ad_account_links").select("owner_id, ad_account_id").limit(10000);
  check(error);
  const linked = new Set((links ?? []).map((l) => `${l.owner_id}:${l.ad_account_id}`));
  const { data: states, error: e2 } = await db.from("meta_ads_sync").select("owner_id, ad_account_id").limit(10000);
  check(e2);
  let removed = 0;
  for (const s of states ?? []) {
    if (linked.has(`${s.owner_id}:${s.ad_account_id}`)) continue;
    const del = await db.from("meta_ads_campaign_daily").delete().eq("owner_id", s.owner_id).eq("ad_account_id", s.ad_account_id);
    check(del.error);
    const del2 = await db.from("meta_ads_sync").delete().eq("owner_id", s.owner_id).eq("ad_account_id", s.ad_account_id);
    check(del2.error);
    removed++;
  }
  return removed;
}
