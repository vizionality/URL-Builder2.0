// Where the analytics and advertising tags (Google Tag Manager and the Meta Pixel) may run: the public site
// only. Never in the app, client portal links, team invites, shared projects or the unsubscribe page, whose
// pages and addresses can carry clients' data, Google data or secret links, and never on the sign-up and
// sign-in pages, where people type a password. The privacy policy says which pages these are
// (app/privacy/page.tsx), so change both together. Pure and unit-tested.

// The public pages, each with the pages under it ("/" only itself). /welcome is the page a new account sees
// once after signing up, which sends the sign-up conversion (lib/welcome.ts).
export const TAGGED_PAGES = ["/", "/blog", "/lp", "/privacy", "/terms", "/welcome"] as const;

export function tagsAllowed(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return TAGGED_PAGES.some((page) =>
    page === "/" ? pathname === "/" : pathname === page || pathname.startsWith(`${page}/`)
  );
}

// Once loaded, the tags can't be unloaded, and they report page changes made without a page load (GA4's history
// events, the Pixel's pushState hook). So on a page with the tags, a click on a link to another page of this site
// becomes a full page load, and the next page starts without them unless it loads them itself. Returns the
// address to load, or null to leave the click to the browser: another site or scheme (mailto:, javascript:), or
// the same page (a #section, or the page itself).
export function fullLoadTarget(href: string | null | undefined, current: string): string | null {
  if (!href) return null;
  let here: URL;
  let url: URL;
  try {
    here = new URL(current);
    url = new URL(href, here);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  if (url.pathname === here.pathname && url.search === here.search) return null;
  return url.href;
}
