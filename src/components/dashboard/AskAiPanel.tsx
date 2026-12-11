"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, Send, Sparkles, TrendingDown, TrendingUp, X } from "lucide-react";
import { api } from "@/lib/client-scope";
import { getCached, setCached } from "@/lib/response-cache";
import {
  EXPLAIN_METRICS,
  explainMetric,
  focusFor,
  formatPct,
  formatValue,
  isIsoDate,
  linkLine,
  moverLine,
  type Drivers,
  type ExplainMetricId,
  type LinkContext,
  type Period,
  type PeriodSuggestion,
} from "@/lib/explain";

type Explain = { drivers: Drivers; adsLine: string | null; links: LinkContext[]; botRules: number; botFilterOn: boolean };
type Answer = {
  id: string | null;
  parentId: string | null;
  question: string | null;
  answer: string;
  askedBy: string | null;
  createdAt: string;
  cached?: boolean;
  // About days GA4 was still filling in, a while ago: asking again updates it.
  stale?: boolean;
  cost?: number;
};
type Usage = { spent: number; cap: number };
type Saved = { configured: boolean; answers: Answer[]; usage: Usage | null };

const inputClass =
  "rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";

// GET `url` (null: nothing yet). The result on hand belongs to one URL, so a
// new URL reads as loading until its own answer arrives.
function useJson<T>(url: string | null, cache: boolean) {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string | null }>({ url: null, data: null, error: null });
  useEffect(() => {
    if (!url) return;
    const ac = new AbortController();
    const hit = cache ? getCached<T>(url) : undefined;
    (hit
      ? Promise.resolve(hit)
      : fetch(url, { signal: ac.signal }).then(async (r) => {
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error((body as { error?: string }).error || "Something went wrong. Try again.");
          if (cache) setCached(url, body);
          return body as T;
        })
    )
      .then((data) => setState({ url, data, error: null }))
      .catch((e) => {
        if (!ac.signal.aborted) setState({ url, data: null, error: e instanceof Error ? e.message : "Something went wrong. Try again." });
      });
    return () => ac.abort();
  }, [url, cache]);
  const current = url != null && state.url === url;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: url != null && !current };
}

function PctBadge({ pct }: { pct: number | null }) {
  if (pct == null) return null;
  const Icon = pct >= 0 ? TrendingUp : TrendingDown;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-zinc-700">
      <Icon className="h-3 w-3" />
      {formatPct(pct)}
    </span>
  );
}

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Right-hand panel for one dashboard card: pick a period (suggested from the
// card's own numbers, or any dates), see "What changed" from GA4 at no AI
// cost, then ask Claude to explain it or answer a question about those dates.
export function AskAiPanel({
  widgetId,
  title,
  initialMetric,
  startDate,
  endDate,
  filterQs,
  isAdmin,
  onClose,
}: {
  widgetId: string;
  title: string;
  initialMetric: ExplainMetricId;
  // The dashboard's date range and filters.
  startDate: string;
  endDate: string;
  filterQs: string;
  isAdmin: boolean;
  onClose: () => void;
}) {
  const [metric, setMetric] = useState<ExplainMetricId>(initialMetric);
  const [period, setPeriod] = useState<Period | null>(null);
  const [custom, setCustom] = useState<Period>({ start: startDate, end: endDate });
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  // Answers asked in this panel, per answers URL, until the saved list has them.
  const [posted, setPosted] = useState<{ key: string; answers: Answer[]; usage: Usage | null } | null>(null);
  const focus = focusFor(widgetId, metric);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const query = (extra: Record<string, string>) => {
    const p = new URLSearchParams(filterQs);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return p.toString();
  };
  const periodsUrl = api(`/api/ga4/explain?${query({ mode: "periods", metric, start: startDate, end: endDate })}`);
  const suggestions = useJson<{ range: Period; suggestions: PeriodSuggestion[] }>(periodsUrl, true);
  const explainUrl = period
    ? api(`/api/ga4/explain?${query({ metric, start: period.start, end: period.end, ...(focus ? { focus } : {}) })}`)
    : null;
  const explain = useJson<Explain>(explainUrl, true);
  const answersUrl = period ? api(`/api/ai/explain?${query({ metric, start: period.start, end: period.end })}`) : null;
  const saved = useJson<Saved>(answersUrl, false);

  // Saved answers plus the ones just asked, oldest first.
  const thread = useMemo(() => {
    const mine = posted && posted.key === answersUrl ? posted.answers : [];
    const seen = new Set<string>();
    return [...(saved.data?.answers ?? []), ...mine]
      .filter((a) => (a.id ? !seen.has(a.id) && (seen.add(a.id), true) : true))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [saved.data, posted, answersUrl]);
  const usage = (posted && posted.key === answersUrl ? posted.usage : null) ?? saved.data?.usage ?? null;
  // An explanation from before GA4 settled these days can be asked again.
  const hasExplanation = thread.some((a) => !a.question && !a.stale);
  const lastId = [...thread].reverse().find((a) => a.id)?.id ?? null;
  const configured = saved.data?.configured !== false;

  function pickMetric(m: ExplainMetricId) {
    setMetric(m);
    setPeriod(null);
    setAskError(null);
  }
  function pickPeriod(p: Period) {
    setPeriod(p);
    setAskError(null);
  }

  async function ask(q: string | null) {
    if (!period || !answersUrl) return;
    setAsking(true);
    setAskError(null);
    try {
      const r = await fetch(api("/api/ai/explain"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          metric,
          start: period.start,
          end: period.end,
          filters: filterQs,
          focus,
          ...(q ? { question: q, ...(lastId ? { parentId: lastId } : {}) } : {}),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as { answer?: Answer; usage?: Usage | null; error?: string };
      if (!r.ok || !body.answer) throw new Error(body.error || "Claude couldn't answer right now. Try again shortly.");
      const answer = body.answer;
      setPosted((p) => {
        const same = p && p.key === answersUrl;
        return { key: answersUrl, answers: [...(same ? p.answers : []), answer], usage: body.usage ?? (same ? p.usage : null) };
      });
      if (q) setQuestion("");
    } catch (e) {
      setAskError(e instanceof Error ? e.message : "Claude couldn't answer right now. Try again shortly.");
    } finally {
      setAsking(false);
    }
  }

  const customOk = isIsoDate(custom.start) && isIsoDate(custom.end) && custom.start <= custom.end;
  const d = explain.data?.drivers;
  const weekday = d?.baseline.mode === "weekday";

  return (
    <>
      {/* Backdrop on small screens, where the panel covers the page. */}
      <div className="fixed inset-0 z-40 bg-black/20 lg:hidden" onClick={onClose} aria-hidden />
      <aside
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-zinc-200 bg-white shadow-xl"
        aria-label={`Ask AI about ${title}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
              <Sparkles className="h-4 w-4 text-green-600" /> Ask AI
            </h2>
            <p className="truncate text-xs text-zinc-500">{title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          <label className="block text-xs font-medium text-zinc-600">
            Metric
            <select
              value={metric}
              onChange={(e) => pickMetric(e.target.value as ExplainMetricId)}
              className={`${inputClass} mt-1 block w-full`}
            >
              {EXPLAIN_METRICS.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </label>

          <section aria-label="Pick a period">
            <h3 className="text-xs font-semibold text-zinc-600">Pick a period</h3>
            {suggestions.loading && (
              <p className="mt-2 flex items-center gap-2 text-sm text-zinc-500" role="status">
                <Loader2 className="h-4 w-4 animate-spin" /> Looking for spikes and drops…
              </p>
            )}
            {suggestions.error && <p className="mt-2 text-sm text-red-600">{suggestions.error}</p>}
            {suggestions.data && (
              <ul className="mt-2 space-y-1.5">
                {suggestions.data.suggestions.map((s) => {
                  const selected = period?.start === s.period.start && period?.end === s.period.end;
                  const about = s.kind === "range" ? "" : "usual ";
                  return (
                    <li key={`${s.kind}:${s.period.start}:${s.period.end}`}>
                      <button
                        type="button"
                        onClick={() => pickPeriod(s.period)}
                        aria-pressed={selected}
                        className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left hover:border-green-300 hover:bg-green-50/50 ${
                          selected ? "border-green-400 bg-green-50" : "border-zinc-200"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-zinc-900">{s.label}</span>
                          {s.now != null && s.before != null && (
                            <span className="block text-xs text-zinc-500">
                              {formatValue(metric, s.now)} vs {about}{formatValue(metric, s.before)}
                            </span>
                          )}
                        </span>
                        <PctBadge pct={s.pct} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-xs text-zinc-600">
                From
                <input
                  type="date"
                  value={custom.start}
                  max={custom.end}
                  onChange={(e) => setCustom((c) => ({ ...c, start: e.target.value }))}
                  className={`${inputClass} mt-1 block`}
                />
              </label>
              <label className="text-xs text-zinc-600">
                To
                <input
                  type="date"
                  value={custom.end}
                  min={custom.start}
                  onChange={(e) => setCustom((c) => ({ ...c, end: e.target.value }))}
                  className={`${inputClass} mt-1 block`}
                />
              </label>
              <button
                type="button"
                disabled={!customOk}
                onClick={() => pickPeriod({ ...custom })}
                className="rounded-md border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
              >
                Look
              </button>
            </div>
          </section>

          {period && (
            <section aria-label="What changed" className="rounded-lg border border-zinc-200 p-3">
              <h3 className="text-xs font-semibold text-zinc-600">
                What changed <span className="font-normal text-zinc-400">· from GA4, no AI credits</span>
              </h3>
              {explain.loading && (
                <p className="mt-2 flex items-center gap-2 text-sm text-zinc-500" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" /> Comparing GA4 numbers…
                </p>
              )}
              {explain.error && <p className="mt-2 text-sm text-red-600">{explain.error}</p>}
              {d && explain.data && (
                <>
                  <p className="mt-2 text-sm text-zinc-800">{d.summary}</p>
                  {d.highlights.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {d.highlights.map((h) => (
                        <li key={h} className="flex gap-2 text-sm text-zinc-700">
                          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-green-600" aria-hidden />
                          <span className="min-w-0 break-words">{h}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {d.botNotes.length > 0 && (
                    <div className="mt-3 flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <div className="space-y-1">
                        {d.botNotes.map((n) => <p key={n} className="break-words">{n}</p>)}
                      </div>
                    </div>
                  )}
                  {d.provisional && (
                    <p className="mt-2 text-xs text-zinc-500">Includes yesterday or today, which GA4 may still update.</p>
                  )}
                  {explain.data.adsLine && <p className="mt-2 text-xs text-zinc-600">{explain.data.adsLine}</p>}
                  {explain.data.links.length > 0 && (
                    <div className="mt-2 text-xs text-zinc-600">
                      <p className="font-medium">UTM links saved around then</p>
                      <ul className="mt-0.5 space-y-0.5">
                        {explain.data.links.map((l) => <li key={`${l.createdAt}:${l.url}`} className="break-words">{linkLine(l)}</li>)}
                      </ul>
                    </div>
                  )}
                  {d.breakdowns.length > 0 && (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs font-medium text-zinc-600 hover:text-zinc-900">All breakdowns</summary>
                      <div className="mt-2 space-y-2">
                        {d.breakdowns.map((b) => (
                          <div key={b.id}>
                            <p className="text-xs font-semibold text-zinc-700">{b.label}</p>
                            <ul className="mt-0.5 space-y-0.5">
                              {b.movers.map((mv) => (
                                <li key={mv.value} className="break-words text-xs text-zinc-600">
                                  {moverLine(metric, mv, weekday, !d.flat)}
                                  {mv.bot && <span className="text-amber-700"> · looks like {mv.bot.level === "bot" ? "bots" : "possible bots"}</span>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </>
              )}
            </section>
          )}

          {period && (
            <section aria-label="AI explanation" className="space-y-3">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-600">
                <Sparkles className="h-3.5 w-3.5 text-green-600" /> AI explanation
              </h3>
              {saved.loading && <p className="text-xs text-zinc-400">Checking for saved answers…</p>}
              {saved.error && <p className="text-xs text-red-600">{saved.error}</p>}
              {!configured && (
                <p className="text-xs text-zinc-500">
                  {isAdmin
                    ? "AI answers aren't set up yet. Add ANTHROPIC_API_KEY to the server's environment."
                    : "AI answers aren't set up yet. Ask an admin."}
                </p>
              )}

              {thread.map((a, i) => (
                <div key={a.id ?? `new-${i}`} className="rounded-lg border border-green-100 bg-green-50/60 p-3">
                  {a.question && <p className="mb-1 text-xs font-medium text-zinc-700">{a.question}</p>}
                  <p className="whitespace-pre-line break-words text-sm text-zinc-800">{a.answer}</p>
                  <p className="mt-2 text-[11px] text-zinc-500">
                    {[
                      a.askedBy ? `Asked by ${a.askedBy}` : null,
                      when(a.createdAt),
                      a.cached ? "Saved answer, no new cost" : null,
                      a.stale ? "GA4 may have updated these days since" : null,
                      isAdmin && a.cost != null && !a.cached ? `$${a.cost.toFixed(3)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              ))}
              {thread.length > 0 && (
                <p className="text-[11px] text-zinc-500">AI summary of your GA4 data. Check the numbers before sharing.</p>
              )}

              {configured && !hasExplanation && (
                <div>
                  <button
                    type="button"
                    onClick={() => ask(null)}
                    disabled={asking || !explain.data || saved.loading}
                    className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-green-700 disabled:opacity-50"
                  >
                    {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    Explain with AI
                  </button>
                  <p className="mt-1 text-xs text-zinc-500">
                    Uses AI credits (a few cents). Claude only reads the summary above. Answers are saved, so the same
                    question about the same dates is free.
                  </p>
                </div>
              )}

              {configured && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const q = question.trim();
                    if (q && !asking) ask(q);
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    maxLength={500}
                    placeholder={`Ask about ${explainMetric(metric).label.toLowerCase()} on these dates`}
                    aria-label="Question for the AI"
                    className={`${inputClass} min-w-0 flex-1`}
                  />
                  <button
                    type="submit"
                    disabled={asking || !question.trim() || !explain.data || saved.loading}
                    aria-label="Ask"
                    className="inline-flex items-center rounded-md border border-zinc-200 px-2.5 text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                  >
                    {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </button>
                </form>
              )}
              {askError && <p className="text-sm text-red-600">{askError}</p>}
              {isAdmin && usage && (
                <p className="text-xs text-zinc-500">
                  AI this month: ${usage.spent.toFixed(2)} of ${usage.cap.toFixed(2)}
                </p>
              )}
            </section>
          )}
        </div>
      </aside>
    </>
  );
}
