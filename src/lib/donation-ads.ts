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
  // The currency counted: the one asked for, else the one most linked accounts use.
  currency: string | null;
};

const sameCurrency = (a: string | null, b: string | null) => !a || !b || a.toUpperCase() === b.toUpperCase();

export async function adSpend(ownerId: string, clientId: string, start: string, end: string, asked: string | null): Promise<AdSpend> {
  // Without a currency asked for (form submissions have none), the one most
  // of the client's linked ad accounts use, so totals never mix currencies.
  let currency = asked;
  if (!currency) {
    const [g, m] = await Promise.all([linkedAccounts(ownerId, clientId).catch(() => []), linkedMetaAccounts(ownerId, clientId).catch(() => [])]);
    const counts = new Map<string, number>();
    for (const c of [...g.map((a) => a.currency_code), ...m.map((a) => a.currency)]) if (c) counts.set(c.toUpperCase(), (counts.get(c.toUpperCase()) ?? 0) + 1);
    currency = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  }
  const out: AdSpend = { rows: [], google: false, meta: false, notes: [], currency };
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
