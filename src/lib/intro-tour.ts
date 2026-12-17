// The intro a person gets the first time they reach the Dashboard: what's in the app and where to start. Pure and
// unit-tested; components/OnboardingTour.tsx shows it.
import { NAV_ITEMS, type NavItem, type NavSection } from "@/lib/nav";
import { atLeast, type Role } from "@/lib/roles";
import type { TrialState } from "@/lib/trial";
import { navOpen, type Tier } from "@/lib/tiers";

export type Placement = "top" | "bottom" | "right" | "left";

export type TourItem = { label: string; text: string; locked: boolean };

export type TourStep = {
  // The client-relative page the step is on; without one it stays on the current page.
  path?: string;
  // What to spotlight: the first visible match. Without one (or a match) the card sits in the middle of the page.
  selector?: string;
  title: string;
  body: string;
  placement: Placement;
  // Pages to describe, one line each.
  items?: TourItem[];
  // The last step's main button, a client-relative page to open.
  action?: { label: string; href: string };
};

// On a phone the sidebar is behind the menu button, so that is what lights up.
const inNav = (target: string) => `[data-tour="${target}"], [data-tour="menu"]`;

// One line on each page in the sidebar's three groups (every one needs a line: test/intro-tour.test.ts).
export const PAGE_INTROS: Record<string, string> = {
  "/dashboard": "Website traffic and results, with tabs for search, ads and social.",
  "/audiences": "Who visits your website and who converts.",
  "/reports": "A month of results, with a summary to send.",
  "/donations": "What you raised, by campaign.",
  "/form-submissions": "Petitions, sign-ups and actions, by campaign.",
  "/measurement/signals": "Trends and sudden changes in your numbers.",
  "/screener": "Scans campaigns, sources and pages for what's moving.",
  "/app": "Tracking links, so you know which campaign sent each visit.",
  "/campaign-plans": "Plan ad campaigns, check them and get them approved.",
  "/content": "Draft LinkedIn and Facebook posts.",
  "/media": "Your images, and how each one performs.",
  "/impact-test": "Compare images that ran over the same dates.",
  "/competitor-ads": "The ads your competitors are running now.",
  "/search-terms": "What people searched before your ads, and wasted spend.",
  "/ad-grants": "Your Google Ad Grants account against the program's rules.",
  "/campaign-audit": "Checks your campaign settings for problems.",
};

// The sidebar items a person sees: by their team role, and the nonprofit ones only for a nonprofit client.
export function visibleNavItems(role: Role | null, nonprofit: boolean): NavItem[] {
  return NAV_ITEMS.filter(
    (item) => (!item.minRole || (role !== null && atLeast(role, item.minRole))) && (item.onlyFor !== "nonprofit" || nonprofit)
  );
}

// `tier`: what the plan opens (lib/tiers.ts); without it, worked out from the trial (a paid plan opens everything).
export function introSteps({ role, trial, nonprofit, tier: given }: { role: Role; trial: TrialState | null; nonprofit: boolean; tier?: Tier }): TourStep[] {
  const tier: Tier = given ?? (trial ? (trial.expired ? "ended" : "trial") : "full");
  const nav = visibleNavItems(role, nonprofit);
  const pages = (section: NavSection): TourItem[] =>
    nav
      .filter((i) => i.section === section)
      .map((i) => ({ label: i.label, text: PAGE_INTROS[i.href] ?? "", locked: !navOpen(i.href, tier) }));

  const steps: TourStep[] = [
    {
      title: "Welcome to VizionIQ",
      body: "Your website traffic, search results and ads in one place, with tools to plan what you run next. Here's a quick look at what's in the app and where to start.",
      placement: "bottom",
    },
    {
      selector: inNav("client"),
      title: "Your client",
      body: "Everything here belongs to a client: the organization you're looking at. If you have more than one, switch between them here.",
      placement: "right",
    },
    {
      selector: inNav("nav-reporting"),
      title: "Reporting: see what's working",
      body: "Start with the Dashboard, then go deeper:",
      items: pages("reporting"),
      placement: "right",
    },
    {
      selector: inNav("nav-build"),
      title: "Plan and build: get campaigns ready",
      body: "Tools for what comes before a launch:",
      items: pages("build"),
      placement: "right",
    },
    {
      selector: inNav("nav-ads"),
      title: "Paid ads: spend it well",
      body: "Find waste and fix problems:",
      items: pages("ads"),
      placement: "right",
    },
  ];

  if (trial) {
    steps.push({
      selector: inNav("trial"),
      title: trial.expired ? "Your free trial has ended" : "Your free trial",
      body: trial.expired
        ? "Pick a plan to open VizionIQ again: everything you set up is still here. Or book a demo and we'll go through it with you."
        : `You have ${trial.daysLeft} ${trial.daysLeft === 1 ? "day" : "days"} to try everything without a lock. After that, pick a plan to keep going: Essentials, Pro, or Managed with our team.`,
      placement: "right",
    });
  }

  if (!atLeast(role, "admin")) {
    steps.push({
      selector: inNav("nav/dashboard"),
      title: "Start with the Dashboard",
      body: "Your team's admins connect the accounts, so there's nothing for you to set up. If a page is empty, ask them to connect it. You can replay this intro from your Account page.",
      placement: "right",
    });
  } else if (tier === "ended") {
    // Everything is locked until the account has a plan.
    steps.push({
      selector: inNav("trial"),
      title: "Start here: pick a plan",
      body: "See what each plan includes and open VizionIQ again. You can replay this intro from your Account page.",
      placement: "right",
      action: { label: "See the plans", href: "/locked" },
    });
  } else {
    steps.push({
      selector: inNav("nav/onboarding"),
      title: "Start here: Onboarding",
      body: "Tell us what kind of organization this is, then connect Google Analytics so the Dashboard fills in. Onboarding lists each step and checks it off. You can replay this intro from your Account page.",
      placement: "right",
      action: { label: "Start setup", href: "/onboarding" },
    });
  }
  return steps;
}
