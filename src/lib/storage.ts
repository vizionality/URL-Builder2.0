"use client";

import { api, clientStorageKey, isLegacyOwner, lastClient, useClientSlug } from "@/lib/client-scope";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BulkProjectsState, BulkRow, UtmOptions } from "@/lib/types";
import {
  asCopy,
  builderKeys,
  changes,
  keepLocal,
  keepRefused,
  saveQueue,
  withChanges,
  worstStatus,
  type Change,
  type SaveStatus,
} from "@/lib/storage-merge";

const EVENT_PREFIX = "utm-builder:event:";

export const STORAGE_KEYS = {
  utmOptions: "utm-builder:utmOptions",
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
  if (closed || !isLegacyOwner(slug) || window.localStorage.getItem(key) !== null) return;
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
  if (closed) return;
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
  "bulk-utm-projects",
  "dashboardPages",
  "impactTests",
]);
const SERVER_KEY: Record<string, string> = {
  "utm-builder:utmOptions": "utmOptions",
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
const merging = new Map<string, Change[]>();
// Changes that didn't save, per "<key>@<slug>": the account refused them for
// now (too large, signed out) or saves kept failing. They stay in this
// browser on top of each copy read from the account and go with the next
// save, and leaving the page asks first.
type Waiting = { baseKey: string; slug: string; key: string; fallback: unknown; changes: Change[] };
const unsaved = new Map<string, Waiting>();
// Where saving stands per "<key>@<slug>" (useSaveStatus), and who listens.
const statuses = new Map<string, SaveStatus>();
const statusListeners = new Set<() => void>();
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

// Whose builder data this browser keeps (accountTag in lib/builder-account.ts,
// a one-way code of who signed in), stored beside it.
const ACCOUNT_KEY = "builderAccount";
// The account this tab's changes are made for: the one the app's first answer
// named (null until then).
let tabAccount: string | null = null;
// Bumped when this tab's changes are dropped: saves started before then stop
// without saving or writing anything.
let generation = 0;
// Signing out: nothing more is written here or saved from this tab.
let closed = false;
// Asks every page's builder data to be read from the account again.
const REFRESH_EVENT = "utm-builder:refresh";

function notifyStatus() {
  for (const listener of statusListeners) listener();
}

// Removes the builder data kept in this browser: every client's, and what was
// saved before clients existed. True when there was some.
function clearStoredData(): boolean {
  let keys: string[];
  try {
    const all: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key !== null) all.push(key);
    }
    keys = builderKeys(all, SYNCED);
  } catch {
    return false;
  }
  for (const key of keys) {
    try {
      window.localStorage.removeItem(key);
    } catch {}
    cache.delete(key);
  }
  // Only once all are gone, as reading a client's key copies the data from
  // before clients into it while that's still there (adoptLegacy).
  for (const key of keys) window.dispatchEvent(new Event(EVENT_PREFIX + key));
  return keys.length > 0;
}

// Drops this tab's changes that haven't saved, and what it says about saving,
// then reads every page's data from the account again.
function dropTabChanges() {
  generation++;
  merging.clear();
  unsaved.clear();
  statuses.clear();
  lastPull.clear();
  notifyStatus();
  window.dispatchEvent(new Event(REFRESH_EVENT));
}

// Every answer from the account names who is signed in. Builder data this
// browser kept for someone else (a shared computer), or from before it was
// marked, is cleared before the answer is used, so it never saves to this
// account; changes this tab made on it, or for another account (someone else
// signed in from another tab since), are dropped.
function claimBrowser(account: unknown) {
  if (typeof account !== "string" || !account || closed) return;
  const switched = tabAccount !== null && tabAccount !== account;
  tabAccount = account;
  let cleared = false;
  try {
    if (window.localStorage.getItem(ACCOUNT_KEY) !== account) {
      cleared = clearStoredData();
      window.localStorage.setItem(ACCOUNT_KEY, account);
    }
  } catch {}
  if (switched || cleared) dropTabChanges();
}

const fieldOf = (d: unknown, name: string): unknown =>
  typeof d === "object" && d !== null ? (d as Record<string, unknown>)[name] : undefined;

function dataUrl(baseKey: string, slug: string): string {
  return `/api/client-data?client=${encodeURIComponent(slug)}&key=${SERVER_KEY[baseKey]}`;
}

// Saves a value to the account if its copy is still the one read at
// `expectedUpdatedAt` (null: it had none) and it's still `account` signed in.
// keepalive lets the save finish if the page closes, but browsers refuse
// keepalive bodies over 64 KB, so larger ones go without it.
function putValue(
  baseKey: string,
  slug: string,
  value: unknown,
  expectedUpdatedAt: string | null,
  account: string | null
): Promise<Response> {
  const body = JSON.stringify({ value, expectedUpdatedAt, ...(account ? { account } : {}) });
  return fetch(dataUrl(baseKey, slug), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body,
    keepalive: new TextEncoder().encode(body).length < 60_000,
  });
}

// An answer that retrying won't change (no access, too large, unknown client).
const refused = (r: Response) => r.status >= 400 && r.status < 500 && r.status !== 429;

// Why the account refused: its status and message.
function refusalOf(r: Response, d: unknown): { status: number; message: string } {
  const error = fieldOf(d, "error");
  return { status: r.status, message: typeof error === "string" ? error : "" };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function setStatus(id: string, status: SaveStatus) {
  statuses.set(id, status);
  notifyStatus();
}

// Leaving the page while changes are saving or wait here asks first (the
// browser's own "Leave site?" prompt).
let guarded = false;
function guardUnload() {
  if (guarded) return;
  guarded = true;
  window.addEventListener("beforeunload", (e) => {
    if (!merging.size && !unsaved.size) return;
    e.preventDefault();
    e.returnValue = "";
  });
}

// Writes the account's copy here, keeping what stays per browser, and only if
// it differs (so nothing re-renders for nothing).
function adopt(baseKey: string, key: string, value: unknown, fallback: unknown) {
  const local = readStorage(key, fallback);
  const next = keepLocal(baseKey, value, local);
  if (changes(local, next)) writeStorage(key, next);
}

// Saves the queued changes (saveQueue in storage-merge.ts) and says how it
// went (useSaveStatus). Changes it couldn't save wait here (`unsaved`), unless
// the account will never take them (no access), when the account's copy
// shows again at the next read.
async function saveMerged(baseKey: string, slug: string, key: string, fallback: unknown) {
  const id = `${baseKey}@${slug}`;
  const queue = merging.get(id) ?? [];
  // Until this tab's changes are dropped (dropTabChanges) or it signs out:
  // then this stops without saving or writing anything more.
  const gen = generation;
  const live = () => gen === generation && !closed;
  // The account these changes are for, from this run's read.
  let account: string | null = null;
  let refusal = { status: 0, message: "" };
  let result: Awaited<ReturnType<typeof saveQueue>> = "gave_up";
  setStatus(id, { state: "saving" });
  guardUnload();
  try {
    result = await saveQueue(
      queue,
      {
        read: async () => {
          if (!live()) return { kind: "refused" };
          const r = await fetch(dataUrl(baseKey, slug), { cache: "no-store" });
          const d: unknown = await r.json().catch(() => null);
          if (r.ok) claimBrowser(fieldOf(d, "account"));
          if (!live()) return { kind: "refused" };
          if (refused(r)) {
            refusal = refusalOf(r, d);
            return { kind: "refused" };
          }
          const copy = r.ok ? asCopy(d) : null;
          if (!copy) return { kind: "failed" };
          account = tabAccount;
          return { kind: "read", copy };
        },
        save: async (value, expectedUpdatedAt) => {
          if (!live()) return { kind: "refused" };
          const r = await putValue(baseKey, slug, value, expectedUpdatedAt, account);
          const d: unknown = await r.json().catch(() => null);
          // Someone else signed in on this browser since: these changes aren't
          // theirs.
          if (fieldOf(d, "code") === "account") claimBrowser(fieldOf(d, "account"));
          if (!live()) return { kind: "refused" };
          if (r.status === 409) return { kind: "conflict", latest: asCopy(d) };
          if (refused(r)) {
            refusal = refusalOf(r, d);
            return { kind: "refused" };
          }
          if (!r.ok) return { kind: "failed" };
          const updatedAt = fieldOf(d, "updatedAt");
          return { kind: "saved", updatedAt: typeof updatedAt === "string" ? updatedAt : null };
        },
        local: () => readStorage(key, fallback),
        // Reads that started before the save mustn't replace this.
        setLocal: (value) => {
          if (!live()) return;
          adopt(baseKey, key, value, fallback);
          edits.set(id, (edits.get(id) ?? 0) + 1);
        },
        wait: sleep,
      },
      SAVE_DELAY_MS
    );
  } finally {
    if (merging.get(id) === queue) merging.delete(id);
  }
  // Dropped: nothing waits here and there's nothing to say.
  if (!live()) return;
  if (result === "done") return setStatus(id, { state: "saved", at: Date.now() });
  const kept = result === "gave_up" || keepRefused(refusal.status);
  // What's left in the queue never saved.
  if (kept && queue.length) unsaved.set(id, { baseKey, slug, key, fallback, changes: [...queue] });
  setStatus(id, result === "gave_up" ? { state: "gave_up" } : { state: "refused", ...refusal, kept });
}

function enqueue(baseKey: string, slug: string, key: string, fallback: unknown, change: Change) {
  const id = `${baseKey}@${slug}`;
  const queue = merging.get(id);
  if (queue) {
    queue.push(change);
    return;
  }
  // Changes that didn't save before go first.
  const waiting = unsaved.get(id)?.changes ?? [];
  unsaved.delete(id);
  merging.set(id, [...waiting, change]);
  void saveMerged(baseKey, slug, key, fallback);
}

// Tries the changes waiting here again.
function retryWaiting(id: string) {
  const waiting = unsaved.get(id);
  if (!waiting || merging.has(id)) return;
  unsaved.delete(id);
  merging.set(id, [...waiting.changes]);
  void saveMerged(waiting.baseKey, waiting.slug, waiting.key, waiting.fallback);
}

// Takes the account's copy, or while it has none, uploads this browser's copy
// (data saved before syncing existed).
function pull(baseKey: string, slug: string, key: string, fallback: unknown) {
  const id = `${baseKey}@${slug}`;
  if (pulling.has(id) || closed) return;
  pulling.add(id);
  lastPull.set(id, Date.now());
  const at = edits.get(id) ?? 0;
  fetch(dataUrl(baseKey, slug), { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d: unknown) => {
      if (closed) return;
      // What this browser kept for someone else goes first.
      claimBrowser(fieldOf(d, "account"));
      const copy = asCopy(d);
      // Not over a change made here since this read started (its own save
      // covers it).
      if (!copy || merging.has(id) || (edits.get(id) ?? 0) !== at) return;
      if (copy.value !== null) {
        // Changes that didn't save stay on top of it.
        const waiting = unsaved.get(id);
        adopt(baseKey, key, waiting ? withChanges(copy.value, waiting.changes) : copy.value, fallback);
        // Saves that kept failing go again now that the app answers.
        if (statuses.get(id)?.state === "gave_up") retryWaiting(id);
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
    window.addEventListener(REFRESH_EVENT, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(REFRESH_EVENT, refresh);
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
      if (closed) return;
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

function subscribeStatus(callback: () => void) {
  statusListeners.add(callback);
  return () => {
    statusListeners.delete(callback);
  };
}

// Where saving these keys stands for the client shown, the one that needs
// attention most (null before any change this visit), and `retry` for changes
// that wait here.
export function useSaveStatus(baseKeys: readonly string[]): { status: SaveStatus | null; retry: () => void } {
  const slug = useClientSlug() || lastClient();
  const ids = baseKeys.map((k) => `${k}@${slug}`).join("\n");
  const getSnapshot = useCallback(() => worstStatus(ids.split("\n").map((id) => statuses.get(id))), [ids]);
  const status = useSyncExternalStore(subscribeStatus, getSnapshot, () => null);
  const retry = useCallback(() => {
    for (const id of ids.split("\n")) retryWaiting(id);
  }, [ids]);
  return { status, retry };
}

// Whether this tab has builder changes saving or not saved to the account.
export function hasUnsavedBuilderChanges(): boolean {
  return merging.size > 0 || unsaved.size > 0;
}

// Waits up to `ms` for the saves under way to finish.
export async function settleSaves(ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (merging.size > 0 && Date.now() < until) await sleep(100);
}

// Signing out: removes the builder data kept in this browser (every client's)
// and whose it was, and stops this tab from writing or saving any more, so the
// next person to sign in here never sees or saves it.
export function clearBuilderData(): void {
  if (typeof window === "undefined") return;
  closed = true;
  tabAccount = null;
  generation++;
  merging.clear();
  unsaved.clear();
  statuses.clear();
  lastPull.clear();
  notifyStatus();
  clearStoredData();
  try {
    window.localStorage.removeItem(ACCOUNT_KEY);
  } catch {}
}

export function useUtmOptions() {
  return useStoredState<UtmOptions>(STORAGE_KEYS.utmOptions, DEFAULT_UTM_OPTIONS);
}

// Fixed (non-random) ids so the default state is identical on the server
// and client render, avoiding a hydration mismatch.
// Bulk Builder projects per client.
export const MAX_PROJECTS = 5;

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

// The client's GA4 property ID ("" until it loads, or when none is
// connected), from /api/ga4/connection.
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
