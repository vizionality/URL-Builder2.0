"use client";

// What needs the signed-in person in Content (drafts waiting for their
// approval, their own drafts sent back or ready to post), across their
// clients. One shared copy for every part of the page (sidebar, phone menu,
// Content page), loaded on first use, on focus (at most every 30 seconds),
// every 5 minutes, and right after a change on the Content page.
import { useEffect, useSyncExternalStore } from "react";
import type { Attention } from "@/lib/content";

export type ClientAttention = Attention & { slug: string; name: string };
export type ContentAttention = { total: number; clients: ClientAttention[] };

const EVERY_MS = 5 * 60_000;
const FOCUS_GAP_MS = 30_000;

let state: ContentAttention | null = null;
let loadedAt = 0;
let inflight: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function load(): Promise<void> {
  inflight ??= fetch("/api/content/attention", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d: unknown) => {
      const o = d as ContentAttention | null;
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

function subscribe(listener: () => void): () => void {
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
}

const noSubscribe = () => () => {};

// After a draft is sent, approved, sent back or posted.
export function refreshContentAttention(): void {
  void load();
}

// Null until loaded, and for people with nothing to approve or write.
export function useContentAttention(enabled: boolean): ContentAttention | null {
  const snapshot = useSyncExternalStore(
    enabled ? subscribe : noSubscribe,
    () => state,
    () => null
  );
  useEffect(() => {
    if (enabled && Date.now() - loadedAt > FOCUS_GAP_MS) void load();
  }, [enabled]);
  return enabled ? snapshot : null;
}
