// A new account sees the welcome page (/welcome) once, on its first page load in the app, and the sign-up
// conversion is sent from there: the analytics and advertising tags never load in the app (lib/tags.ts), and the
// welcome page is one of the public pages that may load them. The proxy (lib/supabase/middleware.ts) sends people
// there; /auth/continue then saves that the account has been welcomed (user_metadata.signup_tracked) and opens
// the page they were going to. Pure and unit-tested.

// Where to go after the welcome page: kept in a cookie, never in the welcome page's address, which the tags see.
export const WELCOME_NEXT_COOKIE = "welcome_next";
export const WELCOME_NEXT_SECONDS = 10 * 60;

// Set only when /auth/continue couldn't save the account's flag, so the welcome page doesn't come back in a loop.
export const WELCOME_DONE_COOKIE = "welcome_done";

// Accounts older than this without the flag were made before it existed: no conversion for them.
export const WELCOME_WINDOW_DAYS = 30;
export const WELCOME_DONE_SECONDS = WELCOME_WINDOW_DAYS * 24 * 60 * 60;

const DAY_MS = 24 * 60 * 60 * 1000;

// Never sent through the welcome page: the API, sign-in and sign-out routes, and the welcome page itself.
const NOT_PAGES = ["/api", "/auth", "/welcome", "/sign-out"];

export type WelcomeCheck = {
  method: string;
  pathname: string;
  // The proxy's public pages (no sign-in needed), which never lead to the welcome page.
  publicPath: boolean;
  // Sec-Fetch-Dest, Accept and Next's RSC header: only a page load, never a page change inside the app (whose
  // next page would open without the tags) or a data request.
  fetchDest: string | null;
  accept: string | null;
  rsc: boolean;
  signupTracked: boolean;
  createdAt: string | null | undefined;
  welcomeDone: boolean;
  now: number;
};

export function newAccount(createdAt: string | null | undefined, now: number): boolean {
  const created = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(created) && now - created <= WELCOME_WINDOW_DAYS * DAY_MS;
}

export function isPageLoad(method: string, fetchDest: string | null, accept: string | null, rsc: boolean): boolean {
  if (method.toUpperCase() !== "GET" || rsc) return false;
  if (fetchDest) return fetchDest === "document";
  // Browsers that don't send Sec-Fetch-Dest: a request for a page asks for HTML.
  return /\btext\/html\b/i.test(accept ?? "");
}

export function needsWelcome(c: WelcomeCheck): boolean {
  if (c.signupTracked || c.welcomeDone || c.publicPath) return false;
  if (NOT_PAGES.some((p) => c.pathname === p || c.pathname.startsWith(`${p}/`))) return false;
  if (!isPageLoad(c.method, c.fetchDest, c.accept, c.rsc)) return false;
  return newAccount(c.createdAt, c.now);
}
