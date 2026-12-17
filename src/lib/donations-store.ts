import { createAdminClient } from "@/lib/supabase/admin";
import { chunked } from "@/lib/db-paging";
import { decryptPlatformKey, encryptPlatformKey } from "@/lib/donations-key";
import { DONATION_PLATFORMS, packCredentials, unpackCredentials, type Credentials, type Donation, type DonationSource, type Platform, type StoredDonation } from "@/lib/donations";

export type { Platform };

// The only file that reads or writes donation_connections and donations.

export const DONATIONS_MIGRATION = "20270101_donations.sql";

export class DonationsSetupError extends Error {
  constructor() {
    super(`The donations tables are missing. Run supabase/migrations/${DONATIONS_MIGRATION} in Supabase.`);
    this.name = "DonationsSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new DonationsSetupError();
  throw error;
}

export type ConnectionStatus = "pending" | "ok" | "reconnect" | "error" | "rate_limited";

export type DonationConnection = {
  ownerId: string;
  clientId: string;
  platform: Platform;
  connectedAt: string;
  syncedAt: string | null;
  status: ConnectionStatus;
  errorCode: string | null;
  // Null when the stored key can't be decrypted (DONATIONS_KEY changed).
  credentials: Credentials | null;
};

type ConnRow = {
  owner_id: string;
  client_id: string;
  platform: Platform;
  key_encrypted: string;
  connected_at: string;
  synced_at: string | null;
  status: ConnectionStatus;
  error_code: string | null;
};

function toConnection(r: ConnRow): DonationConnection {
  let credentials: Credentials | null = null;
  try {
    const plain = decryptPlatformKey(r.key_encrypted);
    credentials = plain ? unpackCredentials(plain) : null;
  } catch {
    credentials = null;
  }
  return {
    ownerId: r.owner_id,
    clientId: r.client_id,
    platform: r.platform,
    connectedAt: r.connected_at,
    syncedAt: r.synced_at,
    status: credentials ? r.status : "reconnect",
    errorCode: r.error_code,
    credentials,
  };
}

const CONN_COLUMNS = "owner_id, client_id, platform, key_encrypted, connected_at, synced_at, status, error_code";

export async function getConnection(ownerId: string, clientId: string, platform: Platform): Promise<DonationConnection | null> {
  const { data, error } = await createAdminClient()
    .from("donation_connections")
    .select(CONN_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("platform", platform)
    .maybeSingle();
  check(error);
  return data ? toConnection(data as ConnRow) : null;
}

export async function allConnections(): Promise<DonationConnection[]> {
  const { data, error } = await createAdminClient().from("donation_connections").select(CONN_COLUMNS).limit(5000);
  check(error);
  return ((data ?? []) as ConnRow[]).map(toConnection).sort((a, b) => (a.syncedAt ?? "").localeCompare(b.syncedAt ?? ""));
}

// The client's connections, one per platform at most.
export async function clientConnections(ownerId: string, clientId: string): Promise<DonationConnection[]> {
  const { data, error } = await createAdminClient().from("donation_connections").select(CONN_COLUMNS).eq("owner_id", ownerId).eq("client_id", clientId);
  check(error);
  return ((data ?? []) as ConnRow[]).map(toConnection);
}

export async function saveConnection(ownerId: string, clientId: string, platform: Platform, credentials: Credentials, connectedBy: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("donation_connections")
    .upsert(
      {
        owner_id: ownerId,
        client_id: clientId,
        platform,
        key_encrypted: encryptPlatformKey(packCredentials(credentials)),
        connected_by: connectedBy,
        connected_at: new Date().toISOString(),
        synced_at: null,
        status: "pending",
        error_code: null,
      },
      { onConflict: "owner_id,client_id,platform" }
    );
  check(error);
}

export async function setConnectionStatus(
  ownerId: string,
  clientId: string,
  platform: Platform,
  patch: { status: ConnectionStatus; error_code?: string | null; synced_at?: string }
): Promise<void> {
  const { error } = await createAdminClient()
    .from("donation_connections")
    .update({ error_code: null, ...patch })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("platform", platform);
  check(error);
}

// Deletes the stored key. The donations read with it stay.
export async function deleteConnection(ownerId: string, clientId: string, platform: Platform): Promise<void> {
  check((await createAdminClient().from("donation_connections").delete().eq("owner_id", ownerId).eq("client_id", clientId).eq("platform", platform)).error);
}

// Adds or updates donations (by source and the platform's ID).
export async function upsertDonations(ownerId: string, clientId: string, source: DonationSource, list: Donation[]): Promise<number> {
  const db = createAdminClient();
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const rows = list.filter((d) => !seen.has(d.externalId) && seen.add(d.externalId));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("donations").upsert(
      rows.slice(i, i + 500).map((d) => ({
        owner_id: ownerId,
        client_id: clientId,
        source,
        external_id: d.externalId,
        donated_at: d.donatedAt,
        amount: d.amount,
        currency: d.currency,
        recurring: d.recurring,
        donor_key: d.donorKey,
        campaign: d.campaign,
        utm_source: d.utm.source,
        utm_medium: d.utm.medium,
        utm_campaign: d.utm.campaign,
        utm_content: d.utm.content,
        utm_term: d.utm.term,
        updated_at: now,
      })),
      { onConflict: "owner_id,client_id,source,external_id" }
    );
    check(error);
  }
  return rows.length;
}

export async function deleteDonations(ownerId: string, clientId: string, source: DonationSource, ids?: string[]): Promise<void> {
  const db = createAdminClient();
  if (!ids) {
    check((await db.from("donations").delete().eq("owner_id", ownerId).eq("client_id", clientId).eq("source", source)).error);
    return;
  }
  for (const part of chunked(ids)) {
    check((await db.from("donations").delete().eq("owner_id", ownerId).eq("client_id", clientId).eq("source", source).in("external_id", part)).error);
  }
}

const MAX_ROWS = 100_000;

// The client's donations in [start, end] (days in UTC), 1,000 at a time.
export async function donationRows(ownerId: string, clientId: string, start: string, end: string): Promise<StoredDonation[]> {
  const db = createAdminClient();
  const out: StoredDonation[] = [];
  for (let from = 0; out.length < MAX_ROWS; from += 1000) {
    const { data, error } = await db
      .from("donations")
      .select("source, donated_at, amount, currency, recurring, donor_key, campaign, utm_source, utm_medium, utm_campaign")
      .eq("owner_id", ownerId)
      .eq("client_id", clientId)
      .gte("donated_at", `${start}T00:00:00Z`)
      .lte("donated_at", `${end}T23:59:59.999Z`)
      .order("donated_at")
      .order("source")
      .order("external_id")
      .range(from, from + 999);
    check(error);
    out.push(...((data ?? []) as StoredDonation[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// Each donor's first donation day with the client (UTC), for these donor codes.
export async function firstSeen(ownerId: string, clientId: string, keys: string[]): Promise<Map<string, string>> {
  const db = createAdminClient();
  const out = new Map<string, string>();
  for (const part of chunked([...new Set(keys)])) {
    const { data, error } = await db
      .from("donations")
      .select("donor_key, donated_at")
      .eq("owner_id", ownerId)
      .eq("client_id", clientId)
      .in("donor_key", part)
      .limit(10000);
    check(error);
    for (const r of (data ?? []) as { donor_key: string; donated_at: string }[]) {
      const day = String(r.donated_at).slice(0, 10);
      const was = out.get(r.donor_key);
      if (!was || day < was) out.set(r.donor_key, day);
    }
  }
  return out;
}

export async function donationCounts(ownerId: string, clientId: string): Promise<Record<DonationSource, number>> {
  const db = createAdminClient();
  const count = async (source: DonationSource) => {
    const { count: n, error } = await db
      .from("donations")
      .select("external_id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("client_id", clientId)
      .eq("source", source);
    check(error);
    return n ?? 0;
  };
  const sources: DonationSource[] = [...DONATION_PLATFORMS, "csv"];
  const counts = await Promise.all(sources.map(count));
  return Object.fromEntries(sources.map((s, i) => [s, counts[i]])) as Record<DonationSource, number>;
}

// ---------- Key request links (donation_key_requests) ----------

export const KEY_REQUESTS_MIGRATION = "20270102_donation_key_requests.sql";

export class KeyRequestsSetupError extends Error {
  constructor() {
    super(`The key request links table is missing. Run supabase/migrations/${KEY_REQUESTS_MIGRATION} in Supabase.`);
    this.name = "KeyRequestsSetupError";
  }
}

function checkLinks(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new KeyRequestsSetupError();
  throw error;
}

export type KeyRequest = {
  id: string;
  ownerId: string;
  clientId: string;
  platform: Platform;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
};

type KeyRequestRow = {
  id: string;
  owner_id: string;
  client_id: string;
  platform: Platform;
  created_by: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
};

const LINK_COLUMNS = "id, owner_id, client_id, platform, created_by, created_at, expires_at, used_at, revoked_at";

function toKeyRequest(r: KeyRequestRow): KeyRequest {
  return {
    id: r.id,
    ownerId: r.owner_id,
    clientId: r.client_id,
    platform: r.platform,
    createdBy: r.created_by,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    usedAt: r.used_at,
    revokedAt: r.revoked_at,
  };
}

// Cancels the client's open links for the platform (not used, not cancelled).
export async function revokeKeyRequests(ownerId: string, clientId: string, platform: Platform): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("donation_key_requests")
    .update({ revoked_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("platform", platform)
    .is("used_at", null)
    .is("revoked_at", null)
    .select("id");
  checkLinks(error);
  return (data ?? []).length;
}

// A new link (cancels any earlier open one for the client and platform).
export async function createKeyRequest(
  ownerId: string,
  clientId: string,
  platform: Platform,
  tokenHash: string,
  createdBy: string,
  expiresAt: string
): Promise<KeyRequest> {
  await revokeKeyRequests(ownerId, clientId, platform);
  const { data, error } = await createAdminClient()
    .from("donation_key_requests")
    .insert({ owner_id: ownerId, client_id: clientId, platform, token_hash: tokenHash, created_by: createdBy, expires_at: expiresAt })
    .select(LINK_COLUMNS)
    .single();
  checkLinks(error);
  return toKeyRequest(data as KeyRequestRow);
}

// The client's newest link for each platform, whatever its state.
export async function latestKeyRequests(ownerId: string, clientId: string): Promise<Partial<Record<Platform, KeyRequest>>> {
  const { data, error } = await createAdminClient()
    .from("donation_key_requests")
    .select(LINK_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(200);
  checkLinks(error);
  const out: Partial<Record<Platform, KeyRequest>> = {};
  for (const r of (data ?? []) as KeyRequestRow[]) if (!out[r.platform]) out[r.platform] = toKeyRequest(r);
  return out;
}

export async function keyRequestByHash(tokenHash: string): Promise<KeyRequest | null> {
  const { data, error } = await createAdminClient().from("donation_key_requests").select(LINK_COLUMNS).eq("token_hash", tokenHash).maybeSingle();
  checkLinks(error);
  return data ? toKeyRequest(data as KeyRequestRow) : null;
}

// Marks the link used, only if it's still open: false when someone else used,
// cancelled or outlived it first.
export async function claimKeyRequest(id: string): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("donation_key_requests")
    .update({ used_at: now })
    .eq("id", id)
    .is("used_at", null)
    .is("revoked_at", null)
    .gt("expires_at", now)
    .select("id");
  checkLinks(error);
  return (data ?? []).length === 1;
}

// Opens a claimed link again (the key couldn't be saved after all).
export async function releaseKeyRequest(id: string): Promise<void> {
  checkLinks((await createAdminClient().from("donation_key_requests").update({ used_at: null }).eq("id", id)).error);
}

// ---------- An export job a connection is waiting on (EveryAction) ----------

// "<job id>|<window start, ISO>", or null. Null too before the migration that
// adds the column (20270107_everyaction.sql) runs.
export async function pendingJob(ownerId: string, clientId: string, platform: Platform): Promise<{ id: string; from: string } | null> {
  const { data, error } = await createAdminClient()
    .from("donation_connections")
    .select("pending_job")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("platform", platform)
    .maybeSingle();
  if (error) return null;
  const v = (data as { pending_job?: string | null } | null)?.pending_job ?? null;
  const i = v ? v.indexOf("|") : -1;
  return v && i > 0 ? { id: v.slice(0, i), from: v.slice(i + 1) } : null;
}

export async function setPendingJob(ownerId: string, clientId: string, platform: Platform, job: { id: string; from: string } | null): Promise<void> {
  const { error } = await createAdminClient()
    .from("donation_connections")
    .update({ pending_job: job ? `${job.id}|${job.from}`.slice(0, 100) : null })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("platform", platform);
  check(error);
}
