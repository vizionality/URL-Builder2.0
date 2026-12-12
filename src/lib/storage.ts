"use client";

import { api, clientStorageKey, isLegacyOwner, lastClient, useClientSlug } from "@/lib/client-scope";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BulkProjectsState, BulkRow, SavedUrl, UtmOptions } from "@/lib/types";

const EVENT_PREFIX = "utm-builder:event:";

export const STORAGE_KEYS = {
  utmOptions: "utm-builder:utmOptions",
  savedUrls: "utm-builder:savedUrls",
  bulkRows: "utm-builder:bulkRows",
  ga4PropertyId: "utm-builder:ga4PropertyId",
  bulkProjects: "bulk-utm-projects",
} as const;

export const DEFAULT_UTM_OPTIONS: UtmOptions = {
  sources: ["google", "facebook", "newsletter", "twitter"],
  mediums: ["cpc", "banner", "email", "social"],
  campaigns: ["spring_sale", "product_launch", "black_friday"],
};

const cache = new Map<string, { raw: string | null; value: unknown }>();

// Builder data is kept per client ("<key>@<slug>"). The oldest client adopts
// what was saved before clients existed, once (the old copy is left in place).
function adoptLegacy(key: string) {
  const at = key.lastIndexOf("@");
  if (at < 0) return;
  const slug = key.slice(at + 1);
  if (!isLegacyOwner(slug) || window.localStorage.getItem(key) !== null) return;
  const legacy = window.localStorage.getItem(key.slice(0, at));
  if (legacy !== null) window.localStorage.setItem(key, legacy);
}

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  adoptLegacy(key);
  const raw = window.localStorage.getItem(key);
  const cached = cache.get(key);
  if (cached && cached.raw === raw) {
    return cached.value as T;
  }
  let value: T = fallback;
  if (raw !== null) {
    try {
      value = JSON.parse(raw) as T;
    } catch {
      value = fallback;
    }
  }
  cache.set(key, { raw, value });
  return value;
}

function writeStorage<T>(key: string, value: T) {
  const raw = JSON.stringify(value);
  window.localStorage.setItem(key, raw);
  cache.set(key, { raw, value });
  window.dispatchEvent(new Event(EVENT_PREFIX + key));
}

function subscribe(key: string, callback: () => void) {
  const eventName = EVENT_PREFIX + key;
  window.addEventListener(eventName, callback);
  return () => window.removeEventListener(eventName, callback);
}

// Keys whose data also syncs to the account (per client), so it follows the
// user between devices. The local copy stays for instant reads.
const SYNCED = new Set([
  "utm-builder:utmOptions",
  "utm-builder:savedUrls",
  "utm-builder:bulkRows",
  "bulk-utm-projects",
  "dashboardPages",
  "impactTests",
]);
const SERVER_KEY: Record<string, string> = {
  "utm-builder:utmOptions": "utmOptions",
  "utm-builder:savedUrls": "savedUrls",
  "utm-builder:bulkRows": "bulkRows",
  "bulk-utm-projects": "bulkProjects",
  dashboardPages: "dashboardPages",
  impactTests: "impactTests",
};
// Lists several people edit (saved impact tests): read from the account again
// on each page that shows them, and each change is applied to the account's
// latest copy before it's saved, so one person's save doesn't drop a test
// someone else saved since. Their changes must accept whatever the account
// holds (any shape).
const SHARED = new Set(["impactTests"]);
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pulled = new Set<string>();
// Shared-list changes not yet saved to the account, in order.
const merging = new Map<string, ((prev: unknown) => unknown)[]>();
// Local changes per "<key>@<slug>", so a read that started before one doesn't
// replace it when it comes back.
const edits = new Map<string, number>();

function dataUrl(baseKey: string, slug: string): string {
  return `/api/client-data?client=${encodeURIComponent(slug)}&key=${SERVER_KEY[baseKey]}`;
}

// Saves a value to the account. keepalive lets the save finish if the page
// closes, but browsers refuse keepalive bodies over 64 KB, so larger ones go
// without it.
function putValue(baseKey: string, slug: string, value: unknown): Promise<Response> {
  const body = JSON.stringify({ value });
  return fetch(dataUrl(baseKey, slug), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body,
    keepalive: new TextEncoder().encode(body).length < 60_000,
  });
}

// Save to the account shortly after the last change (one write per burst).
function pushLater(baseKey: string, slug: string, value: unknown) {
  const id = `${baseKey}@${slug}`;
  const t = pushTimers.get(id);
  if (t) clearTimeout(t);
  pushTimers.set(
    id,
    setTimeout(() => {
      pushTimers.delete(id);
      putValue(baseKey, slug, value).catch(() => {});
    }, 800)
  );
}

// An answer that retrying won't change (no access, too large, unknown client).
const refused = (r: Response) => r.status >= 400 && r.status < 500 && r.status !== 429;

// Saves a shared list: applies the queued changes to the account's latest copy
// (changes made meanwhile go in the next round), or while the account has none
// yet, uploads this browser's copy, which has them all. A failed read or save is
// tried twice more, then given up like any failed save.
async function saveMerged(baseKey: string, slug: string, key: string, fallback: unknown) {
  const id = `${baseKey}@${slug}`;
  const queue = merging.get(id) ?? [];
  // This save covers a pending upload of this browser's copy.
  const pending = pushTimers.get(id);
  if (pending) clearTimeout(pending);
  pushTimers.delete(id);
  let failures = 0;
  try {
    while (queue.length) {
      try {
        const got = await fetch(dataUrl(baseKey, slug), { cache: "no-store" });
        if (refused(got)) return;
        if (!got.ok) throw new Error("read failed");
        const d = (await got.json()) as { value?: unknown };
        const batch = queue.length;
        const none = d.value === null || d.value === undefined;
        const saved = none ? readStorage(key, fallback) : queue.reduce((v, change) => change(v), d.value);
        const put = await putValue(baseKey, slug, saved);
        if (refused(put)) return;
        if (!put.ok) throw new Error("save failed");
        queue.splice(0, batch);
        // This browser's copy: what was saved, plus any changes made since. Reads
        // that started before the save mustn't replace it.
        writeStorage(key, queue.reduce((v, change) => change(v), saved));
        edits.set(id, (edits.get(id) ?? 0) + 1);
        failures = 0;
      } catch {
        if (++failures >= 3) return;
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** failures));
      }
    }
  } finally {
    merging.delete(id);
  }
}

// Stored per client: the one in the URL, or outside /c/ the last one used.
export function useStoredState<T>(baseKey: string, fallback: T) {
  const urlSlug = useClientSlug();
  const slug = urlSlug || lastClient();
  const key = clientStorageKey(baseKey, slug);
  const fallbackRef = useRef(fallback);

  // Once per key per visit (shared lists: on each page that shows them): take
  // the account's copy, or upload this browser's copy if the account has none
  // yet (data saved before syncing existed).
  useEffect(() => {
    if (!slug || !SYNCED.has(baseKey) || (pulled.has(key) && !SHARED.has(baseKey))) return;
    pulled.add(key);
    const id = `${baseKey}@${slug}`;
    const at = edits.get(id) ?? 0;
    let cancelled = false;
    fetch(dataUrl(baseKey, slug))
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { value: unknown } | null) => {
        if (cancelled || !d) return;
        // Not over a change made here since this read started (its own save
        // covers it).
        if (merging.has(id) || (edits.get(id) ?? 0) !== at) return;
        if (d.value !== null && d.value !== undefined) {
          if (!pushTimers.has(id)) writeStorage(key, d.value);
        } else {
          adoptLegacy(key);
          const raw = window.localStorage.getItem(key);
          if (raw !== null) pushLater(baseKey, slug, JSON.parse(raw));
        }
      })
      .catch(() => pulled.delete(key));
    return () => {
      cancelled = true;
    };
  }, [baseKey, key, slug]);

  const subscribeFn = useCallback(
    (callback: () => void) => subscribe(key, callback),
    [key]
  );
  const getSnapshot = useCallback(
    () => readStorage(key, fallbackRef.current),
    [key]
  );
  const getServerSnapshot = useCallback(() => fallbackRef.current, []);

  const value = useSyncExternalStore(subscribeFn, getSnapshot, getServerSnapshot);

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = readStorage(key, fallbackRef.current);
      const resolved = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
      writeStorage(key, resolved);
      if (!slug || !SYNCED.has(baseKey)) return;
      const id = `${baseKey}@${slug}`;
      edits.set(id, (edits.get(id) ?? 0) + 1);
      if (!SHARED.has(baseKey)) {
        pushLater(baseKey, slug, resolved);
        return;
      }
      const change = typeof next === "function" ? (next as (prev: unknown) => unknown) : () => next;
      const queue = merging.get(id);
      if (queue) {
        queue.push(change);
      } else {
        merging.set(id, [change]);
        void saveMerged(baseKey, slug, key, fallbackRef.current);
      }
    },
    [key, slug, baseKey]
  );

  return [value, update] as const;
}

export function useUtmOptions() {
  return useStoredState<UtmOptions>(STORAGE_KEYS.utmOptions, DEFAULT_UTM_OPTIONS);
}

export function useSavedUrls() {
  return useStoredState<SavedUrl[]>(STORAGE_KEYS.savedUrls, []);
}

export function useBulkRows() {
  return useStoredState<BulkRow[]>(STORAGE_KEYS.bulkRows, []);
}

// Fixed (non-random) ids so the default state is identical on the server
// and client render, avoiding a hydration mismatch.
const DEFAULT_BULK_PROJECTS_STATE: BulkProjectsState = {
  projects: [
    {
      id: "project-1",
      name: "Project 1",
      rows: [
        {
          id: "project-1-row-1",
          baseUrl: "",
          source: "",
          medium: "",
          campaign: "",
          generatedUrl: "",
        },
      ],
    },
  ],
  activeProjectId: "project-1",
};

export function useBulkProjects() {
  return useStoredState<BulkProjectsState>(
    STORAGE_KEYS.bulkProjects,
    DEFAULT_BULK_PROJECTS_STATE
  );
}

// The selected GA4 property now lives server-side with the user's OAuth
// connection. This hook reads it from /api/ga4/connection so existing pages
// can keep gating "real vs sample" data on a property-id string.
export function useGa4PropertyId() {
  const [propertyId, setPropertyId] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetch(api("/api/ga4/connection"))
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d.connected && d.propertyId) {
          setPropertyId(d.propertyId);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return [propertyId, setPropertyId] as const;
}

// All rows across every bulk project, for stats that summarize bulk data.
export function allBulkProjectRows(state: BulkProjectsState): BulkRow[] {
  return state.projects.flatMap((project) => project.rows);
}

export function distinctCampaignCount(
  savedUrls: SavedUrl[],
  bulkRows: BulkRow[]
): number {
  const names = new Set<string>();
  for (const row of bulkRows) {
    if (row.campaign.trim()) names.add(row.campaign.trim().toLowerCase());
  }
  for (const row of savedUrls) {
    if (row.campaign.trim()) names.add(row.campaign.trim().toLowerCase());
  }
  return names.size;
}
