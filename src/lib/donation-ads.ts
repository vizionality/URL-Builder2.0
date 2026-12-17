// The client's ad spend for cost per donor: Google Ads and Meta campaign spend
// from the nightly syncs (the app's own stored rows; no call to Google or
// Meta), in [start, end], kept to the donations' currency. Server-only.
import { linkedAccounts, reportRows } from "@/lib/google-ads-store";
import { linkedMetaAccounts, metaReportRows, metaSyncStates } from "@/lib/meta-store";
import type { SpendRow } from "@/lib/donation-roi";

export type AdSpend = {
  rows: SpendRow[];
  // Which platforms have synced accounts for the client.
  google: boolean;
  meta: boolean;
  // Why some spend isn't counted (another currency, still syncing, couldn't load).
  notes: string[];
};

const sameCurrency = (a: string | null, b: string | null) => !a || !b || a.toUpperCase() === b.toUpperCase();

export async function adSpend(ownerId: string, clientId: string, start: string, end: string, currency: string | null): Promise<AdSpend> {
  const out: AdSpend = { rows: [], google: false, meta: false, notes: [] };
  await Promise.all([
    (async () => {
      try {
        const accounts = await linkedAccounts(ownerId, clientId);
        if (!accounts.length) return;
        const synced = accounts.filter((a) => a.backfilled_at);
        if (!synced.length) return void out.notes.push("The client's Google Ads accounts are still syncing.");
        const usable = synced.filter((a) => sameCurrency(a.currency_code, currency));
        if (usable.length < synced.length) out.notes.push(`Google Ads accounts in another currency than ${currency} aren't counted.`);
        if (!usable.length) return;
        out.google = true;
        const grant = new Map(usable.map((a) => [a.customer_id, Boolean(a.ad_grants)]));
        const rows = await reportRows(ownerId, [...grant.keys()], start, end);
        for (const r of rows) {
          const spend = (Number(r.cost_micros) || 0) / 1_000_000;
          if (spend > 0) out.rows.push({ platform: "google", grant: grant.get(r.customer_id) ?? false, campaign: r.campaign_name ?? "", spend });
        }
      } catch (e) {
        console.error("Donations: Google Ads spend failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
        out.notes.push("Google Ads spend couldn't load. Try again later.");
      }
    })(),
    (async () => {
      try {
        const accounts = await linkedMetaAccounts(ownerId, clientId);
        if (!accounts.length) return;
        const states = await metaSyncStates(ownerId, accounts.map((a) => a.id));
        const synced = accounts.filter((a) => states.some((s) => s.ad_account_id === a.id && s.synced_at));
        if (!synced.length) return void out.notes.push("The client's Meta ad accounts are still syncing.");
        const usable = synced.filter((a) => sameCurrency(a.currency, currency));
        if (usable.length < synced.length) out.notes.push(`Meta ad accounts in another currency than ${currency} aren't counted.`);
        if (!usable.length) return;
        out.meta = true;
        const rows = await metaReportRows(ownerId, usable.map((a) => a.id), start, end);
        for (const r of rows) {
          const spend = Number(r.spend) || 0;
          if (spend > 0) out.rows.push({ platform: "meta", grant: false, campaign: r.campaign_name ?? "", spend });
        }
      } catch (e) {
        console.error("Donations: Meta spend failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
        out.notes.push("Meta spend couldn't load. Try again later.");
      }
    })(),
  ]);
  return out;
}
