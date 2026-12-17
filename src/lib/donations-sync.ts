import { addDays, todayUtc } from "@/lib/dates";
import type { DonationPlatform } from "@/lib/donations";
import { donorSecret } from "@/lib/donations-key";
import { PlatformError } from "@/lib/donation-api";
import { readPlatform } from "@/lib/donation-platforms";
import { deleteDonations, pendingJob, setConnectionStatus, setPendingJob, upsertDonations, type DonationConnection } from "@/lib/donations-store";
import { readActionNetwork } from "@/lib/action-network";
import { EA_MAX_DAYS, columnReport, eaFields, eaJob, readEaFiles, startEaJob, wantedFields } from "@/lib/everyaction";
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
export type SyncRead = {
  seen: number;
  count: number;
  withUtm: number;
  truncated: boolean;
  utmColumns?: boolean;
  // EveryAction: the export is still being prepared (collected at the next sync).
  waiting?: boolean;
  // EveryAction: which of the account's export columns are read for what.
  columns?: { found: Record<string, string>; utm: boolean; missing: string[] };
};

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
    if (conn.platform === "everyaction") {
      const r = await syncEveryAction(conn);
      if (r.waiting) {
        // Nothing read yet: the next sync collects the export.
        if (!conn.syncedAt) await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status: "pending" });
        return { status: "ok", read: r };
      }
      await setConnectionStatus(conn.ownerId, conn.clientId, conn.platform, { status: "ok", synced_at: r.to ?? startedAt });
      return { status: "ok", read: r };
    }
    if (conn.platform === "actionnetwork") {
      const since = addDays(todayUtc(), -(conn.syncedAt ? FORMS_SYNC_DAYS : 90));
      const r = await readActionNetwork(conn.credentials.apiKey, since, donorSecret());
      await upsertSubmissions(conn.ownerId, conn.clientId, "actionnetwork", r.submissions);
      read = { seen: r.seen, count: r.submissions.length, withUtm: 0, truncated: r.truncated, utmColumns: false };
    } else if (conn.platform === "engagingnetworks") {
      const region = conn.credentials.login;
      if (!isEnRegion(region)) throw new PlatformError("auth", 401);
      const since = addDays(todayUtc(), -(conn.syncedAt ? FORMS_SYNC_DAYS : 31));
      const r = await readEngagingNetworks(region, conn.credentials.apiKey, since, donorSecret());
      await upsertSubmissions(conn.ownerId, conn.clientId, "engagingnetworks", r.submissions);
      read = { seen: r.seen, count: r.submissions.length, withUtm: r.withUtm, truncated: r.truncated, utmColumns: r.utmColumns };
    } else {
      const since = addDays(todayUtc(), -(conn.syncedAt ? SYNC_DAYS : FIRST_SYNC_DAYS));
      const r = await readPlatform(conn.platform as DonationPlatform, conn.credentials, since, donorSecret());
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

// EveryAction builds an export in the background. A sync collects the job an
// earlier one started, else starts one for everything changed since the last
// read (a day of overlap; at most 90 days back) and waits a few seconds for it.
async function syncEveryAction(conn: DonationConnection): Promise<SyncRead & { to?: string | null }> {
  const creds = conn.credentials!;
  const secret = donorSecret();
  const collect = async (files: string[], to: string | null, columns?: SyncRead["columns"]) => {
    const r = await readEaFiles(files, secret);
    await upsertSubmissions(conn.ownerId, conn.clientId, "everyaction", r.submissions);
    await setPendingJob(conn.ownerId, conn.clientId, conn.platform, null);
    const withUtm = r.submissions.filter((x) => x.utm.campaign || x.utm.source).length;
    return { seen: r.seen, count: r.submissions.length, withUtm, truncated: false, utmColumns: r.utmColumns, columns, to };
  };
  const pending = await pendingJob(conn.ownerId, conn.clientId, conn.platform);
  if (pending) {
    const job = await eaJob(creds, pending.id).catch((e) => {
      if (e instanceof PlatformError && e.kind === "other") return null;
      throw e;
    });
    if (job?.status === "Complete") return collect(job.files, job.to);
    if (job && job.status !== "Error") return { seen: 0, count: 0, withUtm: 0, truncated: false, waiting: true };
    // Failed or gone: start again below.
    await setPendingJob(conn.ownerId, conn.clientId, conn.platform, null);
  }
  const earliest = new Date(Date.now() - (EA_MAX_DAYS - 1) * 86_400_000).toISOString();
  const last = conn.syncedAt ? new Date(Date.parse(conn.syncedAt) - 86_400_000).toISOString() : earliest;
  const from = last > earliest ? last : earliest;
  const fields = await eaFields(creds);
  const names = fields.map((f) => f.fieldName).filter((n): n is string => typeof n === "string");
  const columns = columnReport(names);
  let job = await startEaJob(creds, from, wantedFields(fields));
  for (let i = 0; i < 3 && job.status !== "Complete" && job.status !== "Error"; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    job = await eaJob(creds, job.id);
  }
  if (job.status === "Complete") return collect(job.files, job.to, columns);
  if (job.status === "Error") throw new PlatformError("other", 500);
  await setPendingJob(conn.ownerId, conn.clientId, conn.platform, { id: job.id, from });
  return { seen: 0, count: 0, withUtm: 0, truncated: false, waiting: true, columns };
}
