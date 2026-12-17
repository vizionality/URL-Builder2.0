// Bloomerang's API (v2), read-only: a client's gifts with its private API key
// (the X-API-Key header). Every call is a GET from the server. Field names are
// from third-party clients of the API (Bloomerang's own docs weren't
// reachable when this was written): a live read is the check.
import { parseBloomerang, type BloomerangNames } from "@/lib/donations-server";
import { PlatformError, addDonation, emptyRead, getJson, type PlatformRead } from "@/lib/donation-api";

const BASE = "https://api.bloomerang.co/v2";
const TAKE = 50;
// Up to 5,000 transactions a read.
const MAX_PAGES = 100;
// Money received; not pledges or recurring schedules themselves.
const TYPES = "Donation|RecurringDonationPayment|PledgePayment";

type Paged = { Total?: unknown; TotalFiltered?: unknown; Results?: unknown };

async function page(path: string, params: Record<string, string>, apiKey: string): Promise<Paged> {
  const u = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const body = await getJson(u, { "X-API-Key": apiKey });
  return body && typeof body === "object" ? (body as Paged) : {};
}

// Id to name for campaigns, appeals or funds, when gifts name them only by ID.
// Best effort: a list Bloomerang won't give leaves names out.
async function namesOf(path: string, apiKey: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    for (let skip = 0; skip < 1000; skip += TAKE) {
      const body = await page(path, { skip: String(skip), take: String(TAKE) }, apiKey);
      const rows = Array.isArray(body.Results) ? body.Results : [];
      for (const r of rows) {
        const o = r as Record<string, unknown>;
        if (o && (typeof o.Id === "number" || typeof o.Id === "string") && typeof o.Name === "string") out.set(String(o.Id), o.Name.slice(0, 300));
      }
      if (rows.length < TAKE) break;
    }
  } catch (e) {
    if (e instanceof PlatformError && e.kind === "rate") throw e;
  }
  return out;
}

const needsLookup = (list: unknown[], idField: string, objField: string) =>
  list.some((t) =>
    (Array.isArray((t as Record<string, unknown>)?.Designations) ? ((t as Record<string, unknown>).Designations as Record<string, unknown>[]) : []).some(
      (d) => d && d[idField] != null && !(d[objField] && typeof d[objField] === "object" && (d[objField] as Record<string, unknown>).Name)
    )
  );

export async function readBloomerang(apiKey: string, since: string, donorSecret: Buffer | null, maxPages = MAX_PAGES): Promise<PlatformRead> {
  const out = emptyRead();
  const raw: unknown[] = [];
  let skip = 0;
  let done = false;
  for (let n = 0; n < maxPages && !done; n++) {
    const body = await page("transactions", { skip: String(skip), take: String(TAKE), type: TYPES, orderBy: "CreatedDate", orderDirection: "Desc" }, apiKey);
    const rows = Array.isArray(body.Results) ? body.Results : [];
    out.seen += rows.length;
    raw.push(...rows);
    skip += rows.length;
    const total = typeof body.TotalFiltered === "number" ? body.TotalFiltered : typeof body.Total === "number" ? body.Total : null;
    // Newest entered first: a page whose gifts are all before `since` is the end.
    const allOlder = rows.length > 0 && rows.every((r) => typeof (r as Record<string, unknown>)?.Date === "string" && ((r as Record<string, unknown>).Date as string).slice(0, 10) < since);
    done = rows.length < TAKE || (total !== null && skip >= total) || allOlder;
  }
  out.truncated = !done;
  const names: BloomerangNames = {
    appeals: needsLookup(raw, "AppealId", "Appeal") ? await namesOf("appeals", apiKey) : new Map(),
    campaigns: needsLookup(raw, "CampaignId", "Campaign") ? await namesOf("campaigns", apiKey) : new Map(),
    funds: needsLookup(raw, "FundId", "Fund") ? await namesOf("funds", apiKey) : new Map(),
  };
  for (const r of raw) {
    const { donation, refunded } = parseBloomerang(r, donorSecret, names);
    if (refunded) out.refunded.push(refunded);
    if (donation && donation.donatedAt.slice(0, 10) >= since) addDonation(out, donation);
  }
  return out;
}
