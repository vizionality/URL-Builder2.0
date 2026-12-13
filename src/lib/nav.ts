import type { Role } from "@/lib/roles";
import {
  Link2,
  Table2,
  Sparkles,
  LayoutDashboard,
  Plug,
  SlidersHorizontal,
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
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: typeof Link2;
  // Client-scoped: lives under /c/<client>/ (agency mode).
  scoped?: boolean;
  // Hidden below this team role (the server enforces it too).
  minRole?: Role;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", scoped: true, label: "Dashboard", icon: LayoutDashboard },
  { href: "/app", scoped: true, minRole: "analyst", label: "UTM Builder", icon: Link2 },
  { href: "/search-terms", scoped: true, label: "Campaigns", icon: Megaphone },
  { href: "/media", scoped: true, label: "Media Library", icon: Images },
  { href: "/impact-test", scoped: true, label: "Impact Test", icon: FlaskConical },
  { href: "/bulk", scoped: true, minRole: "analyst", label: "Bulk Builder", icon: Table2 },
  { href: "/campaigns", scoped: true, minRole: "analyst", label: "Campaign Creator", icon: Sparkles },
  { href: "/campaign-plans", scoped: true, label: "Campaign Plans", icon: ClipboardList },
  { href: "/content", scoped: true, label: "Content", icon: SquarePen },
  { href: "/campaign-performance", scoped: true, label: "Campaign Performance", icon: Activity },
  { href: "/reports", scoped: true, label: "Reports", icon: FileText },
  { href: "/options", scoped: true, minRole: "analyst", label: "UTM Options", icon: SlidersHorizontal },
  { href: "/clients", label: "Clients", icon: Users },
  { href: "/measurement/signals", scoped: true, label: "Signals", icon: LineChart },
  { href: "/screener", scoped: true, label: "Screener", icon: Radar },
  { href: "/integrations", scoped: true, minRole: "admin", label: "Integrations", icon: Plug },
  { href: "/team", minRole: "admin", label: "Team", icon: UsersRound },
  { href: "/activity", minRole: "admin", label: "Activity", icon: History },
];
