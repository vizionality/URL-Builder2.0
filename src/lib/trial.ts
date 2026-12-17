// The free trial: what a trial account can open, and when the trial ends. Pure and browser-safe (the sidebar,
// the dashboard's tabs and the proxy all read it); unit-tested in test/trial.test.ts.
//
// A trial is 30 days from sign-up, with everything open (within the plan's limits: one client, one Google login,
// and a smaller AI budget, lib/ai-budget.ts) apart from what spends the agency's shared SearchApi searches:
// Competitor Ads, the SEO tab's competitor and Google Maps checks, and the customer questions lookup (TRIAL_EXCLUDED). Once it ends, the account keeps two things free: the Google Analytics
// dashboard (with what it needs: Integrations' Google sign-in, Ask AI on its cards, the bot filter) and the UTM
// Builder. Everything else shows greyed out and leads to /locked, which offers a demo. The proxy
// (lib/supabase/middleware.ts) enforces the same lists on pages and API routes, so the grey is never the only thing
// in the way.

// Accounts made on or after this day with no row in user_plans are trials; older ones keep the business plan.
export const TRIAL_START = "2026-12-17T00:00:00Z";

// Where "Book a demo" goes: the request form on the agency site (there is no calendar to open).
export const DEMO_URL = "https://vizionality.com/book-a-call";

// `daysLeft` is worked out when the state is read (on the server), so pages show it without reading the clock.
export type TrialState = { endsAt: string; expired: boolean; daysLeft: number };

export const TRIAL_DAYS = 30;

// TRIAL_DAYS after `createdAt`, to the minute.
export function trialEndFrom(createdAt: string): string {
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return new Date(0).toISOString();
  return new Date(t + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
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

// Never open in a trial, during it or after: these spend SearchApi searches, which every account shares, so a wave
// of trials could use up what paying clients rely on. The page's name is for the locked page's heading.
const TRIAL_EXCLUDED_PAGES = [{ path: "/competitor-ads", label: "Competitor Ads" }];
const TRIAL_EXCLUDED_API = ["/api/competitors", "/api/seo/competitors", "/api/seo/local", "/api/questions"];

// What stays open after the trial. API routes: the ones every page needs, the UTM Builder's, and the Google Analytics
// dashboard's.
const ACCOUNT_API = ["/api/me", "/api/clients", "/api/team/accept", "/api/billing"];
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

// Whether a trial account may open `pathname` (a page or an API route). `expired`: the 30 days are over. During
// the trial everything is open; after it, the account's own pages, the UTM Builder and the GA4 dashboard.
export function trialAllows(pathname: string, expired: boolean): boolean {
  if (!expired) {
    if (pathname.startsWith("/api/")) return !TRIAL_EXCLUDED_API.some((p) => under(pathname, p));
    const rel = relativePath(pathname);
    return !TRIAL_EXCLUDED_PAGES.some((p) => under(rel, p.path));
  }
  if (pathname.startsWith("/api/")) {
    return [...ACCOUNT_API, ...UTM_API, ...GA4_API].some((p) => under(pathname, p));
  }
  const rel = relativePath(pathname);
  if (rel === "/" || ACCOUNT_PAGES.some((p) => under(rel, p)) || UTM_PAGES.some((p) => under(rel, p))) return true;
  return GA4_EXACT_PAGES.includes(rel) || GA4_PAGES.some((p) => under(rel, p));
}

// Whether a sidebar item (its client-relative href) is open: all of them during the trial; after it, the
// Dashboard, the UTM Builder, Clients and Integrations.
export function trialNavOpen(href: string, expired: boolean): boolean {
  if (!expired) return !TRIAL_EXCLUDED_PAGES.some((p) => p.path === href);
  return href === "/clients" || href === "/dashboard" || href === "/integrations" || UTM_PAGES.includes(href);
}

// Whether one of the dashboard's built-in tabs is open: all of them during the trial; after it, Google Analytics.
export function trialTabOpen(href: string, expired: boolean): boolean {
  return !expired || href === "/dashboard";
}

// The name of a page a trial never opens (Competitor Ads), for the locked page's heading; null for any other.
export function trialExcludedLabel(pathname: string): string | null {
  const rel = relativePath(pathname);
  return TRIAL_EXCLUDED_PAGES.find((p) => under(rel, p.path))?.label ?? null;
}

// The page a locked item leads to, saying which feature it was.
export function lockedHref(label: string): string {
  return `/locked?f=${encodeURIComponent(label)}`;
}
