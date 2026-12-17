import { todayIn } from "@/lib/dates";
import { MetaApiError, metaConfig } from "@/lib/meta-api";
import { readMetaAudit } from "@/lib/meta-audit-read";
import { readMetaImages } from "@/lib/meta-images";
import { BREAKDOWN_KINDS, fetchBreakdownDaily, fetchCampaignDaily, syncWindow } from "@/lib/meta-insights";
import {
  getMetaConnection,
  MetaSetupError,
  markMetaReconnect,
  replaceMetaBreakdowns,
  replaceMetaDaily,
  saveBreakdownsError,
  saveMetaAudit,
  replaceMetaImages,
  saveMetaSyncState,
  type MetaAccountToSync,
  type MetaConnection,
  type MetaSyncStatus,
} from "@/lib/meta-store";

// Where and who, on the same window as the campaigns. A failure is saved as
// breakdowns_error and never fails the campaign sync; until the breakdowns
// migration has run it's skipped.
async function syncBreakdowns(a: MetaAccountToSync, win: { since: string; until: string }, token: string, appSecret: string): Promise<void> {
  try {
    for (const kind of BREAKDOWN_KINDS) {
      const rows = await fetchBreakdownDaily(a.adAccountId, kind, win.since, win.until, token, appSecret);
      await replaceMetaBreakdowns(a.ownerId, a.adAccountId, kind, win.since, win.until, rows);
    }
    await saveBreakdownsError(a.ownerId, a.adAccountId, null).catch(() => {});
  } catch (e) {
    if (e instanceof MetaSetupError) return;
    if (!(e instanceof MetaApiError)) {
      console.error("meta: breakdowns failed:", e instanceof Error ? e.message : e);
      return;
    }
    await saveBreakdownsError(a.ownerId, a.adAccountId, String(e.code ?? e.status).slice(0, 40)).catch(() => {});
  }
}

// The Campaign Audit's settings read (GET only). A failure keeps the last
// snapshot with its error and never fails the sync; skipped until the audit
// migration has run.
export async function auditAccount(ownerId: string, adAccountId: string, token: string, appSecret: string): Promise<"ok" | "setup" | MetaApiError> {
  try {
    const snapshot = await readMetaAudit(adAccountId, token, appSecret);
    await saveMetaAudit(ownerId, adAccountId, snapshot, null);
    return "ok";
  } catch (e) {
    if (e instanceof MetaSetupError) return "setup";
    if (!(e instanceof MetaApiError)) {
      console.error("meta: audit read failed:", e instanceof Error ? e.message : e);
      await saveMetaAudit(ownerId, adAccountId, null, "error").catch(() => {});
      return new MetaApiError("other", null, 500);
    }
    await saveMetaAudit(ownerId, adAccountId, null, String(e.code ?? e.status).slice(0, 40)).catch(() => {});
    return e;
  }
}

// The ad account's images for Campaign Plans (GET only). A failure keeps the
// last read and never fails the sync; skipped until the images migration has run.
async function syncImages(ownerId: string, adAccountId: string, token: string, appSecret: string): Promise<void> {
  try {
    await replaceMetaImages(ownerId, adAccountId, await readMetaImages(adAccountId, token, appSecret));
  } catch (e) {
    if (e instanceof MetaSetupError) return;
    console.error("meta: images failed:", e instanceof MetaApiError ? e.message : e instanceof Error ? e.message.slice(0, 200) : "unknown");
  }
}

export type MetaSyncOutcome = { adAccountId: string; status: MetaSyncStatus; rows: number };

function statusFor(e: MetaApiError): MetaSyncStatus {
  return e.kind === "auth" ? "reconnect" : e.kind === "permission" ? "no_access" : e.kind === "rate" ? "rate_limited" : "error";
}

// Reads each account's recent daily campaign results from Meta (GET only) and
// stores them, until the time budget runs out. A refused login stops that
// account owner's accounts and asks to reconnect; Meta's rate limit stops the run.
export async function syncMetaAccounts(
  accounts: MetaAccountToSync[],
  budgetMs: number,
  now = Date.now()
): Promise<{ outcomes: MetaSyncOutcome[]; remaining: number }> {
  const cfg = metaConfig("");
  if ("missing" in cfg) return { outcomes: [], remaining: accounts.length };
  const deadline = now + budgetMs;
  const connections = new Map<string, MetaConnection | null>();
  const outcomes: MetaSyncOutcome[] = [];
  let i = 0;
  for (; i < accounts.length && Date.now() < deadline; i++) {
    const a = accounts[i];
    if (!connections.has(a.ownerId)) connections.set(a.ownerId, await getMetaConnection(a.ownerId).catch(() => null));
    const conn = connections.get(a.ownerId);
    if (!conn?.token || conn.needsReconnect) {
      await saveMetaSyncState(a.ownerId, a.adAccountId, { status: "reconnect" });
      outcomes.push({ adAccountId: a.adAccountId, status: "reconnect", rows: 0 });
      continue;
    }
    const startedAt = new Date().toISOString();
    const win = syncWindow(todayIn(a.timeZone), a.state);
    try {
      const rows = await fetchCampaignDaily(a.adAccountId, win.since, win.until, conn.token, cfg.appSecret);
      await replaceMetaDaily(a.ownerId, a.adAccountId, win.since, win.until, rows);
      await saveMetaSyncState(a.ownerId, a.adAccountId, {
        status: "ok",
        synced_at: startedAt,
        ...(win.full ? { full_synced_at: startedAt } : {}),
      });
      outcomes.push({ adAccountId: a.adAccountId, status: "ok", rows: rows.length });
      await syncBreakdowns(a, win, conn.token, cfg.appSecret);
      await auditAccount(a.ownerId, a.adAccountId, conn.token, cfg.appSecret);
      await syncImages(a.ownerId, a.adAccountId, conn.token, cfg.appSecret);
    } catch (e) {
      if (!(e instanceof MetaApiError)) throw e;
      const status = statusFor(e);
      await saveMetaSyncState(a.ownerId, a.adAccountId, { status, error_code: String(e.code ?? e.status).slice(0, 40) });
      outcomes.push({ adAccountId: a.adAccountId, status, rows: 0 });
      if (status === "reconnect") {
        await markMetaReconnect(a.ownerId).catch(() => {});
        connections.set(a.ownerId, { ...conn, needsReconnect: true });
      }
      if (status === "rate_limited") {
        i++;
        break;
      }
    }
  }
  return { outcomes, remaining: accounts.length - i };
}
