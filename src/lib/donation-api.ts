// What the donation platforms' clients share: one GET with the client's
// credentials (from the server only; the key never reaches the browser) and
// the error kinds. The platforms' error text isn't kept.
import type { Donation } from "@/lib/donations";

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

export async function getJson(url: URL, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { Accept: "application/json", ...headers },
  });
  if (!res.ok) throw new PlatformError(res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "rate" : "other", res.status);
  return res.json().catch(() => null);
}

// One read: the donations on or after `since`, the IDs of refunded ones (to
// take them out), how many records it saw and how many carry UTMs, and
// whether it stopped at its page limit.
export type PlatformRead = { donations: Donation[]; refunded: string[]; seen: number; withUtm: number; truncated: boolean };

export const emptyRead = (): PlatformRead => ({ donations: [], refunded: [], seen: 0, withUtm: 0, truncated: false });

export function addDonation(out: PlatformRead, d: Donation): void {
  if (d.utm.campaign || d.utm.source) out.withUtm++;
  out.donations.push(d);
}
