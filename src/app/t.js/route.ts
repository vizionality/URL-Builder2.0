import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { trackerScript } from "@/lib/tracker-script";

// The tracking script behind the one-line GTM snippet:
// <script async src="https://<app>/t.js?k=KEY"></script>
const DEFAULT_EVENTS = ["generate_lead", "purchase"];

export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("k") ?? "";
  const headers = {
    "content-type": "application/javascript; charset=utf-8",
    "cache-control": "public, max-age=300",
    "access-control-allow-origin": "*",
  };
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return new Response("/* invalid tracking key */", { headers });
  // Public, and each request reads the database: capped per address. Browsers
  // keep the script 5 minutes, so real visitors stay far below this.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const limit = rateLimit(`tjs-ip:${ip}`, 300, 60_000);
  if (!limit.allowed) {
    return new Response("/* too many requests */", {
      status: 429,
      headers: { ...headers, "cache-control": "no-store", "retry-after": String(limit.retryAfterSeconds) },
    });
  }
  const { data } = await createAdminClient()
    .from("clients")
    .select("conversion_events")
    .eq("tracking_key", key)
    .maybeSingle()
    .then((r) => r, () => ({ data: null }));
  if (!data) return new Response("/* unknown tracking key */", { headers });
  const extra = ((data.conversion_events as string[] | null) ?? []).filter((e) => /^[A-Za-z0-9_]{1,40}$/.test(e));
  const body = trackerScript({ key, endpoint: `${url.origin}/api/collect`, events: [...new Set([...DEFAULT_EVENTS, ...extra])] });
  return new Response(body, { headers });
}
