// SearchApi reads kept per client (`search_snapshots`, migration
// 20261224_search_snapshots.sql; RLS-no-policies, only this file queries it).
import { createAdminClient } from "@/lib/supabase/admin";

export const SNAPSHOTS_MIGRATION = "20261224_search_snapshots.sql";
export type SnapshotKind = "seo_competitors" | "local_rankings" | "local_listing";
export type SnapshotRow<T> = { data: T | null; area: string | null; fetched_at: string | null; error: string | null };

export class SnapshotsSetupError extends Error {
  constructor() {
    super(`Run supabase/migrations/${SNAPSHOTS_MIGRATION} in Supabase to turn this on.`);
    this.name = "SnapshotsSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703", "23514"].includes(error.code ?? "")) throw new SnapshotsSetupError();
  throw error;
}

export async function getSnapshot<T>(ownerId: string, clientId: string, kind: SnapshotKind): Promise<SnapshotRow<T> | null> {
  const { data, error } = await createAdminClient()
    .from("search_snapshots")
    .select("data, area, fetched_at, error")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("kind", kind)
    .maybeSingle();
  check(error);
  return (data as SnapshotRow<T> | null) ?? null;
}

// A refresh: new data (with when), or (data null) only the error, keeping the last data.
export async function saveSnapshot<T>(ownerId: string, clientId: string, kind: SnapshotKind, data: T | null, area: string | null, err: string | null) {
  const admin = createAdminClient();
  if (data !== null) {
    const { error } = await admin
      .from("search_snapshots")
      .upsert({ owner_id: ownerId, client_id: clientId, kind, data, area, fetched_at: new Date().toISOString(), error: err });
    check(error);
    return;
  }
  const { data: updated, error } = await admin
    .from("search_snapshots")
    .update({ error: err })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("kind", kind)
    .select("kind");
  check(error);
  if (!updated?.length) {
    const { error: e2 } = await admin.from("search_snapshots").insert({ owner_id: ownerId, client_id: clientId, kind, area, error: err });
    check(e2);
  }
}

export async function deleteSnapshot(ownerId: string, clientId: string, kind: SnapshotKind) {
  const { error } = await createAdminClient().from("search_snapshots").delete().eq("owner_id", ownerId).eq("client_id", clientId).eq("kind", kind);
  check(error);
}
