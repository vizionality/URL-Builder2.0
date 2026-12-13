// Changes to the app come only from the app's own pages: a page on another
// site can't make a signed-in browser save, delete or send anything here
// (cross-site request forgery). Browsers say where a request comes from in
// Sec-Fetch-Site; a request without it isn't from a browser page, so it
// carries nobody's sign-in by accident. Pure and unit-tested.

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Called from other sites on purpose, and neither takes a sign-in: the
// tracking snippet's collector, and the daily email's one-click unsubscribe
// (mail apps post to it; its token is the only thing it acts on).
const OPEN_TO_OTHER_SITES = ["/api/collect", "/api/notifications/unsubscribe"];

export function isCrossSiteWrite(method: string, pathname: string, secFetchSite: string | null): boolean {
  if (!WRITE_METHODS.has(method.toUpperCase())) return false;
  if (!pathname.startsWith("/api/")) return false;
  if (OPEN_TO_OTHER_SITES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  // "same-site" too: another subdomain of the app's domain is still another app.
  return secFetchSite === "cross-site" || secFetchSite === "same-site";
}

// Client portal links read data with ?share=<token> instead of a sign-in. Only
// reads qualify; every route that takes a token is read-only, and anything
// else still needs a sign-in.
export function isPortalRead(method: string, pathname: string, hasShareToken: boolean): boolean {
  const m = method.toUpperCase();
  return hasShareToken && pathname.startsWith("/api/") && (m === "GET" || m === "HEAD");
}

// The app's own pages send their changes as JSON. A form or plain request from
// another site can't send that type without the browser asking first, which no
// route allows, so the routes that change Google Ads accounts, stored images or
// Content take JSON only (and answer 415 to anything else).
export function isJsonRequest(req: Pick<Request, "headers">): boolean {
  return /^application\/json\b/i.test(req.headers.get("content-type") ?? "");
}
