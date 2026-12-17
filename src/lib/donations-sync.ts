import { addDays, todayUtc } from "@/lib/dates";
import { donorSecret } from "@/lib/donations-key";
import { PlatformError, readGivebutter, type GivebutterRead } from "@/lib/givebutter";
import { deleteDonations, setConnectionStatus, upsertDonations, type DonationConnection } from "@/lib/donations-store";

// How far back a read goes: 400 days the first time, then the last 45 (to pick
// up refunds and late changes).
export const FIRST_SYNC_DAYS = 400;
export const SYNC_DAYS = 45;

export type SyncResult = { status: "ok" | "reconnect" | "rate_limited" | "error"; read?: GivebutterRead; code?: string };

// Reads one connection's donations (GET only) and stores them; refunded ones
// are taken out.
export async function syncConnection(conn: DonationConnection): Promise<SyncResult> {
  if (!conn.apiKey) {
    await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status: "reconnect" });
    return { status: "reconnect" };
  }
  const startedAt = new Date().toISOString();
  const since = addDays(todayUtc(), -(conn.syncedAt ? SYNC_DAYS : FIRST_SYNC_DAYS));
  try {
    const read = await readGivebutter(conn.apiKey, since, donorSecret());
    await upsertDonations(conn.ownerId, conn.clientId, "givebutter", read.donations);
    if (read.refunded.length) await deleteDonations(conn.ownerId, conn.clientId, "givebutter", read.refunded);
    await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status: "ok", synced_at: startedAt });
    return { status: "ok", read };
  } catch (e) {
    if (!(e instanceof PlatformError)) throw e;
    const status = e.kind === "auth" ? "reconnect" : e.kind === "rate" ? "rate_limited" : "error";
    await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status, error_code: String(e.status) });
    return { status, code: String(e.status) };
  }
}
