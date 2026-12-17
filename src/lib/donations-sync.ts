import { addDays, todayUtc } from "@/lib/dates";
import { donorSecret } from "@/lib/donations-key";
import { PlatformError } from "@/lib/donation-api";
import { readPlatform } from "@/lib/donation-platforms";
import { deleteDonations, setConnectionStatus, upsertDonations, type DonationConnection } from "@/lib/donations-store";
import { isEnRegion, readEngagingNetworks } from "@/lib/engaging-networks";
import { upsertSubmissions } from "@/lib/form-submissions-store";

// How far back a read goes: 400 days the first time, then the last 45 (to pick
// up refunds and late changes). Engaging Networks reaches back 31 days, and
// after the first read takes the last 7 (each day is final the next morning).
export const FIRST_SYNC_DAYS = 400;
export const SYNC_DAYS = 45;
export const FORMS_SYNC_DAYS = 7;

// What one read found: records seen, donations or submissions in the window,
// how many carry UTMs, whether it stopped at its limit, and for a CRM whether
// its export has the UTM columns at all.
export type SyncRead = { seen: number; count: number; withUtm: number; truncated: boolean; utmColumns?: boolean };

export type SyncResult = { status: "ok" | "reconnect" | "rate_limited" | "error"; read?: SyncRead; code?: string };

// Reads one connection (GET only) and stores what it brings: donations (and
// takes refunded ones out), or form submissions.
export async function syncConnection(conn: DonationConnection): Promise<SyncResult> {
  if (!conn.credentials) {
    await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status: "reconnect" });
    return { status: "reconnect" };
  }
  const startedAt = new Date().toISOString();
  try {
    let read: SyncRead;
    if (conn.platform === "engagingnetworks") {
      const region = conn.credentials.login;
      if (!isEnRegion(region)) throw new PlatformError("auth", 401);
      const since = addDays(todayUtc(), -(conn.syncedAt ? FORMS_SYNC_DAYS : 31));
      const r = await readEngagingNetworks(region, conn.credentials.apiKey, since, donorSecret());
      await upsertSubmissions(conn.ownerId, conn.clientId, "engagingnetworks", r.submissions);
      read = { seen: r.seen, count: r.submissions.length, withUtm: r.withUtm, truncated: r.truncated, utmColumns: r.utmColumns };
    } else {
      const since = addDays(todayUtc(), -(conn.syncedAt ? SYNC_DAYS : FIRST_SYNC_DAYS));
      const r = await readPlatform(conn.platform, conn.credentials, since, donorSecret());
      await upsertDonations(conn.ownerId, conn.clientId, conn.platform, r.donations);
      if (r.refunded.length) await deleteDonations(conn.ownerId, conn.clientId, conn.platform, r.refunded);
      read = { seen: r.seen, count: r.donations.length, withUtm: r.withUtm, truncated: r.truncated };
    }
    await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status: "ok", synced_at: startedAt });
    return { status: "ok", read };
  } catch (e) {
    if (!(e instanceof PlatformError)) throw e;
    const status = e.kind === "auth" ? "reconnect" : e.kind === "rate" ? "rate_limited" : "error";
    await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status, error_code: String(e.status) });
    return { status, code: String(e.status) };
  }
}
