import { todayIn } from "@/lib/dates";
import { MetaApiError, metaConfig } from "@/lib/meta-api";
import { fetchCampaignDaily, syncWindow } from "@/lib/meta-insights";
import {
  getMetaConnection,
  markMetaReconnect,
  replaceMetaDaily,
  saveMetaSyncState,
  type MetaAccountToSync,
  type MetaConnection,
  type MetaSyncStatus,
} from "@/lib/meta-store";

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
