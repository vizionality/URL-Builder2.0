"use client";

import { useEffect, useRef, useState } from "react";
import { useStoredState } from "@/lib/storage";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, useClientPath } from "@/lib/client-scope";
import { splitClientPath } from "@/lib/client-slug";
import { atLeast } from "@/lib/roles";
import { hasRole, useMe } from "@/lib/use-me";
import {
  addPage,
  cleanPageName,
  cleanPages,
  MAX_DASHBOARD_PAGES,
  newPageId,
  PAGE_NAME_MAX,
  removePage,
  renamePage,
  type DashboardPage,
} from "@/lib/dashboard-pages";
import { Check, ChevronDown, Lock, Pencil, Plus, Trash2, X } from "lucide-react";

export type { DashboardPage };

// Custom dashboard pages created from "More", synced per client like the
// other builder data. Each keeps its own widget layout (GaDashboard).
const EMPTY: DashboardPage[] = [];

export function useDashboardPages() {
  return useStoredState<DashboardPage[]>("dashboardPages", EMPTY);
}

const BUILT_IN = [
  { href: "/dashboard", name: "Google Analytics" },
  { href: "/dashboard/ai", name: "AI Overview" },
  { href: "/dashboard/bots", name: "Bot Detection" },
  { href: "/dashboard/attribution", name: "Attribution" },
  { href: "/dashboard/ads", name: "Google Ads" },
  { href: "/dashboard/seo", name: "SEO Dashboard" },
  { href: "/dashboard/social", name: "Social Media" },
];

// Tabs for the dashboard's pages, with a "More" menu for custom pages.
// `locked`: the client's dashboard lock when the page already knows it; else
// it's read when a non-admin opens the menu. While locked, only admins add,
// rename or delete pages (the server refuses the others too).
export function DashboardTabs({ locked }: { locked?: boolean } = {}) {
  // Paths below are client-relative; `to` adds the /c/<client> prefix.
  const pathname = splitClientPath(usePathname()).rest;
  const to = useClientPath();
  const router = useRouter();
  const [stored, setPages] = useDashboardPages();
  const pages = cleanPages(stored);
  const me = useMe();
  const isAdmin = me ? atLeast(me.role, "admin") : false;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  // The page being renamed (with the name typed so far) or asked about deleting.
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [fetchedLock, setFetchedLock] = useState<boolean | undefined>(undefined);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    // Closing also drops a half-done rename or delete question.
    const shut = () => {
      setOpen(false);
      setEditing(null);
      setConfirming(null);
    };
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) shut();
    };
    // A rename field's Escape only cancels the rename (it marks the event).
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && shut();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Whether the dashboard is locked, for an analyst who opens the menu on a
  // tab that doesn't know (admins can change pages either way).
  const analyst = hasRole(me, "analyst");
  useEffect(() => {
    if (!open || locked !== undefined || fetchedLock !== undefined || !analyst || isAdmin) return;
    let alive = true;
    fetch(api("/api/dashboard/layout"))
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { locked?: unknown } | null) => alive && setFetchedLock(Boolean(d?.locked)))
      .catch(() => alive && setFetchedLock(false));
    return () => {
      alive = false;
    };
  }, [open, locked, fetchedLock, analyst, isAdmin]);
  const isLocked = locked ?? fetchedLock;
  // Controls show once the role (and for non-admins the lock) is known.
  const canManage = analyst && (isAdmin || isLocked === false);
  const lockedOut = analyst && !isAdmin && isLocked === true;
  const lockPending = analyst && !isAdmin && isLocked === undefined;
  const atCap = pages.length >= MAX_DASHBOARD_PAGES;

  const customActive = pages.find((p) => pathname === `/dashboard/p/${p.id}`);

  function close() {
    setOpen(false);
    setEditing(null);
    setConfirming(null);
  }

  function create(e: React.FormEvent) {
    e.preventDefault();
    const clean = cleanPageName(name);
    if (!clean || atCap) return;
    // The id is made here, outside the change, so applying it again (to the
    // account's latest list when it saves) adds the same page.
    const page = { id: newPageId(), name: clean };
    setPages((prev) => addPage(prev, page));
    setName("");
    close();
    router.push(to(`/dashboard/p/${page.id}`));
  }

  function saveName(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const { id, name: next } = editing;
    if (cleanPageName(next)) setPages((prev) => renamePage(prev, id, next));
    setEditing(null);
  }

  function remove(id: string) {
    setPages((prev) => removePage(prev, id));
    setConfirming(null);
    // Its cards and their history go too (best effort: a leftover layout is
    // never shown, and can't be saved again once the page is gone).
    void fetch(api(`/api/dashboard/layout?page=p:${id}`), { method: "DELETE" }).catch(() => {});
    if (pathname === `/dashboard/p/${id}`) {
      close();
      router.push(to("/dashboard"));
    }
  }

  const tab = (active: boolean) =>
    `-mb-px whitespace-nowrap border-b-2 px-3 pb-2.5 pt-1 text-sm font-medium ${
      active ? "border-green-600 text-green-700" : "border-transparent text-zinc-500 hover:text-zinc-800"
    }`;
  const iconButton = "shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700";

  return (
    <div className="flex items-end gap-1 border-b border-zinc-200 bg-white px-4 pt-2 sm:px-6">
      <nav aria-label="Dashboard pages" className="flex items-end gap-1 overflow-x-auto">
        {BUILT_IN.map((t) => (
          <Link key={t.href} href={to(t.href)} className={tab(pathname === t.href)} aria-current={pathname === t.href ? "page" : undefined}>
            {t.name}
          </Link>
        ))}
        {customActive && (
          <span className={tab(true)} aria-current="page">{customActive.name}</span>
        )}
      </nav>
      <div ref={menuRef} className="relative">
        <button
          type="button"
          onClick={() => (open ? close() : setOpen(true))}
          aria-expanded={open}
          aria-haspopup="menu"
          className={`${tab(false)} inline-flex items-center gap-1`}
        >
          More <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {open && (
          // Opens leftward from the button, which sits at the right end of the
          // row when the tabs scroll (phones), so it stays on screen.
          <div className="absolute right-0 top-full z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-zinc-200 bg-white p-2 shadow-lg" role="menu">
            {pages.length > 0 ? (
              <ul className={`max-h-72 overflow-y-auto ${canManage || lockedOut ? "mb-2 border-b border-zinc-100 pb-2" : ""}`}>
                {pages.map((p) =>
                  editing?.id === p.id ? (
                    <li key={p.id}>
                      <form onSubmit={saveName} className="flex items-center gap-1 py-0.5">
                        <input
                          autoFocus
                          value={editing.name}
                          onChange={(e) => setEditing({ id: p.id, name: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key !== "Escape") return;
                            // Escape cancels the rename, not the whole menu: React
                            // listens on the document too, so stopping propagation
                            // wouldn't reach the menu's listener; this flag does.
                            e.preventDefault();
                            setEditing(null);
                          }}
                          maxLength={PAGE_NAME_MAX}
                          aria-label={`New name for ${p.name}`}
                          className="min-w-0 flex-1 rounded-md border border-zinc-200 px-2 py-1 text-sm outline-none focus:border-green-500"
                        />
                        <button type="submit" disabled={!cleanPageName(editing.name)} aria-label="Save name" className={`${iconButton} disabled:opacity-40`}>
                          <Check className="h-4 w-4" />
                        </button>
                        <button type="button" onClick={() => setEditing(null)} aria-label="Cancel renaming" className={iconButton}>
                          <X className="h-4 w-4" />
                        </button>
                      </form>
                    </li>
                  ) : confirming === p.id ? (
                    <li key={p.id} className="my-0.5 rounded-md bg-red-50 px-2 py-1.5">
                      <p className="text-xs text-red-800">
                        Delete <span className="font-medium">{p.name}</span> and its cards for everyone?
                      </p>
                      <div className="mt-1.5 flex gap-2">
                        <button
                          type="button"
                          onClick={() => remove(p.id)}
                          className="rounded-md bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700"
                        >
                          Delete page
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          className="rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-white"
                        >
                          Cancel
                        </button>
                      </div>
                    </li>
                  ) : (
                    <li key={p.id} className="flex items-center gap-0.5">
                      <Link
                        href={to(`/dashboard/p/${p.id}`)}
                        onClick={close}
                        role="menuitem"
                        className={`min-w-0 flex-1 truncate rounded px-2 py-1.5 text-sm hover:bg-zinc-50 ${
                          customActive?.id === p.id ? "font-medium text-green-700" : "text-zinc-700"
                        }`}
                      >
                        {p.name}
                      </Link>
                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirming(null);
                              setEditing({ id: p.id, name: p.name });
                            }}
                            aria-label={`Rename ${p.name}`}
                            className={iconButton}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditing(null);
                              setConfirming(p.id);
                            }}
                            aria-label={`Delete ${p.name}`}
                            className="shrink-0 rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </li>
                  )
                )}
              </ul>
            ) : (
              !canManage && !lockPending && <p className="px-2 py-1.5 text-sm text-zinc-500">No custom pages yet.</p>
            )}
            {lockedOut ? (
              <p className="flex items-start gap-1.5 px-2 py-1 text-xs text-amber-800">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> The dashboard is locked: only admins can add, rename or delete pages.
              </p>
            ) : canManage && atCap ? (
              <p className="px-2 py-1 text-xs text-zinc-500">
                A client can have {MAX_DASHBOARD_PAGES} pages. Delete one to add another.
              </p>
            ) : canManage ? (
              <form onSubmit={create} className="flex items-center gap-1.5">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="New page name"
                  aria-label="New page name"
                  maxLength={PAGE_NAME_MAX}
                  className="min-w-0 flex-1 rounded-md border border-zinc-200 px-2 py-1.5 text-sm outline-none focus:border-green-500"
                />
                <button
                  type="submit"
                  disabled={!cleanPageName(name)}
                  className="inline-flex items-center gap-1 rounded-md bg-green-600 px-2 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" /> Create
                </button>
              </form>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
