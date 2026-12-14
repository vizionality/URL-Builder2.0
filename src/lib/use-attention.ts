"use client";

// One shared copy of what needs the signed-in person in a part of the app
// (Content's drafts, Campaign Plans' client answers), for the sidebar's count,
// the phone menu's dot and the page's Needs you bar: loaded on first use, on
// focus (at most every 30 seconds), every 5 minutes, and right after a change
// on the page.
import { useEffect, useSyncExternalStore } from "react";

const EVERY_MS = 5 * 60_000;
const FOCUS_GAP_MS = 30_000;

export type AttentionStore<T> = {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => T | null;
  loadedAt: () => number;
  refresh: () => void;
};

// `url`: the address to load, or a function that gives it at each load (one
// that carries the browser's date).
export function attentionStore<T extends { total: number; clients: unknown[] }>(url: string | (() => string)): AttentionStore<T> {
  let state: T | null = null;
  let loadedAt = 0;
  let inflight: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<() => void>();

  function load(): Promise<void> {
    inflight ??= fetch(typeof url === "string" ? url : url(), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: unknown) => {
        const o = d as T | null;
        if (o && typeof o.total === "number" && Array.isArray(o.clients)) {
          state = o;
          loadedAt = Date.now();
          listeners.forEach((l) => l());
        }
      })
      .catch(() => {
        // Offline or signed out: keep what's shown.
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  const onFocus = () => {
    if (Date.now() - loadedAt > FOCUS_GAP_MS) void load();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        timer = setInterval(() => void load(), EVERY_MS);
        window.addEventListener("focus", onFocus);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          if (timer) clearInterval(timer);
          timer = null;
          window.removeEventListener("focus", onFocus);
        }
      };
    },
    snapshot: () => state,
    loadedAt: () => loadedAt,
    refresh: () => void load(),
  };
}

const noSubscribe = () => () => {};
const nothing = () => null;

// Null until loaded, and while not enabled (people it can't concern).
export function useAttentionStore<T>(store: AttentionStore<T>, enabled: boolean): T | null {
  const snapshot = useSyncExternalStore(enabled ? store.subscribe : noSubscribe, store.snapshot, nothing);
  useEffect(() => {
    if (enabled && Date.now() - store.loadedAt() > FOCUS_GAP_MS) store.refresh();
  }, [enabled, store]);
  return enabled ? snapshot : null;
}
