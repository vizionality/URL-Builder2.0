"use client";

// What needs the signed-in person in Content (drafts waiting for their
// approval, their own drafts sent back or ready to post), across their
// clients: one shared copy (lib/use-attention.ts) for the sidebar, the phone
// menu and the Content page.
import type { Attention } from "@/lib/content";
import { attentionStore, useAttentionStore } from "@/lib/use-attention";

export type ClientAttention = Attention & { slug: string; name: string };
export type ContentAttention = { total: number; clients: ClientAttention[] };

const store = attentionStore<ContentAttention>("/api/content/attention");

// After a draft is sent, approved, sent back or posted.
export function refreshContentAttention(): void {
  store.refresh();
}

// Null until loaded, and for people with nothing to approve or write.
export function useContentAttention(enabled: boolean): ContentAttention | null {
  return useAttentionStore(store, enabled);
}
