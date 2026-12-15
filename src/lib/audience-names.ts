// The names of a client's audiences, for Claude in Campaign Plans: the GA4
// audiences with the most sessions in the last 90 days and the Google Ads
// accounts' audience lists. Names only, never numbers (the owner agreed Dec
// 15, 2026). Kept in memory for an hour per client, as plans make many calls;
// anything that can't be read is left out. Server-only.
import { addDays, todayUtc } from "@/lib/dates";
import { runReport } from "@/lib/ga4-api";
import { ga4Access } from "@/lib/campaign-data";
import { linkedAccounts, userLists } from "@/lib/google-ads-store";
import { isPlaceholder, type AudienceNames } from "@/lib/audiences";
import type { ClientRecord } from "@/lib/clients";


const MAX_NAMES = 30;
const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; names: AudienceNames }>();

async function ga4Names(ownerId: string, slug: string): Promise<string[]> {
  const access = await ga4Access(ownerId, slug);
  if ("state" in access) return [];
  const end = todayUtc();
  const rows = await runReport(access.propertyId, access.token, {
    dateRanges: [{ startDate: addDays(end, -90), endDate: end }],
    dimensions: [{ name: "audienceName" }],
    metrics: [{ name: "sessions" }],
    orderBys: [{ desc: true, metric: { metricName: "sessions" } }],
    limit: MAX_NAMES * 2,
  });
  return rows
    .map((r) => r.dimensionValues?.[0]?.value ?? "")
    .filter((n) => n && !isPlaceholder(n) && n !== "All Users")
    .slice(0, MAX_NAMES);
}

async function adsNames(ownerId: string, clientId: string): Promise<string[]> {
  const ids = (await linkedAccounts(ownerId, clientId)).map((a) => a.customer_id);
  const lists = await userLists(ownerId, ids);
  return [...new Set(lists.filter((l) => l.status !== "CLOSED").map((l) => l.name.trim()))].filter(Boolean).slice(0, MAX_NAMES);
}

export async function audienceNames(ownerId: string, client: Pick<ClientRecord, "id" | "slug">): Promise<AudienceNames> {
  const key = `${ownerId}:${client.id}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.names;
  const [ga4, ads] = await Promise.all([ga4Names(ownerId, client.slug).catch(() => []), adsNames(ownerId, client.id).catch(() => [])]);
  const names = { ga4, ads };
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), names });
  return names;
}
