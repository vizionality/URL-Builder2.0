// Donorbox's API, read-only: a client's donations with the organization's
// Donorbox login email and API key (HTTP Basic, as Donorbox's API docs say).
// Every call is a GET from the server. API access is a paid Donorbox add-on.
import { parseDonorbox } from "@/lib/donations-server";
import { addDonation, emptyRead, getJson, type PlatformRead } from "@/lib/donation-api";
import type { Credentials } from "@/lib/donations";

const BASE = "https://donorbox.org/api/v1";
const PER_PAGE = 100;
// Up to 5,000 donations a read.
const MAX_PAGES = 50;

export async function readDonorbox(c: Credentials, since: string, donorSecret: Buffer | null, maxPages = MAX_PAGES): Promise<PlatformRead> {
  const out = emptyRead();
  const auth = `Basic ${Buffer.from(`${c.login ?? ""}:${c.apiKey}`).toString("base64")}`;
  for (let page = 1; page <= maxPages; page++) {
    const u = new URL(`${BASE}/donations`);
    u.searchParams.set("date_from", since);
    u.searchParams.set("order", "desc");
    u.searchParams.set("page", String(page));
    u.searchParams.set("per_page", String(PER_PAGE));
    const body = await getJson(u, { Authorization: auth });
    const list = Array.isArray(body) ? body : [];
    let older = 0;
    for (const raw of list) {
      out.seen++;
      const { donation, refunded } = parseDonorbox(raw, donorSecret);
      if (refunded) out.refunded.push(refunded);
      if (!donation) continue;
      if (donation.donatedAt.slice(0, 10) < since) {
        older++;
        continue;
      }
      addDonation(out, donation);
    }
    // Newest first: a short page, or one all before `since`, is the end.
    if (list.length < PER_PAGE || older === list.length) return out;
  }
  out.truncated = true;
  return out;
}
