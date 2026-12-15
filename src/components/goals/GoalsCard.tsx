"use client";

// The dashboard's Monthly goals card: the client's goals for a month and where
// each one is heading (GET /api/goals). Goals run by calendar month, so the
// dashboard's dates and filters don't apply. Not on share links: the route
// refuses them and GaDashboard leaves the card out there.
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, Pencil } from "lucide-react";
import { Card } from "@/components/Card";
import { GoalLines } from "@/components/goals/GoalLines";
import { GoalsEditor } from "@/components/goals/GoalsEditor";
import { localToday } from "@/lib/dates";
import { addMonths, dayLabel, hasGoals, lastDay, monthInRange, monthLabel, monthOf, type GoalsView } from "@/lib/goals";
import { dropCached, getCached, setCached } from "@/lib/response-cache";

// A month's goals for a client (no month: this month in the client's time zone).
export function goalsUrl(slug: string, month?: string | null): string {
  return `/api/goals?client=${encodeURIComponent(slug)}${month ? `&month=${month}` : ""}`;
}

// After a save: the client's cached months, and the Clients page's lines.
export function forgetGoals(slug: string): void {
  dropCached(goalsUrl(slug));
  dropCached("/api/clients/overview");
}

const smallButton =
  "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const arrowButton = "rounded-md border border-zinc-200 p-1 text-zinc-600 hover:bg-zinc-50 disabled:opacity-40";

// What the numbers are, how far they go, and where carried-over goals came from.
// Also under the goals in monthly reports.
export function goalsFootnote(d: GoalsView): string {
  const end = lastDay(d.month);
  const throughOf = (metrics: string[]) => d.lines.find((l) => metrics.includes(l.metric) && l.through)?.through ?? null;
  const ga4 = throughOf(["leads", "sessions"]);
  const ads = throughOf(["adsSpend", "adsCpl"]);
  const counted = [
    ga4 && ga4 < end ? `GA4 through ${dayLabel(ga4)}` : null,
    ads && ads < end ? `Google Ads through ${dayLabel(ads)}` : null,
  ].filter(Boolean);
  const parts: string[] = [];
  if (counted.length) parts.push(`Counted to the last full day (${counted.join(", ")}).`);
  if (d.setIn && d.setIn !== d.month) parts.push(`Goals carried over from ${monthLabel(d.setIn)}.`);
  parts.push("Leads are GA4 key events. Cost per lead is Google Ads spend divided by Google Ads conversions.");
  return parts.join(" ");
}

export function GoalsCard({ slug, canEdit }: { slug: string; canEdit: boolean }) {
  // null: this month.
  const [month, setMonth] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [reload, setReload] = useState(0);
  const url = goalsUrl(slug, month);
  const [state, setState] = useState<{ url: string; data: GoalsView | null; error: string | null } | null>(null);

  useEffect(() => {
    const cached = getCached<GoalsView>(url);
    if (cached) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- serve a cached month synchronously
      setState({ url, data: cached, error: null });
      return;
    }
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load the goals.");
        setCached(url, d);
        setState({ url, data: d as GoalsView, error: null });
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        setState({ url, data: null, error: e instanceof Error && e.message ? e.message : "Couldn't load the goals." });
      });
    return () => ac.abort();
  }, [url, reload]);

  const loading = !state || state.url !== url;
  // While another month loads, the last one stays (dimmed).
  const d = state?.data ?? null;
  const error = !loading ? state?.error : null;
  const current = d?.current ?? monthOf(localToday());
  const shown = month ?? d?.month ?? current;
  const go = (m: string) => setMonth(m === current ? null : m);

  return (
    <Card title="Monthly goals" description="Where each of the month's goals is heading. The dashboard's dates and filters don't apply.">
      <div className="-mt-1 mb-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => go(addMonths(shown, -1))} disabled={!monthInRange(addMonths(shown, -1), current)} aria-label="Previous month" className={arrowButton}>
          <ChevronLeft size={16} />
        </button>
        <p className="min-w-32 text-center text-sm font-semibold text-zinc-900" aria-live="polite">
          {monthLabel(shown)}
        </p>
        <button type="button" onClick={() => go(addMonths(shown, 1))} disabled={!monthInRange(addMonths(shown, 1), current)} aria-label="Next month" className={arrowButton}>
          <ChevronRight size={16} />
        </button>
        {loading && d && <Loader2 size={14} className="animate-spin text-zinc-400" aria-label="Loading" />}
        {shown !== current && (
          <button type="button" onClick={() => setMonth(null)} className="text-xs font-medium text-green-700 hover:underline">
            This month
          </button>
        )}
        {canEdit && d && hasGoals(d.goals) && (
          <button type="button" onClick={() => setEditing(true)} className={`ml-auto ${smallButton}`}>
            <Pencil size={13} aria-hidden /> Edit goals
          </button>
        )}
      </div>

      {error ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-red-600">{error}</p>
          <button type="button" onClick={() => setReload((n) => n + 1)} className={smallButton}>
            Try again
          </button>
        </div>
      ) : !d ? (
        <p className="flex items-center gap-2 py-6 text-sm text-zinc-400">
          <Loader2 size={16} className="animate-spin" /> Loading goals…
        </p>
      ) : !hasGoals(d.goals) ? (
        <div className={`rounded-lg border border-dashed border-zinc-200 px-4 py-6 text-center ${loading ? "opacity-60" : ""}`}>
          <p className="text-sm text-zinc-600">No goals for {monthLabel(d.month)}.</p>
          {canEdit ? (
            <button type="button" onClick={() => setEditing(true)} className={`mt-3 ${smallButton}`}>
              Set goals
            </button>
          ) : (
            <p className="mt-1 text-xs text-zinc-500">An analyst or admin can set monthly targets for leads, sessions and Google Ads.</p>
          )}
        </div>
      ) : (
        <div className={loading ? "opacity-60" : ""}>
          <GoalLines lines={d.lines} labels={d.labels} month={d.month} currency={d.currency} variant="tile" />
          <p className="mt-3 text-xs text-zinc-500">{goalsFootnote(d)}</p>
        </div>
      )}

      {editing && (
        <GoalsEditor
          slug={slug}
          month={d?.month ?? shown}
          current={current}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            forgetGoals(slug);
            setMonth(saved === current ? null : saved);
            setReload((n) => n + 1);
          }}
        />
      )}
    </Card>
  );
}
