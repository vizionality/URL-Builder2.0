// The free trial: what a trial account can open, and when the trial ends. Pure and browser-safe (the sidebar,
// the dashboard's tabs and the proxy all read it); unit-tested in test/trial.test.ts.
//
// A trial is one calendar month from sign-up. While it runs, the Google Analytics dashboard (with what it needs:
// Integrations' Google sign-in, Ask AI on its cards, the bot filter) and the UTM Builder are open. Once it ends,
// the UTM Builder stays open: it's free. Everything else shows greyed out and leads to /locked, which offers a demo.
// The proxy (lib/supabase/middleware.ts) enforces the same lists on pages and API routes, so the grey is never the
// only thing in the way.

// Accounts made on or after this day with no row in user_plans are trials; older ones keep the business plan.
export const TRIAL_START = "2026-12-17T00:00:00Z";

// Where "Book a demo" goes: the request form on the agency site (there is no calendar to open).
export const DEMO_URL = "https://vizionality.com/book-a-call";

// `daysLeft` is worked out when the state is read (on the server), so pages show it without reading the clock.
export type TrialState = { endsAt: string; expired: boolean; daysLeft: number };

// One calendar month after `createdAt`, clamped to the month's last day (Jan 31 ends Feb 28 or 29).
export function trialEndFrom(createdAt: string): string {
  const d = new Date(createdAt);
  if (!Number.isFinite(d.getTime())) return new Date(0).toISOString();
  const day = d.getUTCDate();
  const end = new Date(d);
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, last));
  return end.toISOString();
}

// Whether an account with no plan row was made after trials began.
export function startsAsTrial(createdAt: string | null | undefined): boolean {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(t) && t >= Date.parse(TRIAL_START);
}

export function trialState(endsAt: string, now: number): TrialState {
  const t = Date.parse(endsAt);
  return { endsAt, expired: !Number.isFinite(t) || now >= t, daysLeft: trialDaysLeft(endsAt, now) };
}

// Whole days left, rounded up, never below 0.
export function trialDaysLeft(endsAt: string, now: number): number {
  const t = Date.parse(endsAt);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.ceil((t - now) / (24 * 60 * 60 * 1000)));
}

// --- What's open ----------------------------------------------------------------------------------------------

// App pages, client-relative (a /c/<slug> prefix is taken off first). Each entry opens the page and those below it.
const UTM_PAGES = ["/app", "/bulk", "/campaigns", "/options"];
const GA4_PAGES = ["/dashboard/p", "/integrations/google-analytics"];
// Open only as themselves, not the pages below them (the dashboard's other tabs, Integrations' other tiles).
const GA4_EXACT_PAGES = ["/dashboard", "/integrations"];
// Always open: the account's own pages, the trial's own page, shared Bulk Builder projects, signing out and
// accepting an invite to someone else's team.
const ACCOUNT_PAGES = ["/clients", "/account", "/locked", "/welcome", "/shared", "/sign-out", "/invite"];

// API routes. The ones every page needs, the UTM Builder's, and the Google Analytics dashboard's.
const ACCOUNT_API = ["/api/me", "/api/clients", "/api/team/accept"];
const UTM_API = ["/api/client-data", "/api/projects", "/api/suggest-initiatives"];
const GA4_API = [
  "/api/ga4/overview",
  "/api/ga4/widgets",
  "/api/ga4/breakdowns",
  "/api/ga4/cities",
  "/api/ga4/key-events",
  "/api/ga4/bots",
  "/api/ga4/report",
  "/api/ga4/explain",
  "/api/ga4/connection",
  "/api/ga4/disconnect",
  "/api/ga4/oauth",
  "/api/ga4/properties",
  "/api/ga4/property",
  "/api/google-accounts",
  "/api/dashboard/layout",
  "/api/bot-filter",
  "/api/ai/explain",
  "/api/ai/chart",
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

// The client-relative part of an app path: "/c/acme/dashboard" is "/dashboard"; other paths stay as they are.
export function relativePath(pathname: string): string {
  const m = pathname.match(/^\/c\/[^/]+(\/.*)?$/);
  return m ? (m[1] ?? "/") : pathname;
}

// Whether a trial account may open `pathname` (a page or an API route). `expired`: the month is over.
export function trialAllows(pathname: string, expired: boolean): boolean {
  if (pathname.startsWith("/api/")) {
    if (ACCOUNT_API.some((p) => under(pathname, p)) || UTM_API.some((p) => under(pathname, p))) return true;
    return !expired && GA4_API.some((p) => under(pathname, p));
  }
  const rel = relativePath(pathname);
  if (rel === "/" || ACCOUNT_PAGES.some((p) => under(rel, p)) || UTM_PAGES.some((p) => under(rel, p))) return true;
  if (expired) return false;
  return GA4_EXACT_PAGES.includes(rel) || GA4_PAGES.some((p) => under(rel, p));
}

// Whether a sidebar item (its client-relative href) is open in a trial.
export function trialNavOpen(href: string, expired: boolean): boolean {
  if (href === "/clients") return true;
  if (UTM_PAGES.includes(href)) return true;
  return !expired && (href === "/dashboard" || href === "/integrations");
}

// Whether one of the dashboard's built-in tabs is open in a trial: only Google Analytics.
export function trialTabOpen(href: string, expired: boolean): boolean {
  return !expired && href === "/dashboard";
}

// The page a locked item leads to, saying which feature it was.
export function lockedHref(label: string): string {
  return `/locked?f=${encodeURIComponent(label)}`;
}
