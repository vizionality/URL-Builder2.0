"use client";

// The Reports page's strip for the client portal (GET/POST/DELETE
// /api/reports/share): every active portal link of the client shows the months
// shared here under Monthly reports, with live numbers and the summary.
// Analysts and admins show or stop showing a month and copy a link that opens
// it; everyone sees whether it's shown. Keyed by client by the page; never
// printed.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Share2 } from "lucide-react";
import { CopyButton, secondaryButton, sendJson } from "@/components/content/ui";
import { api, useClientPath } from "@/lib/client-scope";
import { portalReportLink } from "@/lib/client-report";
import { formatWhen } from "@/lib/dates";
import { hasRole, useMe } from "@/lib/use-me";

type SharedMonth = { month: string; sharedAt: string; sharedBy: string | null };
type PortalLink = { token: string; hasPassword: boolean; createdAt: string };
// links: the client's active portal links, newest first (null for viewers).
type Loaded = { months: SharedMonth[]; links: PortalLink[] | null };

export function ReportShare({ month }: { month: string }) {
  const me = useMe();
  const to = useClientPath();
  const canShare = hasRole(me, "analyst");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    fetch(api("/api/reports/share"), { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load the client portal's months.");
        setLoaded(d as Loaded);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setLoadError(e instanceof Error && e.message ? e.message : "Couldn't load the client portal's months.");
      });
    return () => ac.abort();
  }, []);

  async function toggle(share: boolean) {
    setBusy(true);
    setError(null);
    const r = await sendJson(share ? "POST" : "DELETE", "/api/reports/share", { month });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setLoaded((l) => (l ? { ...l, months: r.data.months as SharedMonth[] } : l));
  }

  if (!loaded) {
    // Viewers can't change anything here, so a failed read isn't worth their attention.
    return loadError && canShare ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 print:hidden">{loadError}</p> : null;
  }
  const shared = loaded.months.find((m) => m.month === month) ?? null;
  if (!shared && !canShare) return null;
  const links = loaded.links ?? [];
  const newest = links[0] ?? null;
  const by = shared?.sharedBy ? ` by ${shared.sharedBy}` : "";
  const notes =
    shared && newest
      ? [
          newest.hasPassword ? "The link asks for its password." : "",
          links.length > 1 ? `Copy link copies the newest of the client's ${links.length} portal links; each one shows this month.` : "",
        ]
          .filter(Boolean)
          .join(" ")
      : "";

  return (
    <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-sm print:hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Share2 size={16} className={`shrink-0 ${shared ? "text-green-600" : "text-zinc-400"}`} aria-hidden />
        <p className="min-w-0 flex-1 basis-64 text-sm text-zinc-600">
          {shared ? (
            <>
              <span className="font-medium text-zinc-900">In the client portal.</span>
              {` Shown since ${formatWhen(shared.sharedAt)}${by}. The client's portal links show this month under Monthly reports, with the summary and live numbers.`}
            </>
          ) : (
            <>
              <span className="font-medium text-zinc-900">Not in the client portal.</span>
              {" Show it and the client's portal links list this month under Monthly reports, with the summary."}
            </>
          )}
        </p>
        {canShare && (
          <div className="flex flex-wrap items-center gap-2">
            {shared && newest && (
              <CopyButton text={portalReportLink(window.location.origin, newest.token, month)} label="Copy the portal link to this month">
                Copy link
              </CopyButton>
            )}
            <button type="button" onClick={() => toggle(!shared)} disabled={busy} className={secondaryButton}>
              {busy && <Loader2 size={14} className="animate-spin" />}
              {shared ? "Stop showing" : "Show in client portal"}
            </button>
          </div>
        )}
      </div>
      {canShare && shared && !newest && (
        <p className="mt-2 text-xs text-amber-700">
          The client has no active portal link, so nobody sees it yet.{" "}
          <Link href={to("/portal")} className="font-medium text-green-700 hover:underline">
            Create one on the Client portal page
          </Link>
        </p>
      )}
      {canShare && notes && <p className="mt-2 text-xs text-zinc-500">{notes}</p>}
      {error && (
        <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
