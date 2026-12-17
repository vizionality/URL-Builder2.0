"use client";

// Set a client's goals for a month: leads, sessions, Google Ads spend and
// Google Ads cost per lead, and for a nonprofit donations raised, new donors,
// form submissions and new supporters from forms, each optional. They carry over into later months
// until someone changes them. Analysts and admins (the server checks too).
// Calls name the client themselves: on the Clients page no client is in the URL.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Sheet, inputClass, labelClass, primaryButton, secondaryButton } from "@/components/content/ui";
import { formatWhen } from "@/lib/dates";
import {
  GOAL_INFO,
  GOAL_METRICS,
  addMonths,
  hasGoals,
  monthInRange,
  monthLabel,
  parseGoalInput,
  type GoalMetric,
  type GoalsEdit,
} from "@/lib/goals";

type Form = Record<GoalMetric, string>;

const toForm = (e: GoalsEdit): Form =>
  Object.fromEntries(GOAL_METRICS.map((m) => [m, e.goals[m] == null ? "" : String(e.goals[m])])) as Form;

// "1,200", "$50.5" or " 40 " as a number; empty as none; anything else as
// NaN. A comma counts only between groups of three digits, so "1.200,50"
// isn't misread as 1.2.
function readNumber(raw: string): number | null {
  let s = raw.replace(/[\s$€£¥]/g, "");
  if (!s) return null;
  if (s.includes(",")) {
    if (!/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number.NaN;
    s = s.replace(/,/g, "");
  }
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : Number.NaN;
}

export function GoalsEditor({
  slug,
  clientName,
  month: initialMonth,
  current,
  onClose,
  onSaved,
}: {
  slug: string;
  clientName?: string;
  month: string;
  // This month, for the month picker's range.
  current: string;
  onClose: () => void;
  // After a save, with the month saved.
  onSaved: (month: string) => void;
}) {
  const [month, setMonth] = useState(initialMonth);
  const [data, setData] = useState<GoalsEdit | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Donation goals for nonprofit clients (or ones set before the client stopped being one).
  const shown = (m: GoalMetric) => !["donations", "forms"].includes(GOAL_INFO[m].source) || data?.nonprofit === true || data?.goals[m] != null;

  // The page behind the sheet can't be reached while it's open.
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main || main.inert) return;
    main.inert = true;
    return () => {
      main.inert = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show the loading state for the new month
    setData(null);
    setForm(null);
    setError(null);
    fetch(`/api/goals?client=${encodeURIComponent(slug)}&month=${month}&edit=1`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load the goals.");
        return d as GoalsEdit;
      })
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setForm(toForm(d));
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Couldn't load the goals."));
    return () => {
      cancelled = true;
    };
  }, [slug, month]);

  const save = async () => {
    if (!data || !form) return;
    const body: Record<string, unknown> = { month };
    for (const m of GOAL_METRICS) {
      if (!shown(m)) continue;
      const n = readNumber(form[m]);
      if (Number.isNaN(n)) return setError(`${GOAL_INFO[m].label} needs a number, or leave it empty.`);
      body[m] = n;
    }
    const checked = parseGoalInput(body, current);
    if ("error" in checked) return setError(checked.error);
    setSaving(true);
    setError(null);
    try {
      const r = await fetch(`/api/goals?client=${encodeURIComponent(slug)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        // The version of this month's goals the form started from (none when carried over).
        body: JSON.stringify({ ...body, expectedUpdatedAt: data.setIn === month ? data.updatedAt : null }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 409 && d.edit) {
        // Someone saved since: show theirs.
        setData(d.edit as GoalsEdit);
        setForm(toForm(d.edit as GoalsEdit));
        setError(typeof d.error === "string" ? d.error : "Someone changed these goals. Check them and save again.");
        return;
      }
      if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't save the goals.");
      onSaved(month);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the goals.");
    } finally {
      setSaving(false);
    }
  };

  const canPrev = monthInRange(addMonths(month, -1), current);
  const canNext = monthInRange(addMonths(month, 1), current);
  const own = data?.setIn === month;
  const carried = data?.setIn && !own && hasGoals(data.goals) ? data.setIn : null;
  const by = data?.updatedBy ? ` by ${data.updatedBy}` : "";
  const when = data?.updatedAt ? ` on ${formatWhen(data.updatedAt)}` : "";
  const currency = data?.saveCurrency ?? null;
  const donationsCurrency = data?.donationsCurrency ?? null;
  const emptyForm = form != null && GOAL_METRICS.every((m) => !form[m].trim());

  // On the body: a dashboard card can be dimmed or moved, which would carry the sheet with it.
  return createPortal(
    <Sheet
      titleId="goals-editor-title"
      title="Monthly goals"
      subtitle={clientName}
      onClose={onClose}
      busy={saving}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={save} disabled={!form || saving} className={primaryButton}>
            {saving && <Loader2 size={14} className="animate-spin" aria-hidden />}
            Save goals
          </button>
          <button type="button" onClick={onClose} disabled={saving} className={secondaryButton}>
            Cancel
          </button>
          {form && !emptyForm && (
            <button
              type="button"
              onClick={() => setForm(Object.fromEntries(GOAL_METRICS.map((m) => [m, ""])) as Form)}
              disabled={saving}
              className="ml-auto text-sm font-medium text-zinc-500 hover:text-zinc-800 disabled:opacity-50"
            >
              Clear all
            </button>
          )}
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setMonth(addMonths(month, -1))}
          disabled={!canPrev || saving}
          aria-label="Previous month"
          className="rounded-md border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50 disabled:opacity-40"
        >
          <ChevronLeft size={16} />
        </button>
        <p className="min-w-36 text-center text-sm font-semibold text-zinc-900" aria-live="polite">
          {monthLabel(month)}
        </p>
        <button
          type="button"
          onClick={() => setMonth(addMonths(month, 1))}
          disabled={!canNext || saving}
          aria-label="Next month"
          className="rounded-md border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50 disabled:opacity-40"
        >
          <ChevronRight size={16} />
        </button>
        {month !== current && (
          <button type="button" onClick={() => setMonth(current)} disabled={saving} className="text-xs font-medium text-green-700 hover:underline">
            This month
          </button>
        )}
      </div>

      {error && <p className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!form && !error && (
        <p className="flex items-center gap-2 py-6 text-sm text-zinc-400">
          <Loader2 size={16} className="animate-spin" /> Loading goals…
        </p>
      )}
      {form && data && (
        <>
          <p className="mb-4 text-sm text-zinc-600">
            {carried
              ? `Carried over from ${monthLabel(carried)} (set${by}). Saving sets these from ${monthLabel(month)} on.`
              : own && hasGoals(data.goals)
                ? `Set${by}${when}. They carry over into later months until someone changes them.`
                : own
                  ? `Cleared from ${monthLabel(month)} on${by}${when}. Goals you save here carry over into later months.`
                  : "Goals carry over into later months until someone changes them. Leave a goal empty to have none."}
          </p>
          <div className="space-y-4">
            {GOAL_METRICS.filter(shown).map((m) => {
              const info = GOAL_INFO[m];
              const cur = info.source === "donations" ? donationsCurrency : currency;
              const id = `goal-${m}`;
              return (
                <div key={m}>
                  <label htmlFor={id} className={labelClass}>
                    {info.label}
                    {info.money && cur ? ` (${cur})` : ""}
                  </label>
                  <input
                    id={id}
                    value={form[m]}
                    onChange={(e) => setForm({ ...form, [m]: e.target.value })}
                    inputMode={info.money ? "decimal" : "numeric"}
                    placeholder="No goal"
                    disabled={saving}
                    className={inputClass}
                    aria-describedby={`${id}-hint`}
                  />
                  <p id={`${id}-hint`} className="mt-1 text-xs text-zinc-500">
                    {info.hint}
                  </p>
                </div>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-zinc-500">
            {currency
              ? `Spend and cost per lead are in ${currency}, the currency of the client's Google Ads accounts.`
              : "Spend and cost per lead are tracked once Google Ads accounts are linked to this client (Integrations)."}
          </p>
        </>
      )}
    </Sheet>,
    document.body
  );
}
