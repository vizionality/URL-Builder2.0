"use client";

import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Lock, Menu, UserRound, X } from "lucide-react";
import { isNavActive, navSections, type NavItem } from "@/lib/nav";
import { splitClientPath } from "@/lib/client-slug";
import { ClientSwitcher } from "@/components/clients/ClientSwitcher";
import { currentClient, useClientList } from "@/lib/use-client-list";
import { tierOfMe, trialOf, useMe } from "@/lib/use-me";
import type { TrialState } from "@/lib/trial";
import { lockedHref, navOpen, type Tier } from "@/lib/tiers";
import { atLeast } from "@/lib/roles";
import { visibleNavItems } from "@/lib/intro-tour";
import { useContentAttention } from "@/lib/use-content-attention";
import { usePlanAttention } from "@/lib/use-plan-attention";

// Nav items for this person's team role (items with a minimum role wait for it)
// and the current client (Ad Grants Health only for a nonprofit, once known).
function useVisibleItems(): NavItem[] {
  const me = useMe();
  const client = currentClient(useClientList(), splitClientPath(usePathname()).slug);
  return visibleNavItems(me?.role ?? null, client?.nonprofit === true);
}

// What needs this person, as a count on the item (by href): Content drafts
// waiting for their approval or their own sent back or ready to post, and the
// campaign plans they sent that the client asked changes to, approved or
// commented on.
function useBadges(): Record<string, number> {
  const me = useMe();
  // A page the plan locks (Content on Essentials, everything after a trial) asks for no count.
  const tier = tierOfMe(me);
  const content = useContentAttention(Boolean(me) && navOpen("/content", tier) && Boolean(me && (atLeast(me.role, "analyst") || me.canApproveContent)));
  const plans = usePlanAttention(Boolean(me) && navOpen("/campaign-plans", tier) && Boolean(me && atLeast(me.role, "analyst")));
  return { "/content": content?.total ?? 0, "/campaign-plans": plans?.total ?? 0 };
}

function NavBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-green-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums">
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
      <span className="sr-only">({count} need you)</span>
    </span>
  );
}

// Client-scoped items link inside the current client (/c/<slug>/...); outside
// a client they use the old path, which redirects to the last client.
function navLink(item: NavItem, pathname: string): { href: string; active: boolean } {
  const { slug, rest } = splitClientPath(pathname);
  const href = item.scoped && slug ? `/c/${slug}${item.href}` : item.href;
  return { href, active: isNavActive(item, item.scoped ? rest : pathname) };
}
import { SignOutButton } from "@/components/auth/SignOutButton";

// The nav items in their sections: the page groups under a small heading, the
// account's own pages and setup under a grey line (the same line as above the
// profile). `bleed` is the container's side padding, so the line runs the full
// width.
// An item the plan doesn't include (lib/tiers.ts) stays in its place, greyed out with a lock, and leads to the page
// that shows the plans.
function NavItems({ items, pathname, badges, bleed, tier }: { items: NavItem[]; pathname: string; badges: Record<string, number>; bleed: string; tier: Tier }) {
  return (
    <>
      {navSections(items).map((group, i) => (
        <div
          key={group.id}
          data-tour={`nav-${group.id}`}
          className={`space-y-0.5 ${group.title ? (i > 0 ? "mt-3" : "") : `${bleed} mt-2 border-t border-zinc-200 pt-2`}`}
        >
          {group.title && (
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{group.title}</p>
          )}
          {group.items.map((item) => {
            const { href, active } = navLink(item, pathname);
            const Icon = item.icon;
            if (!navOpen(item.href, tier)) {
              return (
                <Link
                  key={item.href}
                  href={lockedHref(item.label)}
                  title="Not in your plan"
                  className="flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm font-medium text-zinc-400 transition-colors hover:bg-zinc-50"
                >
                  <Icon size={18} className="opacity-60" />
                  {item.label}
                  <Lock size={13} className="ml-auto" aria-label="Locked" />
                </Link>
              );
            }
            return (
              <Link
                key={item.href}
                href={href}
                data-tour={`nav${item.href}`}
                className={`flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  active ? "bg-green-50 text-green-700" : "text-zinc-600 hover:bg-zinc-100"
                }`}
              >
                <Icon size={18} />
                {item.label}
                <NavBadge count={badges[item.href] ?? 0} />
              </Link>
            );
          })}
        </div>
      ))}
    </>
  );
}

// Days left in the trial (or that it has ended), under the client switcher, with the way to the plans.
function TrialNote({ trial }: { trial: TrialState | null }) {
  if (!trial) return null;
  return (
    <Link
      href={lockedHref("VizionIQ plans")}
      data-tour="trial"
      className="mt-2 block rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-800 hover:bg-green-100"
    >
      <span className="block font-semibold">
        {trial.expired ? "Your free trial has ended" : `Free trial: ${trial.daysLeft} days left`}
      </span>
      <span className="block text-green-700">
        {trial.expired ? "Pick a plan to open VizionIQ again" : "Pick a plan to keep everything"}
      </span>
    </Link>
  );
}

function Logo() {
  return (
    <div className="flex items-center gap-3 px-5 py-4">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-600 font-bold text-white">
        V
      </div>
      <p className="text-sm font-semibold leading-tight text-zinc-900">VizionIQ</p>
    </div>
  );
}

export type SidebarProfile = {
  email: string;
  name: string;
  avatarUrl: string | null;
};

function ProfileMenu({ profile }: { profile?: SidebarProfile }) {
  const pathname = usePathname();
  const active = pathname === "/account";
  const initial =
    (profile?.name || profile?.email || "?").trim().charAt(0).toUpperCase();

  return (
    <Link
      href="/account"
      className={`flex items-center gap-3 rounded-lg px-3 py-2 transition-colors ${
        active ? "bg-green-50" : "hover:bg-zinc-100"
      }`}
    >
      {profile?.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- external Google avatar URL, no loader needed
        <img
          src={profile.avatarUrl}
          alt=""
          className="h-8 w-8 shrink-0 rounded-full object-cover"
        />
      ) : (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green-100 text-sm font-semibold text-green-700">
          {initial}
        </span>
      )}
      <span className="min-w-0">
        <span
          className={`block truncate text-sm font-medium ${
            active ? "text-green-700" : "text-zinc-900"
          }`}
        >
          {profile?.name || "Account"}
        </span>
        {profile?.email && (
          <span className="block truncate text-xs text-zinc-400">
            {profile.email}
          </span>
        )}
      </span>
    </Link>
  );
}

export function Sidebar({ profile }: { profile?: SidebarProfile }) {
  const pathname = usePathname();
  const items = useVisibleItems();
  const badges = useBadges();
  const me = useMe();
  return (
    // Pinned to the window's height, so a long page scrolls past it instead of
    // stretching it (which left an empty column above the profile); the items
    // scroll on their own when the window is too short for them.
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col self-start border-r border-zinc-200 bg-white md:flex print:hidden">
      <Logo />
      <div className="px-3 pb-3">
        <div data-tour="client">
          <ClientSwitcher />
        </div>
        <TrialNote trial={trialOf(me)} />
      </div>
      <nav data-tour="nav" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <NavItems items={items} pathname={pathname} badges={badges} bleed="-mx-3 px-3" tier={tierOfMe(me)} />
      </nav>
      <div className="space-y-1 border-t border-zinc-200 px-3 py-3">
        <ProfileMenu profile={profile} />
        <div className="flex items-center justify-between gap-2">
          <SignOutButton />
          <ThemeToggle compact />
        </div>
      </div>
    </aside>
  );
}

export function MobileTabBar() {
  const pathname = usePathname();
  const items = useVisibleItems();
  const badges = useBadges();
  const me = useMe();
  // The items something needs this person on, for a dot on the menu button.
  const waiting = items.filter((item) => (badges[item.href] ?? 0) > 0).map((item) => item.label);
  const [open, setOpen] = useState(false);

  // Close the menu on navigation.
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) setOpen(false);
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  // Close on Escape, and lock body scroll while the overlay is open.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <div className="md:hidden print:hidden">
      <div className="flex items-center justify-between border-b border-zinc-200 bg-white px-3 py-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-600 text-sm font-bold text-white">
            V
          </div>
          <p className="text-sm font-semibold leading-tight text-zinc-900">VizionIQ</p>
        </div>
        <button
          type="button"
          data-tour="menu"
          onClick={() => setOpen((v) => !v)}
          aria-label={
            open ? "Close menu" : waiting.length > 0 ? `Open menu (${waiting.join(" and ")} ${waiting.length === 1 ? "needs" : "need"} you)` : "Open menu"
          }
          aria-expanded={open}
          className="relative flex h-9 w-9 items-center justify-center rounded-md border border-zinc-200 text-zinc-600 hover:bg-zinc-100"
        >
          {open ? <X size={18} /> : <Menu size={18} />}
          {!open && waiting.length > 0 && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-green-600 ring-2 ring-white" aria-hidden />}
        </button>
      </div>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-30 bg-black/30"
          />
          <nav aria-modal="true" role="dialog" aria-label="Main menu" className="fixed inset-x-0 top-0 z-40 max-h-[85vh] overflow-y-auto rounded-b-xl border-b border-zinc-200 bg-white shadow-lg">
            <div className="flex items-center justify-between border-b border-zinc-100 px-3 py-2">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-600 text-sm font-bold text-white">
                  V
                </div>
                <p className="text-sm font-semibold text-zinc-900">VizionIQ</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
                className="flex h-9 w-9 items-center justify-center rounded-md border border-zinc-200 text-zinc-600 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-1 p-3">
              <div className="pb-2">
                <ClientSwitcher />
                <TrialNote trial={trialOf(me)} />
              </div>
              <NavItems items={items} pathname={pathname} badges={badges} bleed="-mx-3 px-3" tier={tierOfMe(me)} />
            </div>
            <div className="space-y-1 border-t border-zinc-200 p-3">
              <Link
                href="/account"
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  pathname === "/account"
                    ? "bg-green-50 text-green-700"
                    : "text-zinc-600 hover:bg-zinc-100"
                }`}
              >
                <UserRound size={18} />
                Account
              </Link>
              <SignOutButton className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-60" />
              <div className="px-3 py-2">
                <ThemeToggle />
              </div>
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
