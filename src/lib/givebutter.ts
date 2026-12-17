// Givebutter's API, read-only: a client's transactions with its own API key
// (Authorization: Bearer). Every call is a GET from the server; the key never
// reaches the browser. Givebutter's error text isn't kept.
import { parseGivebutter } from "@/lib/donations-server";
import type { Donation } from "@/lib/donations";

const BASE = "https://api.givebutter.com/v1";
// Up to 5,000 transactions a read (50 pages of 100).
const MAX_PAGES = 50;

export type PlatformErrorKind = "auth" | "rate" | "other";

export class PlatformError extends Error {
  constructor(
    readonly kind: PlatformErrorKind,
    readonly status: number
  ) {
    super(`The donation platform returned an error (${status}).`);
    this.name = "PlatformError";
  }
}

async function get(path: string, params: Record<string, string>, apiKey: string): Promise<Record<string, unknown>> {
  const u = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = await fetch(u, {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  if (!res.ok) throw new PlatformError(res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "rate" : "other", res.status);
  return ((await res.json().catch(() => ({}))) as Record<string, unknown>) ?? {};
}

// The next page, from the response's own paging (Laravel-style meta or links).
export function hasNextPage(body: Record<string, unknown>, page: number): boolean {
  const meta = body.meta as { current_page?: unknown; last_page?: unknown } | undefined;
  if (typeof meta?.last_page === "number") return page < meta.last_page;
  const links = body.links as { next?: unknown } | undefined;
  return typeof links?.next === "string" && links.next.length > 0;
}

export type GivebutterRead = { donations: Donation[]; refunded: string[]; seen: number; withUtm: number; truncated: boolean };

// The client's donations on or after `since` (YYYY-MM-DD), and the IDs of
// refunded ones (to take them out).
export async function readGivebutter(apiKey: string, since: string, donorSecret: Buffer | null, maxPages = MAX_PAGES): Promise<GivebutterRead> {
  const out: GivebutterRead = { donations: [], refunded: [], seen: 0, withUtm: 0, truncated: false };
  for (let page = 1; page <= maxPages; page++) {
    const body = await get("transactions", { page: String(page), per_page: "100" }, apiKey);
    const data = Array.isArray(body.data) ? body.data : [];
    for (const raw of data) {
      out.seen++;
      const r = raw as Record<string, unknown>;
      if (r?.refunded_at && typeof r.id !== "undefined") out.refunded.push(String(r.id).slice(0, 200));
      const d = parseGivebutter(raw, donorSecret);
      if (!d || d.donatedAt.slice(0, 10) < since) continue;
      if (d.utm.campaign || d.utm.source) out.withUtm++;
      out.donations.push(d);
    }
    if (!data.length || !hasNextPage(body, page)) return out;
  }
  out.truncated = true;
  return out;
}
