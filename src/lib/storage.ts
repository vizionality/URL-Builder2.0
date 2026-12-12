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
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pulled = new Set<string>();

function dataUrl(baseKey: string, slug: string): string {
  return `/api/client-data?client=${encodeURIComponent(slug)}&key=${SERVER_KEY[baseKey]}`;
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
      fetch(dataUrl(baseKey, slug), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ value }),
        keepalive: true,
      }).catch(() => {});
    }, 800)
  );
}

// Stored per client: the one in the URL, or outside /c/ the last one used.
export function useStoredState<T>(baseKey: string, fallback: T) {
  const urlSlug = useClientSlug();
  const slug = urlSlug || lastClient();
  const key = clientStorageKey(baseKey, slug);
  const fallbackRef = useRef(fallback);

  // Once per key per visit: take the account's copy, or upload this browser's
  // copy if the account has none yet (data saved before syncing existed).
  useEffect(() => {
    if (!slug || !SYNCED.has(baseKey) || pulled.has(key)) return;
    pulled.add(key);
    let cancelled = false;
    fetch(dataUrl(baseKey, slug))
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { value: unknown } | null) => {
        if (cancelled || !d) return;
        if (d.value !== null && d.value !== undefined) {
          if (!pushTimers.has(`${baseKey}@${slug}`)) writeStorage(key, d.value);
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
      if (slug && SYNCED.has(baseKey)) pushLater(baseKey, slug, resolved);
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
