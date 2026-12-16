import { DEFAULT_LAYOUT, ECOMMERCE_SCORECARDS } from "@/lib/dashboard-widgets";

// The Dashboard's pages that keep a widget layout: the Google Analytics page,
// AI Overview and the custom pages made from the More menu. Pure, shared by
// the layout routes and the browser.

// A custom page (names kept in the client's "dashboardPages" builder data).
export type DashboardPage = { id: string; name: string };

export const MAX_DASHBOARD_PAGES = 20;
export const PAGE_NAME_MAX = 60;

// Ids are made in the browser: up to 8 lowercase letters and digits today.
const PAGE_ID_RE = /^[a-z0-9]{1,20}$/;

export function isPageId(id: unknown): id is string {
  return typeof id === "string" && PAGE_ID_RE.test(id);
}

export type LayoutPage = { kind: "main" } | { kind: "ai" } | { kind: "custom"; id: string };

// The layout routes' ?page=: none for the Google Analytics page, "ai" for AI
// Overview, "p:<id>" for a custom page. Anything else is null (refused, never
// taken for the Google Analytics page, so a bad request can't save over it).
export function parseLayoutPage(param: string | null): LayoutPage | null {
  if (param == null || param === "") return { kind: "main" };
  if (param === "ai") return { kind: "ai" };
  if (param.startsWith("p:") && isPageId(param.slice(2))) return { kind: "custom", id: param.slice(2) };
  return null;
}

// The ?page= value that parseLayoutPage reads back ("" for the main page).
export function layoutPageQuery(page: LayoutPage): string {
  return page.kind === "main" ? "" : `?page=${page.kind === "ai" ? "ai" : `p:${page.id}`}`;
}

// The saved layout's key (dashboard_layouts.property_id): "client:<slug>",
// "client:<slug>:ai" or "client:<slug>:p:<id>".
export function layoutKey(slug: string, page: LayoutPage): string {
  return `client:${slug}${page.kind === "main" ? "" : page.kind === "ai" ? ":ai" : `:p:${page.id}`}`;
}

// The per-property key from before clients, read while a client has no layout
// of its own. Custom pages came later, so they have none.
export function legacyLayoutKey(propertyId: string, page: LayoutPage): string | null {
  if (page.kind === "custom") return null;
  return `${propertyId}${page.kind === "ai" ? ":ai" : ""}`;
}

const EMPTY: string[] = [];

// AI Overview leaves out Monthly goals: they count all traffic, not just AI assistants'.
const AI_DEFAULT = DEFAULT_LAYOUT.filter((id) => id !== "goals");

// What a page shows until someone customizes it: a custom page starts empty.
// The page's starting layout. An e-commerce client's (Onboarding) has the
// Ecommerce summary right under the Summary scorecards, and no Generate Lead
// scorecard (a store's result is purchases).
export function defaultLayoutFor(page: LayoutPage, o: { ecommerce?: boolean } = {}): string[] {
  const base = page.kind === "custom" ? EMPTY : page.kind === "ai" ? AI_DEFAULT : DEFAULT_LAYOUT;
  if (!o.ecommerce || page.kind === "custom") return base;
  const ids = base.filter((id) => id !== "sc.generateLead");
  const at = ids.findIndex((id) => !id.startsWith("sc."));
  return at < 0 ? [...ids, ...ECOMMERCE_SCORECARDS] : [...ids.slice(0, at), ...ECOMMERCE_SCORECARDS, ...ids.slice(at)];
}

// The saved page list, read defensively (the browser saves it): valid ids,
// each once, with a name. Lists made before the cap keep every page; only
// adding one checks it.
export function cleanPages(value: unknown): DashboardPage[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: DashboardPage[] = [];
  for (const p of value) {
    if (!p || typeof p !== "object") continue;
    const { id, name } = p as { id?: unknown; name?: unknown };
    const clean = cleanPageName(name);
    if (!isPageId(id) || seen.has(id) || !clean) continue;
    seen.add(id);
    out.push({ id, name: clean });
  }
  return out;
}

export function cleanPageName(name: unknown): string {
  return typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, PAGE_NAME_MAX).trim() : "";
}

export function findPage(value: unknown, id: string): DashboardPage | null {
  return cleanPages(value).find((p) => p.id === id) ?? null;
}

// Changes to the list. Each is applied to the account's latest copy when it
// saves (lib/storage.ts), so each works on whatever it's given and gives the
// same result when applied again.
export function addPage(value: unknown, page: DashboardPage): DashboardPage[] {
  const pages = cleanPages(value);
  const name = cleanPageName(page.name);
  if (!isPageId(page.id) || !name || pages.some((p) => p.id === page.id) || pages.length >= MAX_DASHBOARD_PAGES) {
    return pages;
  }
  return [...pages, { id: page.id, name }];
}

export function renamePage(value: unknown, id: string, name: string): DashboardPage[] {
  const clean = cleanPageName(name);
  return cleanPages(value).map((p) => (p.id === id && clean ? { ...p, name: clean } : p));
}

export function removePage(value: unknown, id: string): DashboardPage[] {
  return cleanPages(value).filter((p) => p.id !== id);
}

// A new page's id: 8 lowercase letters and digits.
export function newPageId(random: () => number = Math.random): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < 8; i++) id += chars[Math.floor(random() * chars.length) % chars.length];
  return id;
}
