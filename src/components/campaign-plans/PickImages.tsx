"use client";

// The images Claude picked from the Media Library for a plan's ad groups, as
// the plan's page, its editors and the client's review show them. Each pick
// names its image by ref; where the browser finds it (`PickView`: an upload's
// signed URL, a Google Ads image through the app) comes from the server, for
// the plan page from GET /api/campaign-plans/images and for the client's page
// with the review. A ref the server no longer finds is out of the Media Library.
import { createContext, useContext, useEffect, useState } from "react";
import { Picture } from "@/components/media/Picture";
import { api } from "@/lib/client-scope";
import type { ImagePick } from "@/lib/campaign-plans";
import type { PickView } from "@/lib/campaign-plan-images";

export type PickViews = {
  views: Record<string, PickView>;
  // Still reading them (refs not in `views` may yet be found).
  loading: boolean;
  // Couldn't read them: say nothing about refs not in `views`.
  failed: boolean;
};

const PickViewsContext = createContext<PickViews | null>(null);
export const PickViewsProvider = PickViewsContext.Provider;

export function usePickViews(): PickViews | null {
  return useContext(PickViewsContext);
}

// Signed links last an hour: read them again when the page comes back after this long.
const STALE_MS = 45 * 60_000;

function isViews(v: unknown): v is Record<string, PickView> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// The plan page's views of its picked images, read again when the plan's
// picks change (`refs`, sorted) and when the tab comes back after a while.
export function usePlanPickViews(planId: string, refs: string[]): PickViews {
  const key = [...refs].sort().join(",");
  const [state, setState] = useState<{ key: string; views: Record<string, PickView>; at: number; failed: boolean } | null>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    fetch(api(`/api/campaign-plans/images?id=${encodeURIComponent(planId)}`), { cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { images?: unknown };
        if (!alive) return;
        if (r.ok && isViews(d.images)) setState({ key, views: d.images, at: Date.now(), failed: false });
        else setState((s) => ({ key, views: s?.views ?? {}, at: Date.now(), failed: true }));
      })
      .catch(() => alive && setState((s) => ({ key, views: s?.views ?? {}, at: Date.now(), failed: true })));
    return () => {
      alive = false;
    };
  }, [planId, key, reads]);

  useEffect(() => {
    const at = state?.at;
    if (at === undefined) return;
    const again = () => {
      if (document.visibilityState === "visible" && Date.now() - at > STALE_MS) setReads((n) => n + 1);
    };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [state?.at]);

  if (!key) return { views: {}, loading: false, failed: false };
  // While the picks' new refs are read, the images already shown stay.
  return { views: state?.views ?? {}, loading: state?.key !== key, failed: state?.key === key && state.failed };
}

// A picked image in a square box, its whole image shown.
export function PickThumb({ pick, sizes, eager = false, small = false }: { pick: ImagePick; sizes: string; eager?: boolean; small?: boolean }) {
  const shown = usePickViews();
  const view = shown?.views[pick.ref];
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-md border border-zinc-200 bg-zinc-50 print:border-zinc-300">
      {view || !shown?.loading ? (
        <Picture key={view?.url ?? "none"} src={view?.url ?? null} alt={pick.name} sizes={sizes} google={view?.google ?? false} eager={eager} small={small} />
      ) : null}
    </div>
  );
}

// Whether a pick's image is gone from the Media Library (only once its views are read).
export function pickGone(shown: PickViews | null, pick: ImagePick): boolean {
  return shown !== null && !shown.loading && !shown.failed && !shown.views[pick.ref];
}
