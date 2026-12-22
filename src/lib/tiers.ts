// What each plan opens: pages, API routes, sidebar items and dashboard tabs. Pure and browser-safe (the sidebar, the
// tabs, the locked page and the proxy all read it); unit-tested in test/tiers.test.ts.
//
// - trial: everything apart from what spends the agency's shared SearchApi searches (TRIAL_EXCLUDED), for 30 days.
// - ended: the trial is over and nothing is free. Only the account's own pages (Account, Billing, the locked page)
//   stay open, so the owner can pick a plan; the data waits.
// - essentials: the core reports and tools, with the nonprofit ones for a nonprofit. Pro's features (PRO_ONLY) show greyed out and lead to the locked page.
// - full: Pro, Managed, and the plans from before the tiers (business, agency).
import type { Plan } from "@/lib/plans";
import type { TrialState } from "@/lib/trial";

export type Tier = "trial" | "ended" | "essentials" | "full";

export function tierOf(plan: Plan, trial: TrialState | null): Tier {
  if (plan === "trial") return trial?.expired ? "ended" : "trial";
  if (plan === "essentials") return "essentials";
  return "full";
}

// Why something is locked, for the locked page: the trial ended, the trial never opens it, or it's part of Pro.
export type LockReason = "ended" | "trial_excluded" | "pro";

type Feature = { label: string; pages: string[]; api: string[] };

// Never open in a trial: these spend SearchApi searches, which every account shares, so a wave of trials could use up
// what paying clients rely on.
const TRIAL_EXCLUDED: Feature[] = [
  { label: "Competitor Ads", pages: ["/competitor-ads"], api: ["/api/competitors"] },
  { label: "SEO checks", pages: [], api: ["/api/seo/competitors", "/api/seo/local", "/api/questions"] },
];

// Pro's features, which Essentials doesn't open. Page paths are client-relative (a /c/<slug> prefix is taken off
// first); each opens the pages below it.
const PRO_ONLY: Feature[] = [
  { label: "Audiences", pages: ["/audiences"], api: ["/api/audiences"] },
  { label: "Signals", pages: ["/measurement"], api: ["/api/anomalies"] },
  // Parked: its page opens the Dashboard, so only its saved scans are locked.
  { label: "Screener", pages: [], api: ["/api/screener"] },
  { label: "Campaign Audit", pages: ["/campaign-audit"], api: ["/api/google-ads/audit"] },
  { label: "Content", pages: ["/content"], api: ["/api/content"] },
  { label: "Media Library", pages: ["/media"], api: ["/api/media"] },
  { label: "Impact Test", pages: ["/impact-test"], api: [] },
  { label: "Competitor Ads", pages: ["/competitor-ads"], api: ["/api/competitors"] },
  { label: "SEO Dashboard", pages: ["/dashboard/seo"], api: ["/api/seo", "/api/questions"] },
  { label: "Social Media", pages: ["/dashboard/social"], api: ["/api/social"] },
  { label: "Meta Ads", pages: ["/dashboard/meta", "/integrations/meta-ads"], api: ["/api/meta/oauth", "/api/meta/accounts", "/api/ai/meta"] },
  { label: "Attribution", pages: ["/dashboard/attribution", "/integrations/attribution"], api: ["/api/attribution"] },
  { label: "Team", pages: ["/team"], api: ["/api/team"] },
  { label: "Campaign Performance", pages: ["/campaign-performance", "/campaign-sessions"], api: [] },
];

// Open on Essentials although they sit under a Pro route: Campaign Plans' brand voice, the posted links the monthly
// report and the UTM Builder read, and accepting an invite to another account's team.
const ESSENTIALS_API_OPEN = ["/api/content/voice", "/api/content/links", "/api/team/accept"];

// Open after a trial ends: the account's own pages and what they need, so the owner can see their plan and pay.
const ENDED_PAGES = ["/account", "/locked", "/welcome", "/sign-out", "/invite"];
const ENDED_API = ["/api/me", "/api/clients", "/api/team/accept", "/api/billing", "/api/notifications"];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

// The client-relative part of an app path: "/c/acme/dashboard" is "/dashboard"; other paths stay as they are.
export function relativePath(pathname: string): string {
  const m = pathname.match(/^\/c\/[^/]+(\/.*)?$/);
  return m ? (m[1] ?? "/") : pathname;
}

function matches(features: Feature[], pathname: string): Feature | null {
  if (pathname.startsWith("/api/")) return features.find((f) => f.api.some((p) => under(pathname, p))) ?? null;
  const rel = relativePath(pathname);
  return features.find((f) => f.pages.some((p) => under(rel, p))) ?? null;
}

// Why `pathname` (a page or an API route) is locked for this tier, or null when it's open.
export function lockReason(pathname: string, tier: Tier): LockReason | null {
  switch (tier) {
    case "full":
      return null;
    case "trial":
      return matches(TRIAL_EXCLUDED, pathname) ? "trial_excluded" : null;
    case "essentials":
      if (pathname.startsWith("/api/") && ESSENTIALS_API_OPEN.some((p) => under(pathname, p))) return null;
      return matches(PRO_ONLY, pathname) ? "pro" : null;
    case "ended":
      if (pathname.startsWith("/api/")) return ENDED_API.some((p) => under(pathname, p)) ? null : "ended";
      return ENDED_PAGES.some((p) => under(relativePath(pathname), p)) ? null : "ended";
  }
}

export function tierAllows(pathname: string, tier: Tier): boolean {
  return lockReason(pathname, tier) === null;
}

// Whether a sidebar item or dashboard tab (its client-relative href) is open.
export function navOpen(href: string, tier: Tier): boolean {
  return tierAllows(href, tier);
}

// The feature's name, for the locked page's heading, or null when no feature is locked there.
export function lockedLabel(pathname: string, tier: Tier): string | null {
  const reason = lockReason(pathname, tier);
  if (reason === "trial_excluded") return matches(TRIAL_EXCLUDED, pathname)?.label ?? null;
  if (reason === "pro") return matches(PRO_ONLY, pathname)?.label ?? null;
  return null;
}

// The page a locked item leads to, saying which feature it was.
export function lockedHref(label: string): string {
  return `/locked?f=${encodeURIComponent(label)}`;
}

// Whether the proxy has to read the account's plan for this path: only paths some tier locks. Everything else is let
// through without a database read.
export function mayBeLocked(pathname: string): boolean {
  return !tierAllows(pathname, "ended");
}
