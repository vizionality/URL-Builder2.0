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
import { asCopy, changes, keepLocal, saveQueue } from "@/lib/storage-merge";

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
// user between devices and the team shares it. The local copy stays for
// instant reads.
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
// Several people can edit these at once. Each change waits in a queue and is
// applied to the account's latest copy, and the save only goes through if
// nobody saved in between (the server checks the version the copy was read
// at); if someone did, the changes are applied to their copy and saved again.
// So one person's save never drops another's, a tab left open since morning
// adds its change to today's copy instead of replacing it, and a read that
// failed never sends this browser's copy over the account's. Changes must work
// on whatever the account holds and give the same result each time they're
// applied (ids they add are made outside them).
const merging = new Map<string, ((prev: unknown) => unknown)[]>();
// Local changes per "<key>@<slug>", so a read that started before one doesn't
// replace it when it comes back.
const edits = new Map<string, number>();
// Reads of the account's copy in flight, and when each last started.
const pulling = new Set<string>();
const lastPull = new Map<string, number>();
// The account's copy is read again when a page that shows it opens or the tab
// comes back into view, at most this often.
const PULL_EVERY_MS = 15_000;
// Changes are collected this long before each save, so typing saves once per
// pause instead of once per key.
const SAVE_DELAY_MS = 500;

function dataUrl(baseKey: string, slug: string): string {
  return `/api/client-data?client=${encodeURIComponent(slug)}&key=${SERVER_KEY[baseKey]}`;
}

// Saves a value to the account if its copy is still the one read at
// `expectedUpdatedAt` (null: it had none). keepalive lets the save finish if
// the page closes, but browsers refuse keepalive bodies over 64 KB, so larger
// ones go without it.
function putValue(baseKey: string, slug: string, value: unknown, expectedUpdatedAt: string | null): Promise<Response> {
  const body = JSON.stringify({ value, expectedUpdatedAt });
  return fetch(dataUrl(baseKey, slug), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body,
    keepalive: new TextEncoder().encode(body).length < 60_000,
  });
}

// An answer that retrying won't change (no access, too large, unknown client).
const refused = (r: Response) => r.status >= 400 && r.status < 500 && r.status !== 429;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Writes the account's copy here, keeping what stays per browser, and only if
// it differs (so nothing re-renders for nothing).
function adopt(baseKey: string, key: string, value: unknown, fallback: unknown) {
  const local = readStorage(key, fallback);
  const next = keepLocal(baseKey, value, local);
  if (changes(local, next)) writeStorage(key, next);
}

// Saves the queued changes (saveQueue in storage-merge.ts). If it gives up, the
// changes stay in this browser until it next reads the account's copy.
async function saveMerged(baseKey: string, slug: string, key: string, fallback: unknown) {
  const id = `${baseKey}@${slug}`;
  const queue = merging.get(id) ?? [];
  try {
    await saveQueue(
      queue,
      {
        read: async () => {
          const r = await fetch(dataUrl(baseKey, slug), { cache: "no-store" });
          if (refused(r)) return { kind: "refused" };
          const copy = r.ok ? asCopy(await r.json()) : null;
          return copy ? { kind: "read", copy } : { kind: "failed" };
        },
        save: async (value, expectedUpdatedAt) => {
          const r = await putValue(baseKey, slug, value, expectedUpdatedAt);
          if (r.status === 409) return { kind: "conflict", latest: asCopy(await r.json().catch(() => null)) };
          if (refused(r)) return { kind: "refused" };
          if (!r.ok) return { kind: "failed" };
          const d = (await r.json().catch(() => null)) as { updatedAt?: unknown } | null;
          return { kind: "saved", updatedAt: typeof d?.updatedAt === "string" ? d.updatedAt : null };
        },
        local: () => readStorage(key, fallback),
        // Reads that started before the save mustn't replace this.
        setLocal: (value) => {
          adopt(baseKey, key, value, fallback);
          edits.set(id, (edits.get(id) ?? 0) + 1);
        },
        wait: sleep,
      },
      SAVE_DELAY_MS
    );
  } finally {
    merging.delete(id);
  }
}

function enqueue(baseKey: string, slug: string, key: string, fallback: unknown, change: (prev: unknown) => unknown) {
  const id = `${baseKey}@${slug}`;
  const queue = merging.get(id);
  if (queue) {
    queue.push(change);
    return;
  }
  merging.set(id, [change]);
  void saveMerged(baseKey, slug, key, fallback);
}

// Takes the account's copy, or while it has none, uploads this browser's copy
// (data saved before syncing existed).
function pull(baseKey: string, slug: string, key: string, fallback: unknown) {
  const id = `${baseKey}@${slug}`;
  if (pulling.has(id)) return;
  pulling.add(id);
  lastPull.set(id, Date.now());
  const at = edits.get(id) ?? 0;
  fetch(dataUrl(baseKey, slug), { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d: unknown) => {
      const copy = asCopy(d);
      // Not over a change made here since this read started (its own save
      // covers it).
      if (!copy || merging.has(id) || (edits.get(id) ?? 0) !== at) return;
      if (copy.value !== null) {
        adopt(baseKey, key, copy.value, fallback);
      } else {
        adoptLegacy(key);
        if (window.localStorage.getItem(key) !== null) enqueue(baseKey, slug, key, fallback, (v) => v);
      }
    })
    .catch(() => lastPull.delete(id))
    .finally(() => pulling.delete(id));
}

// Stored per client: the one in the URL, or outside /c/ the last one used.
export function useStoredState<T>(baseKey: string, fallback: T) {
  const urlSlug = useClientSlug();
  const slug = urlSlug || lastClient();
  const key = clientStorageKey(baseKey, slug);
  const fallbackRef = useRef(fallback);

  // Read the account's copy when a page that shows it opens and when the tab
  // comes back into view, so others' changes show here.
  useEffect(() => {
    if (!slug || !SYNCED.has(baseKey)) return;
    const id = `${baseKey}@${slug}`;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - (lastPull.get(id) ?? 0) < PULL_EVERY_MS) return;
      pull(baseKey, slug, key, fallbackRef.current);
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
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
      const change = typeof next === "function" ? (next as (prev: unknown) => unknown) : () => next;
      enqueue(baseKey, slug, key, fallbackRef.current, change);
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
