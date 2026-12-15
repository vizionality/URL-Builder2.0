// Onboarding: what kind of organization a client is (saved per client, so an
// agency's clients can differ) and the setup checklist the Onboarding page
// walks through. Pure, unit-tested (test/onboarding.test.ts).

export const ORG_TYPES = [
  { id: "nonprofit", label: "Nonprofit", text: "Donations, volunteers, sign-ups. Often a Google Ad Grants account beside paid ones." },
  { id: "ecommerce", label: "E-commerce", text: "Sells online: purchases and revenue." },
  { id: "b2c", label: "B2C", text: "Serves consumers: leads, bookings, calls." },
  { id: "b2b", label: "B2B", text: "Sells to businesses online: leads and sign-ups." },
  { id: "b2b_sales", label: "B2B with a sales team", text: "Leads that a sales team follows up." },
] as const;
export type OrgType = (typeof ORG_TYPES)[number]["id"];

export const SECTORS = [
  { id: "health", label: "Health" },
  { id: "finance", label: "Finance" },
  { id: "education", label: "Education" },
  { id: "environment", label: "Environment and conservation" },
  { id: "social_services", label: "Social services" },
  { id: "arts", label: "Arts and culture" },
  { id: "faith", label: "Faith" },
  { id: "travel", label: "Travel" },
  { id: "beauty", label: "Beauty" },
  { id: "retail", label: "Retail" },
  { id: "home_services", label: "Home services" },
  { id: "real_estate", label: "Real estate" },
  { id: "technology", label: "Technology" },
  { id: "other", label: "Other" },
] as const;
export type Sector = (typeof SECTORS)[number]["id"];

const isOrgType = (v: unknown): v is OrgType => ORG_TYPES.some((t) => t.id === v);
const isSector = (v: unknown): v is Sector => SECTORS.some((s) => s.id === v);

// A client's profile: the types that fit (one or more), the main one (which
// sets the main result) and the sector. Empty until someone answers.
export type OrgProfile = { types: OrgType[]; main: OrgType | null; sector: Sector | null };

export const PROFILE_MIGRATION = "20261219_client_profile.sql";

export const EMPTY_PROFILE: OrgProfile = { types: [], main: null, sector: null };

// What the browser sent, cleaned: known values only, the main one among the
// types (the first when it isn't), each type once in the list's order.
export function cleanProfile(v: unknown): OrgProfile | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.types)) return null;
  const types = ORG_TYPES.map((t) => t.id).filter((id) => (o.types as unknown[]).includes(id));
  const main = isOrgType(o.main) && types.includes(o.main) ? o.main : (types[0] ?? null);
  return { types, main, sector: isSector(o.sector) ? o.sector : null };
}

// The profile as the clients row keeps it (migration 20261219_client_profile.sql).
export function profileOf(row: { org_types?: unknown; main_org_type?: unknown; sector?: unknown }): OrgProfile {
  return cleanProfile({ types: Array.isArray(row.org_types) ? row.org_types : [], main: row.main_org_type, sector: row.sector }) ?? EMPTY_PROFILE;
}

export const isNonprofit = (p: OrgProfile) => p.types.includes("nonprofit");

export function orgLabel(id: OrgType): string {
  return ORG_TYPES.find((t) => t.id === id)!.label;
}

export function sectorLabel(id: Sector): string {
  return SECTORS.find((s) => s.id === id)!.label;
}

// One line about the organization for Claude (Campaign Plans), or null when
// nobody answered yet.
export function profileText(p: OrgProfile): string | null {
  if (!p.types.length) return null;
  const types = p.types.map((t) => (t === p.main && p.types.length > 1 ? `${orgLabel(t)} (main)` : orgLabel(t))).join(", ");
  const lines = [`Organization type: ${types}${p.sector ? `; sector: ${sectorLabel(p.sector)}` : ""}.`];
  if (isNonprofit(p)) {
    lines.push(
      "As a nonprofit it may have a Google Ad Grants account (Search only, up to $329 a day, a 5% account click-through rate, " +
        "no single-word keywords, at least 2 ad groups a campaign and 2 sitelinks): suggest Ad Grants Search campaigns where they fit, " +
        "and mission-focused, non-commercial wording."
    );
  }
  if (p.types.includes("ecommerce")) lines.push("It sells online: Shopping and Performance Max campaigns fit.");
  if (p.types.includes("b2b") || p.types.includes("b2b_sales")) lines.push("It sells to businesses: LinkedIn fits.");
  return lines.join("\n");
}

// What the setup checklist reads about a client.
export type SetupState = {
  profile: OrgProfile;
  ga4: boolean;
  searchConsole: boolean;
  adsLinked: number;
  adGrantsMarked: number;
  // Null when the attribution columns are missing.
  trackingKey: boolean | null;
  teamMembers: number;
  goals: boolean;
};

export type SetupStep = {
  id: "profile" | "ga4" | "gsc" | "ads" | "grants" | "attribution" | "team" | "goals";
  title: string;
  text: string;
  done: boolean;
  optional: boolean;
  // Where to do it: client-relative, or the account's own page for "/team".
  href: string;
  scoped: boolean;
  action: string;
};

// The steps in order. A nonprofit gets the Ad Grants step right after Google Ads.
export function setupSteps(s: SetupState): SetupStep[] {
  const nonprofit = isNonprofit(s.profile);
  const steps: SetupStep[] = [
    {
      id: "profile",
      title: "Tell us about the organization",
      text: "Its type and sector. They shape the setup steps and what Claude suggests in Campaign Plans.",
      done: s.profile.types.length > 0,
      optional: false,
      href: "#profile",
      scoped: true,
      action: "Answer below",
    },
    {
      id: "ga4",
      title: "Connect Google Analytics",
      text: "The GA4 property the dashboards, reports and goals read.",
      done: s.ga4,
      optional: false,
      href: "/integrations/google-analytics",
      scoped: true,
      action: "Open GA4 setup",
    },
    {
      id: "gsc",
      title: "Connect Search Console",
      text: "Searches and pages for the SEO dashboard and the monthly report.",
      done: s.searchConsole,
      optional: false,
      href: "/integrations/search-console",
      scoped: true,
      action: "Open Search Console setup",
    },
    {
      id: "ads",
      title: "Link Google Ads accounts",
      text: nonprofit
        ? "Link the Ad Grants account and any paid accounts. Read-only: nothing changes in them."
        : "Spend, campaigns and search terms, read-only: nothing changes in the accounts.",
      done: s.adsLinked > 0,
      optional: !nonprofit,
      href: "/integrations/google-ads",
      scoped: true,
      action: "Open Google Ads setup",
    },
  ];
  if (nonprofit) {
    steps.push({
      id: "grants",
      title: "Mark the Google Ad Grants account",
      text: s.adsLinked
        ? "On the Google Ads setup page, switch on Ad Grants for the grant account (not the paid ones). Ad Grants Health then checks it against the program's rules."
        : "Link the Google Ads accounts first, then mark which one is the Ad Grants account.",
      done: s.adGrantsMarked > 0,
      optional: false,
      href: "/integrations/google-ads",
      scoped: true,
      action: "Mark it",
    });
  }
  steps.push(
    {
      id: "attribution",
      title: "Add the attribution snippet",
      text: "One Google Tag Manager tag for first-party attribution of conversions.",
      done: s.trackingKey === true,
      optional: true,
      href: "/integrations/attribution",
      scoped: true,
      action: "Open attribution setup",
    },
    {
      id: "team",
      title: "Invite the team",
      text: "Give colleagues access with the right role, for all clients or chosen ones.",
      done: s.teamMembers > 0,
      optional: true,
      href: "/team",
      scoped: false,
      action: "Open Team",
    },
    {
      id: "goals",
      title: "Set monthly goals",
      text: nonprofit ? "Leads (donations, sign-ups), sessions and Google Ads spend to pace each month." : "Leads, sessions and Google Ads spend to pace each month.",
      done: s.goals,
      optional: true,
      href: "/clients",
      scoped: false,
      action: "Open Clients",
    }
  );
  return steps;
}

// "N of M done", counting the steps that aren't optional.
export function setupProgress(steps: SetupStep[]): { done: number; total: number } {
  const needed = steps.filter((s) => !s.optional);
  return { done: needed.filter((s) => s.done).length, total: needed.length };
}

// UTM Options' starting values for the client's main type (Reset to Defaults
// and the "Use the starting values" button); null: the general defaults.
export const UTM_STARTING_VALUES: Record<OrgType, { sources: string[]; mediums: string[]; campaigns: string[] }> = {
  nonprofit: {
    sources: ["google", "facebook", "instagram", "newsletter", "linkedin"],
    mediums: ["cpc", "email", "social", "paid_social", "referral"],
    campaigns: ["year_end_appeal", "giving_tuesday", "monthly_giving"],
  },
  ecommerce: {
    sources: ["google", "facebook", "instagram", "tiktok", "newsletter"],
    mediums: ["cpc", "shopping", "paid_social", "social", "email"],
    campaigns: ["black_friday", "spring_sale", "new_arrivals"],
  },
  b2c: {
    sources: ["google", "facebook", "instagram", "newsletter"],
    mediums: ["cpc", "paid_social", "social", "email"],
    campaigns: ["spring_promo", "local_offer", "referral_program"],
  },
  b2b: {
    sources: ["google", "linkedin", "newsletter", "partner"],
    mediums: ["cpc", "paid_social", "social", "email", "referral"],
    campaigns: ["webinar", "ebook_download", "free_trial"],
  },
  b2b_sales: {
    sources: ["google", "linkedin", "newsletter", "partner"],
    mediums: ["cpc", "paid_social", "social", "email", "referral"],
    campaigns: ["webinar", "ebook_download", "product_demo"],
  },
};

export function utmStartingValues(main: unknown): { sources: string[]; mediums: string[]; campaigns: string[] } | null {
  return isOrgType(main) ? UTM_STARTING_VALUES[main] : null;
}
