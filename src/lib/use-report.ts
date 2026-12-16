"use client";

import { useEffect, useState } from "react";
import { getCached, setCached } from "@/lib/response-cache";

// A GET report for a URL, kept in the browser's report cache. While a new URL
// loads, `last` is the previous answer, so a page can stay on screen, dimmed.
export function useReport<T>(url: string, failure: string) {
  const [state, setState] = useState<{ url: string; data: T | null; error: string | null } | null>(null);
  useEffect(() => {
    const cached = getCached<T>(url);
    if (cached) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- serve a cached report synchronously
      setState({ url, data: cached, error: null });
      return;
    }
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          setState({ url, data: null, error: typeof d.error === "string" ? d.error : failure });
          return;
        }
        setCached(url, d);
        setState({ url, data: d as T, error: null });
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setState({ url, data: null, error: e instanceof Error && e.message ? e.message : failure });
      });
    return () => ac.abort();
  }, [url, failure]);
  const current = state?.url === url ? state : null;
  return { data: current?.data ?? null, last: state?.data ?? null, error: current?.error ?? null, loading: !current };
}
