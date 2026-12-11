// Acknowledged anomalies (migration 20261006_anomaly_acks.sql). Server-only:
// every read and write goes through the service role and is scoped by the
// owner and the client. Anomalies themselves are computed on read and never
// stored; only the "someone has seen this" mark is.
import { createAdminClient } from "@/lib/supabase/admin";

export type AnomalyAck = { anomaly_id: string; acknowledged_at: string; acknowledged_by: string | null };

// Alerts are listed for weeks, not months, so older marks are deleted.
export const ACK_RETENTION_DAYS = 180;

// The table doesn't exist yet: the migration hasn't been run.
export class AnomalySetupError extends Error {
  constructor() {
    super("Run supabase/migrations/20261006_anomaly_acks.sql in Supabase to save acknowledgements.");
    this.name = "AnomalySetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205"].includes(error.code ?? "")) throw new AnomalySetupError();
  throw error;
}

function cutoff(now = Date.now()): string {
  return new Date(now - ACK_RETENTION_DAYS * 86_400_000).toISOString();
}

export async function listAnomalyAcks(ownerId: string, clientId: string): Promise<AnomalyAck[]> {
  const { data, error } = await createAdminClient()
    .from("anomaly_acks")
    .select("anomaly_id, acknowledged_at, acknowledged_by")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .gte("acknowledged_at", cutoff())
    .order("acknowledged_at", { ascending: false })
    .limit(1000);
  check(error);
  return (data ?? []) as AnomalyAck[];
}

export async function saveAnomalyAck(ownerId: string, clientId: string, anomalyId: string, by: string | null): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.from("anomaly_acks").upsert(
    { owner_id: ownerId, client_id: clientId, anomaly_id: anomalyId, acknowledged_at: new Date().toISOString(), acknowledged_by: by },
    { onConflict: "owner_id,client_id,anomaly_id" }
  );
  check(error);
  // Best effort: drop this client's marks past the retention window.
  await admin.from("anomaly_acks").delete().eq("owner_id", ownerId).eq("client_id", clientId).lt("acknowledged_at", cutoff());
}

export async function deleteAnomalyAck(ownerId: string, clientId: string, anomalyId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("anomaly_acks")
    .delete()
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("anomaly_id", anomalyId);
  check(error);
}
