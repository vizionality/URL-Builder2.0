"use client";

// The client's posts marked as posted in Content, with the tagged links that
// went out, and every draft's utm_content (GET /api/content/links): for the
// Bulk Builder's Social posts project and its reuse warning, and Campaign
// Performance. Loaded when a page that shows them opens; the last copy for the
// client shows meanwhile. The client is the builder data's (lib/storage.ts):
// the one in the URL, or outside /c/ the last one used.
import { useEffect, useState } from "react";
import { lastClient, useClientSlug } from "@/lib/client-scope";
import type { ContentLinks } from "@/lib/content";

export type ContentLinksState = {
  // Null until the first load (or when it failed with nothing loaded before).
  links: ContentLinks | null;
  error: string | null;
  reload: () => void;
};

const FAILED = "Couldn't load the posts from Content.";
const last = new Map<string, ContentLinks>();

function parse(d: Record<string, unknown>): ContentLinks {
  return {
    posts: Array.isArray(d.posts) ? (d.posts as ContentLinks["posts"]) : [],
    contents: Array.isArray(d.contents) ? (d.contents as ContentLinks["contents"]) : [],
  };
}

export function useContentLinks(): ContentLinksState {
  const urlSlug = useClientSlug();
  const slug = urlSlug || lastClient();
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ slug: string; links: ContentLinks | null; error: string | null } | null>(null);

  useEffect(() => {
    if (!slug) return;
    const ac = new AbortController();
    fetch(`/api/content/links?client=${encodeURIComponent(slug)}`, { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : FAILED);
        const links = parse(d);
        last.set(slug, links);
        setLoaded({ slug, links, error: null });
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setLoaded({ slug, links: last.get(slug) ?? null, error: e instanceof Error ? e.message : FAILED });
      });
    return () => ac.abort();
  }, [slug, version]);

  const mine = loaded?.slug === slug ? loaded : null;
  return {
    links: mine ? mine.links : (last.get(slug) ?? null),
    error: mine?.error ?? null,
    reload: () => setVersion((v) => v + 1),
  };
}
