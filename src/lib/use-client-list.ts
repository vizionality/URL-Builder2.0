"use client";

// One shared copy of the signed-in person's clients (GET /api/clients) for the
// sidebar: the client switcher and the items shown only for some clients (Ad
// Grants Health for nonprofits). Loaded once per page load; refreshClientList
// reloads it after a change (Onboarding saving a client's organization type).
import { useEffect, useSyncExternalStore } from "react";

export type ClientListItem = { slug: string; name: string; domain: string | null; propertyId: string | null; nonprofit?: boolean; homeServices?: boolean; typed?: boolean; ecommerce?: boolean };
export type ClientList = { clients: ClientListItem[]; canAdd: boolean } | { error: string };

let state: ClientList | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load(): Promise<void> {
  inflight ??= fetch("/api/clients", { cache: "no-store" })
    .then(async (r) => {
      const d = await r.json().catch(() => ({}));
      state = r.ok ? { clients: d.clients ?? [], canAdd: d.canAddClient !== false } : { error: d.error ?? "Couldn't load clients." };
    })
    .catch(() => {
      state = { error: "Couldn't load clients." };
    })
    .finally(() => {
      inflight = null;
      listeners.forEach((l) => l());
    });
  return inflight;
}

export function refreshClientList(): Promise<void> {
  return load();
}

export function useClientList(): ClientList | null {
  useEffect(() => {
    if (!state) void load();
  }, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => null
  );
}

// The client a page is for: the one in the address, else the last one used
// (cookie lastClient), else the first.
export function readLastClient(): string {
  if (typeof document === "undefined") return "";
  return document.cookie.match(/(?:^|; )lastClient=([^;]+)/)?.[1] ?? "";
}
export function currentClient(list: ClientList | null, urlSlug: string | null): ClientListItem | null {
  if (!list || "error" in list) return null;
  const slug = urlSlug ?? readLastClient();
  return list.clients.find((c) => c.slug === slug) ?? list.clients[0] ?? null;
}
