import type { Role } from "@/lib/roles";
import {
  Link2,
  LayoutDashboard,
  Plug,
  UserSearch,
  Rocket,
  LineChart,
  Radar,
  Users,
  UsersRound,
  Megaphone,
  Images,
  FlaskConical,
  SquarePen,
  FileText,
  History,
  ClipboardList,
  HeartPulse,
  ClipboardCheck,
  Binoculars,
  HandHeart,
  ClipboardSignature,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: typeof Link2;
  // Client-scoped: lives under /c/<client>/ (agency mode).
  scoped?: boolean;
  // Hidden below this team role (the server enforces it too).
  minRole?: Role;
  // Other pages the item stands for, which highlight it too (the UTM Builder's tabs).
  activeOn?: string[];
  // The sidebar section it sits in (see NAV_SECTIONS).
  section: NavSection;
  // Shown only for clients of this kind (Onboarding's organization types).
  onlyFor?: "nonprofit";
};

// The sidebar's sections, in order: three groups of pages under small headings,
// then the account's own pages and setup, each under a grey line.
export type NavSection = "reporting" | "build" | "ads" | "account" | "setup";
export const NAV_SECTIONS: { id: NavSection; title: string | null }[] = [
  { id: "reporting", title: "Reporting" },
  { id: "build", title: "Plan and build" },
  { id: "ads", title: "Paid ads" },
  { id: "account", title: null },
  { id: "setup", title: null },
];

// The UTM Builder's tabs, under its header like the dashboard's pages
// (components/UtmTabs.tsx). One sidebar item stands for all four.
export const UTM_TABS = [
  { href: "/app", label: "Single URL" },
  { href: "/bulk", label: "Bulk Builder" },
  { href: "/campaigns", label: "Campaign Creator" },
  { href: "/options", label: "UTM Options" },
];

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", scoped: true, label: "Dashboard", icon: LayoutDashboard, section: "reporting" },
  { href: "/audiences", scoped: true, label: "Audiences", icon: UserSearch, section: "reporting" },
  { href: "/reports", scoped: true, label: "Reports", icon: FileText, section: "reporting" },
  { href: "/donations", scoped: true, label: "Donations", icon: HandHeart, section: "reporting", onlyFor: "nonprofit" },
  { href: "/form-submissions", scoped: true, label: "Form submissions", icon: ClipboardSignature, section: "reporting", onlyFor: "nonprofit" },
  { href: "/measurement/signals", scoped: true, label: "Signals", icon: LineChart, section: "reporting" },
  { href: "/screener", scoped: true, label: "Screener", icon: Radar, section: "reporting" },
  {
    href: "/app",
    scoped: true,
    minRole: "analyst",
    label: "UTM Builder",
    icon: Link2,
    activeOn: UTM_TABS.map((t) => t.href),
    section: "build",
  },
  { href: "/campaign-plans", scoped: true, label: "Campaign Plans", icon: ClipboardList, section: "build" },
  { href: "/content", scoped: true, label: "Content", icon: SquarePen, section: "build" },
  { href: "/media", scoped: true, label: "Media Library", icon: Images, section: "build" },
  { href: "/impact-test", scoped: true, label: "Impact Test", icon: FlaskConical, section: "build" },
  { href: "/competitor-ads", scoped: true, label: "Competitor Ads", icon: Binoculars, section: "build" },
  { href: "/search-terms", scoped: true, label: "Search Terms", icon: Megaphone, section: "ads" },
  { href: "/ad-grants", scoped: true, label: "Ad Grants Health", icon: HeartPulse, section: "ads", onlyFor: "nonprofit" },
  { href: "/campaign-audit", scoped: true, label: "Campaign Audit", icon: ClipboardCheck, section: "ads" },
  { href: "/onboarding", scoped: true, minRole: "admin", label: "Onboarding", icon: Rocket, section: "account" },
  { href: "/activity", minRole: "admin", label: "Activity", icon: History, section: "account" },
  { href: "/team", minRole: "admin", label: "Team", icon: UsersRound, section: "account" },
  { href: "/clients", label: "Clients", icon: Users, section: "account" },
  { href: "/integrations", scoped: true, minRole: "admin", label: "Integrations", icon: Plug, section: "setup" },
];

// The items in each sidebar section, in NAV_SECTIONS order. Sections left
// empty (by a person's role) are dropped, so no heading or line shows alone.
export function navSections<T extends Pick<NavItem, "section">>(items: T[]): { id: NavSection; title: string | null; items: T[] }[] {
  return NAV_SECTIONS.map((sec) => ({ ...sec, items: items.filter((i) => i.section === sec.id) })).filter((g) => g.items.length > 0);
}

// Whether an item is the page at `path` (client-relative for scoped items):
// its own page or one it stands for, or a page below one of them. "/campaigns"
// doesn't take in "/campaign-plans": only paths that go on with a "/".
export function isNavActive(item: Pick<NavItem, "href" | "activeOn">, path: string): boolean {
  return [item.href, ...(item.activeOn ?? [])].some(
    (href) => path === href || (href !== "/" && path.startsWith(`${href}/`))
  );
}
