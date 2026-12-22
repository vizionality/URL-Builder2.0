// Plans, their limits and their prices. Pure and browser-safe; the account's plan is read on the server (getPlanInfo
// in lib/google-accounts.ts). What each plan opens is in lib/tiers.ts.
//
// - trial: 30 days of Pro, minus the paid searches (lib/trial.ts). After it nothing is free: the account locks until it
//   has a plan.
// - essentials ($50 a month): the nonprofit core. One client.
// - pro ($150 a month): everything. Three clients and a team.
// - managed (custom, set by hand after a demo): everything, unlimited, run with the agency's strategists.
// - business and agency: the plans from before the tiers, set by hand. Both keep everything they had (business: one
//   client and no team; agency: unlimited).

export type Plan = "trial" | "essentials" | "pro" | "managed" | "business" | "agency";

// The plans a customer can pay for in Stripe (managed is invoiced).
export type PaidPlan = "essentials" | "pro";
export type Interval = "month" | "year";

export const PLAN_LIMITS: Record<Plan, { clients: number; googleAccounts: number }> = {
  trial: { clients: 1, googleAccounts: 1 },
  essentials: { clients: 1, googleAccounts: 1 },
  pro: { clients: 3, googleAccounts: 3 },
  managed: { clients: Infinity, googleAccounts: Infinity },
  business: { clients: 1, googleAccounts: 1 },
  agency: { clients: Infinity, googleAccounts: Infinity },
};

const PLANS: Plan[] = ["trial", "essentials", "pro", "managed", "business", "agency"];

// An unknown value is business, as it always was here: the plan before plans had names.
export function parsePlan(v: unknown): Plan {
  return PLANS.includes(v as Plan) ? (v as Plan) : "business";
}

export function parsePaidPlan(v: unknown): PaidPlan | null {
  return v === "essentials" || v === "pro" ? v : null;
}

export function parseInterval(v: unknown): Interval {
  return v === "year" ? "year" : "month";
}

export function canAddClient(plan: Plan, clientCount: number): boolean {
  return clientCount < PLAN_LIMITS[plan].clients;
}

// A Google login already connected (same email) never counts against the limit.
export function canAddGoogleAccount(plan: Plan, emails: string[], email: string | null): boolean {
  if (email && emails.includes(email)) return true;
  return emails.length < PLAN_LIMITS[plan].googleAccounts;
}

// Whether the account may invite a team (the Team page).
export function canHaveTeam(plan: Plan): boolean {
  return plan === "pro" || plan === "managed" || plan === "agency";
}

// The plan's name as customers see it.
export function planName(plan: Plan): string {
  switch (plan) {
    case "trial":
      return "Free trial";
    case "essentials":
      return "Essentials";
    case "pro":
      return "Pro";
    case "managed":
      return "Managed";
    case "business":
      return "Business";
    case "agency":
      return "Agency";
  }
}

// Prices in US dollars, as shown in the app. Stripe charges its own prices (STRIPE_PRICE_*), which must match. A year
// is ten months: two months free.
export const PLAN_PRICES: Record<PaidPlan, Record<Interval, number>> = {
  essentials: { month: 50, year: 500 },
  pro: { month: 150, year: 1500 },
};

export function priceLabel(plan: PaidPlan, interval: Interval): string {
  return interval === "year" ? `$${PLAN_PRICES[plan].year.toLocaleString("en-US")} a year` : `$${PLAN_PRICES[plan].month} a month`;
}

export type TierCard = { id: PaidPlan | "managed"; name: string; blurb: string; features: string[] };

// What each tier offers, for the plan cards (the locked page and Billing). Nothing here names a nonprofit tool:
// tiersFor adds those for an account that has a nonprofit.
export const TIERS: TierCard[] = [
  {
    id: "essentials",
    name: "Essentials",
    blurb: "The core reports and tools, for one organization.",
    features: [
      "Google Analytics dashboard and Google Ads tab",
      "Search Terms",
      "Campaign Plans",
      "Monthly reports and the daily email",
      "UTM Builder and Ask VizionIQ",
      "1 client",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    blurb: "Everything in VizionIQ, for a small team.",
    features: [
      "Everything in Essentials",
      "Audiences, Signals and Screener",
      "Campaign Audit and Meta Ads",
      "Content, Media Library and Impact Test",
      "Competitor Ads and SEO checks",
      "Attribution, and your team",
      "Up to 3 clients",
    ],
  },
  {
    id: "managed",
    name: "Managed",
    blurb: "Everything, run with you by our team.",
    features: [
      "Everything in Pro, unlimited clients",
      "A senior strategist on your account",
      "Our team runs your ads, reporting and plans",
    ],
  },
];

// The cards for an account: one with a nonprofit client also sees the nonprofit tools Essentials opens, which the
// sidebar shows for nonprofits only (lib/nav.ts, onlyFor).
export function tiersFor(nonprofit: boolean): TierCard[] {
  if (!nonprofit) return TIERS;
  return TIERS.map((t) =>
    t.id !== "essentials"
      ? t
      : {
          ...t,
          blurb: "The nonprofit core, for one organization.",
          features: t.features.flatMap((f) =>
            f === "Search Terms" ? ["Ad Grants Health and Search Terms"] : f === "Campaign Plans" ? [f, "Donations and form submissions"] : [f]
          ),
        }
  );
}
