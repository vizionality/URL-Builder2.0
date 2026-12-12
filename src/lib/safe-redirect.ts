// Where to send someone after signing in: a path on this app, never another
// site. Pure and unit-tested.
//
// A plain "starts with / but not //" check isn't enough, because browsers
// read "/\evil.example" and "/<tab>/evil.example" as "//evil.example", and
// "/.//evil" tidies up to "//evil". So the URL parser reads the value the way
// a browser would, and anything that leaves the app, or would once used as a
// link, falls back.
const BASE = "https://app.invalid";

export function safeNextPath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value || !value.startsWith("/")) return fallback;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return fallback;
  }
  const path = `${url.pathname}${url.search}${url.hash}`;
  return url.origin === BASE && !path.startsWith("//") ? path : fallback;
}
