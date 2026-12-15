import type { Role } from "@/lib/roles";
import {
  Link2,
  LayoutDashboard,
  Plug,
  UserSearch,
  Rocket,
  Activity,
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
};

// The UTM Builder's tabs, under its header like the dashboard's pages
// (components/UtmTabs.tsx). One sidebar item stands for all four.
export const UTM_TABS = [
  { href: "/app", label: "Single URL" },
  { href: "/bulk", label: "Bulk Builder" },
  { href: "/campaigns", label: "Campaign Creator" },
  { href: "/options", label: "UTM Options" },
];

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", scoped: true, label: "Dashboard", icon: LayoutDashboard },
  {
    href: "/app",
    scoped: true,
    minRole: "analyst",
    label: "UTM Builder",
    icon: Link2,
    activeOn: UTM_TABS.map((t) => t.href),
  },
  { href: "/search-terms", scoped: true, label: "Campaigns", icon: Megaphone },
  { href: "/ad-grants", scoped: true, label: "Ad Grants Health", icon: HeartPulse },
  { href: "/media", scoped: true, label: "Media Library", icon: Images },
  { href: "/impact-test", scoped: true, label: "Impact Test", icon: FlaskConical },
  { href: "/campaign-plans", scoped: true, label: "Campaign Plans", icon: ClipboardList },
  { href: "/content", scoped: true, label: "Content", icon: SquarePen },
  { href: "/campaign-performance", scoped: true, label: "Campaign Performance", icon: Activity },
  { href: "/audiences", scoped: true, label: "Audiences", icon: UserSearch },
  { href: "/reports", scoped: true, label: "Reports", icon: FileText },
  { href: "/clients", label: "Clients", icon: Users },
  { href: "/measurement/signals", scoped: true, label: "Signals", icon: LineChart },
  { href: "/screener", scoped: true, label: "Screener", icon: Radar },
  { href: "/onboarding", scoped: true, minRole: "admin", label: "Onboarding", icon: Rocket },
  { href: "/integrations", scoped: true, minRole: "admin", label: "Integrations", icon: Plug },
  { href: "/team", minRole: "admin", label: "Team", icon: UsersRound },
  { href: "/activity", minRole: "admin", label: "Activity", icon: History },
];

// Whether an item is the page at `path` (client-relative for scoped items):
// its own page or one it stands for, or a page below one of them. "/campaigns"
// doesn't take in "/campaign-plans": only paths that go on with a "/".
export function isNavActive(item: Pick<NavItem, "href" | "activeOn">, path: string): boolean {
  return [item.href, ...(item.activeOn ?? [])].some(
    (href) => path === href || (href !== "/" && path.startsWith(`${href}/`))
  );
}
