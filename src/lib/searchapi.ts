// SearchApi (searchapi.io): reads the public Meta Ad Library and Google Ads
// Transparency Center for Competitor Ads. Server-only; the key comes from
// SEARCHAPI_API_KEY and goes in the Authorization header, never the address.
// Only competitors' public page and advertiser names, ids and domains are sent.

const ENDPOINT = "https://www.searchapi.io/api/v1/search";
const TIMEOUT_MS = 25_000;

export class SearchApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "SearchApiError";
  }
}

export const searchApiConfigured = () => Boolean(process.env.SEARCHAPI_API_KEY);

// Plain words for what went wrong (never the provider's raw text).
export function searchApiMessage(status: number): string {
  if (status === 401 || status === 403) return "SearchApi didn't accept the key. Check SEARCHAPI_API_KEY in Vercel.";
  if (status === 429) return "SearchApi's limit or the plan's searches for the month are used up. Try again later or check the plan.";
  if (status === 400 || status === 404) return "The ad library couldn't find that page or advertiser.";
  return "The ad library didn't answer. Try again shortly.";
}

// One request; POST with JSON so long page tokens fit (SearchApi's advice).
export async function searchApi(params: Record<string, string>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const key = process.env.SEARCHAPI_API_KEY;
  if (!key) throw new SearchApiError("Competitor Ads needs SEARCHAPI_API_KEY in Vercel.", 501);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  const stop = () => ac.abort();
  signal?.addEventListener("abort", stop);
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: ac.signal,
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !body) throw new SearchApiError(searchApiMessage(res.status), res.status);
    // SearchApi answers 200 with an error field when nothing matched.
    if (typeof body.error === "string") {
      if (/no results|hasn't returned any results/i.test(body.error)) return {};
      throw new SearchApiError(searchApiMessage(400), 400);
    }
    return body;
  } catch (e) {
    if (e instanceof SearchApiError) throw e;
    throw new SearchApiError(searchApiMessage(503), 503);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
