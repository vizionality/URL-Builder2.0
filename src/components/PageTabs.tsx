"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useClientPath } from "@/lib/client-scope";
import { splitClientPath } from "@/lib/client-slug";
import { Lock } from "lucide-react";
import { lockedHref } from "@/lib/trial";

// One tab of a page's tab row; the current one is underlined in green.
export function tabClass(active: boolean): string {
  return `-mb-px whitespace-nowrap border-b-2 px-3 pb-2.5 pt-1 text-sm font-medium ${
    active ? "border-green-600 text-green-700" : "border-transparent text-zinc-500 hover:text-zinc-800"
  }`;
}

// The tab row under a page's header (the dashboard's pages, the UTM Builder's
// tabs). Tab paths are client-relative: `to` adds the /c/<client> prefix. It
// scrolls sideways when the tabs don't fit (phones). `extra` follows the tabs
// (a custom dashboard page that's open), `children` the row (the More menu).
export function PageTabs({
  label,
  tabs,
  tour,
  extra,
  children,
  isLocked,
}: {
  label: string;
  tabs: readonly { href: string; label: string }[];
  // The onboarding tour's target (data-tour).
  tour?: string;
  extra?: React.ReactNode;
  children?: React.ReactNode;
  // After a trial, the tabs the free plan doesn't include: greyed out with a lock, leading to the page that offers a demo.
  isLocked?: (href: string) => boolean;
}) {
  const pathname = splitClientPath(usePathname()).rest;
  const to = useClientPath();
  const navRef = useRef<HTMLElement>(null);
  const hasExtra = Boolean(extra);

  // When the row scrolls, bring the current tab into view: each page starts
  // its row scrolled to the left, which would hide a later tab just opened.
  // Only the row scrolls, never the page.
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current) return;
    const row = nav.getBoundingClientRect();
    const tab = current.getBoundingClientRect();
    if (tab.left < row.left) nav.scrollLeft -= row.left - tab.left;
    else if (tab.right > row.right) nav.scrollLeft += tab.right - row.right;
  }, [pathname, hasExtra]);

  return (
    <div className="flex items-end gap-1 border-b border-zinc-200 bg-white px-4 pt-2 sm:px-6">
      <nav ref={navRef} aria-label={label} data-tour={tour} className="flex items-end gap-1 overflow-x-auto">
        {tabs.map((t) =>
          isLocked?.(t.href) ? (
            <Link
              key={t.href}
              href={lockedHref(t.label)}
              title="Not in the free plan"
              className="-mb-px inline-flex items-center gap-1 whitespace-nowrap border-b-2 border-transparent px-3 pb-2.5 pt-1 text-sm font-medium text-zinc-300 hover:text-zinc-400"
            >
              {t.label}
              <Lock size={12} aria-label="Locked" />
            </Link>
          ) : (
          <Link
            key={t.href}
            href={to(t.href)}
            className={tabClass(pathname === t.href)}
            aria-current={pathname === t.href ? "page" : undefined}
          >
            {t.label}
          </Link>
          )
        )}
        {extra}
      </nav>
      {children}
    </div>
  );
}
