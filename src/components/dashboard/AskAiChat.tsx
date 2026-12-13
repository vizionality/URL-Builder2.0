"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ChevronRight, Loader2, Send, Sparkles, X } from "lucide-react";
import { api } from "@/lib/client-scope";
import { getCached, setCached } from "@/lib/response-cache";
import { formatWhen, isIsoDate } from "@/lib/dates";
import {
  cleanAnswer,
  EXPLAIN_METRICS,
  explainMetric,
  focusFor,
  formatPeriod,
  isExplainMetric,
  linkLine,
  moverLine,
  type Drivers,
  type ExplainMetricId,
  type LinkContext,
  type Period,
  type PeriodSuggestion,
} from "@/lib/explain";
import {
  answerBlocks,
  clampPeriod,
  comparedLine,
  datesInQuestion,
  explainQuestion,
  metricInQuestion,
  suggestionQuestion,
} from "@/lib/ask-question";

type Explain = { drivers: Drivers; adsLine: string | null; links: LinkContext[]; botRules: number; botFilterOn: boolean };
type Answer = {
  id: string | null;
  parentId: string | null;
  question: string | null;
  answer: string;
  metric: string;
  start: string;
  end: string;
  askedBy: string | null;
  createdAt: string;
  cached?: boolean;
  // About days GA4 was still filling in, a while ago: asking again updates it.
  stale?: boolean;
  cost?: number;
};
type Usage = { spent: number; cap: number };
type History = { configured: boolean; answers: Answer[]; usage: Usage | null };

// One question in the chat and where its answer is at. numbers: reading GA4;
// thinking: Claude has the numbers; writing: the answer is arriving.
type Turn = {
  key: string;
  question: string;
  metric: ExplainMetricId;
  period: Period;
  state: "numbers" | "thinking" | "writing" | "done" | "error";
  text: string;
  answer: Answer | null;
  numbers: Explain | null;
  error: string | null;
};

// The dates and metric the next question uses when it names none.
type Context = { metric: ExplainMetricId; period: Period; source: "dashboard" | "chat" | "picked" };

const inputClass =
  "rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";
const FAILED = "Claude couldn't answer right now. Try again shortly.";

// What was typed in each card's chat (per page, so per client), kept while the
// app is open: a click outside closes the chat, and that shouldn't lose it.
const drafts = new Map<string, string>();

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

// The dashboard filters plus `extra`, as a query string.
function query(filterQs: string, extra: Record<string, string>): string {
  const p = new URLSearchParams(filterQs);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

function explainUrl(filterQs: string, widgetId: string, metric: ExplainMetricId, p: Period): string {
  const focus = focusFor(widgetId, metric);
  return api(`/api/ga4/explain?${query(filterQs, { metric, start: p.start, end: p.end, ...(focus ? { focus } : {}) })}`);
}

// Reads a stream of JSON lines.
async function readLines(body: ReadableStream<Uint8Array>, onLine: (o: Record<string, unknown>) => void) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const take = (line: string) => {
    if (!line.trim()) return;
    try {
      onLine(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // A broken line: skip it.
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      take(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
    if (done) break;
  }
  take(buf + dec.decode());
}

function turnOf(a: Answer, today: string): Turn {
  const period = { start: a.start, end: a.end };
  return {
    key: a.id ?? a.createdAt,
    question: a.question || explainQuestion(period, today),
    metric: isExplainMetric(a.metric) ? a.metric : "views",
    period,
    state: "done",
    text: "",
    answer: a,
    numbers: null,
    error: null,
  };
}

// ---------- Where the bubble sits ----------

const EDGE = 16;
const GAP = 12;
type Place =
  | { mode: "sheet" }
  | {
      mode: "pop";
      side: "left" | "right" | "below" | "above" | "none";
      left: number;
      top: number;
      width: number;
      height: number;
      pointer: number;
      // Sized to its content yet (hidden until then).
      ready: boolean;
    };

// Next to the card's sparkle: to its right if there's room, else its left,
// else below or above it. As tall as its messages (`content`, null before
// they're measured), up to 620px. Phones get a sheet from the bottom.
function placeFor(a: DOMRect | null, vw: number, vh: number, content: number | null): Place {
  if (vw < 640) return { mode: "sheet" };
  const ready = content != null;
  const width = Math.min(384, vw - 2 * EDGE);
  const height = Math.min(620, vh - 2 * EDGE, content ?? Infinity);
  if (!a) return { mode: "pop", side: "none", left: vw - EDGE - width, top: EDGE, width, height, pointer: 0, ready };
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const midY = a.top + a.height / 2;
  const sideTop = clamp(midY - 36, EDGE, vh - EDGE - height);
  if (a.right + GAP + width <= vw - EDGE) {
    return { mode: "pop", side: "right", left: a.right + GAP, top: sideTop, width, height, pointer: midY - sideTop, ready };
  }
  if (a.left - GAP - width >= EDGE) {
    return { mode: "pop", side: "left", left: a.left - GAP - width, top: sideTop, width, height, pointer: midY - sideTop, ready };
  }
  const left = clamp(a.right - width, EDGE, vw - EDGE - width);
  const midX = a.left + a.width / 2;
  const below = vh - EDGE - (a.bottom + GAP);
  const above = a.top - GAP - EDGE;
  // Too little room either way (a short window): in the middle of the screen.
  if (Math.max(below, above) < Math.min(height, 280)) {
    return { mode: "pop", side: "none", left, top: (vh - height) / 2, width, height, pointer: 0, ready };
  }
  if (below >= Math.min(height, 360) || below >= above) {
    // Scrolled above the top of the window: stays on screen.
    const top = Math.max(EDGE, a.bottom + GAP);
    return { mode: "pop", side: "below", left, top, width, height: Math.min(height, vh - EDGE - top), pointer: midX - left, ready };
  }
  const h = Math.min(height, above);
  return { mode: "pop", side: "above", left, top: Math.min(a.top - GAP - h, vh - EDGE - h), width, height: h, pointer: midX - left, ready };
}

// The little triangle pointing at the sparkle.
function Pointer({ place }: { place: Extract<Place, { mode: "pop" }> }) {
  const along = place.side === "left" || place.side === "right" ? place.height : place.width;
  if (place.side === "none" || place.pointer < 18 || place.pointer > along - 18) return null;
  const base = "absolute h-3.5 w-3.5 rotate-45 border-zinc-200 bg-white";
  const pos: Record<string, string> = {
    right: "-left-[7px] border-b border-l",
    left: "-right-[7px] border-r border-t",
    below: "-top-[7px] border-l border-t",
    above: "-bottom-[7px] border-b border-r",
  };
  const style = place.side === "left" || place.side === "right" ? { top: place.pointer - 7 } : { left: place.pointer - 7 };
  return <span aria-hidden className={`${base} ${pos[place.side]}`} style={style} />;
}

// ---------- Pieces of the thread ----------

// "What changed" for one question: the GA4 comparison Claude read (no AI).
function Numbers({ metric, data }: { metric: ExplainMetricId; data: Explain }) {
  const d = data.drivers;
  const weekday = d.baseline.mode === "weekday";
  return (
    <div className="space-y-2 text-xs text-zinc-700">
      <p className="text-zinc-800">{d.summary}</p>
      {d.highlights.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4">
          {d.highlights.map((h) => (
            <li key={h} className="break-words">{h}</li>
          ))}
        </ul>
      )}
      {d.botNotes.length > 0 && (
        <div className="flex gap-1.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <div className="space-y-1">
            {d.botNotes.map((n) => <p key={n} className="break-words">{n}</p>)}
          </div>
        </div>
      )}
      {d.provisional && <p className="text-zinc-500">Includes yesterday or today, which GA4 may still update.</p>}
      {data.adsLine && <p>{data.adsLine}</p>}
      {[
        { title: "Social posts that went live around then", links: data.links.filter((l) => l.kind === "posted") },
        { title: "UTM links built around then", links: data.links.filter((l) => l.kind !== "posted") },
      ].map(
        (group) =>
          group.links.length > 0 && (
            <div key={group.title}>
              <p className="font-medium">{group.title}</p>
              <ul className="mt-0.5 space-y-0.5">
                {group.links.map((l) => <li key={`${l.createdAt}:${l.url}:${l.content}`} className="break-words">{linkLine(l)}</li>)}
              </ul>
            </div>
          )
      )}
      {d.breakdowns.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium text-zinc-600 hover:text-zinc-900">All breakdowns</summary>
          <div className="mt-1.5 space-y-2">
            {d.breakdowns.map((b) => (
              <div key={b.id}>
                <p className="font-semibold text-zinc-700">{b.label}</p>
                <ul className="mt-0.5 space-y-0.5">
                  {b.movers.map((mv) => (
                    <li key={mv.value} className="break-words text-zinc-600">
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
    </div>
  );
}

// The numbers behind an answer, folded away. Saved answers load them when opened.
function NumbersFold({ turn, widgetId, filterQs }: { turn: Turn; widgetId: string; filterQs: string }) {
  const [open, setOpen] = useState(false);
  const loaded = useJson<Explain>(open && !turn.numbers ? explainUrl(filterQs, widgetId, turn.metric, turn.period) : null, true);
  const data = turn.numbers ?? loaded.data;
  return (
    <details className="mt-2 border-t border-zinc-200 pt-2" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs text-zinc-600 hover:text-zinc-900 [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-1">
          <ChevronRight className={`h-3 w-3 transition-transform ${open ? "rotate-90" : ""}`} /> Numbers from GA4
        </span>
      </summary>
      <div className="mt-2">
        {loaded.loading && (
          <p className="flex items-center gap-1.5 text-xs text-zinc-500" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the numbers…
          </p>
        )}
        {loaded.error && <p className="text-xs text-red-600">{loaded.error}</p>}
        {data && <Numbers metric={turn.metric} data={data} />}
      </div>
    </details>
  );
}

// While the answer is arriving, a caret after its last word.
const caret = <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-green-600 align-middle" aria-hidden />;

function AnswerText({ text, writing }: { text: string; writing: boolean }) {
  const blocks = answerBlocks(cleanAnswer(text));
  const lastBlock = blocks.length - 1;
  return (
    <div className="space-y-1.5 break-words">
      {blocks.map((b, i) =>
        b.kind === "p" ? (
          <p key={i}>
            {b.text}
            {writing && i === lastBlock && caret}
          </p>
        ) : (
          <ul key={i} className="list-disc space-y-1 pl-4">
            {b.items.map((it, j) => (
              <li key={j}>
                {it}
                {writing && i === lastBlock && j === b.items.length - 1 && caret}
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}

// ---------- The chat ----------

// A chat bubble for one dashboard card, anchored to its sparkle button
// ([data-ask-for]). Questions name their own dates and metric ("in October",
// "leads"); the app reads GA4 for those (free) and Claude explains (one call
// per question, a saved answer to the same thing is free).
export function AskAiChat({
  widgetId,
  title,
  initialMetric,
  startDate,
  endDate,
  today,
  filterQs,
  isAdmin,
  myEmail,
  onClose,
}: {
  widgetId: string;
  title: string;
  initialMetric: ExplainMetricId;
  // The dashboard's date range and filters.
  startDate: string;
  endDate: string;
  today: string;
  filterQs: string;
  isAdmin: boolean;
  myEmail: string | null;
  onClose: () => void;
}) {
  const [place, setPlace] = useState<Place | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stick = useRef(true);
  const asking = useRef<AbortController | null>(null);

  const [turns, setTurns] = useState<Turn[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [draftKey] = useState(() => `${typeof window === "undefined" ? "" : window.location.pathname}|${widgetId}`);
  const [draft, setDraft] = useState(() => drafts.get(draftKey) ?? "");
  const [ctx, setCtx] = useState<Context>(() => ({
    metric: initialMetric,
    period: clampPeriod({ start: startDate, end: endDate }, today) ?? { start: startDate, end: endDate },
    source: "dashboard",
  }));
  const [pick, setPick] = useState<{ start: string; end: string; metric: ExplainMetricId } | null>(null);

  // Follow the sparkle as the page scrolls or the layout moves, and grow with
  // the messages.
  useEffect(() => {
    let raf = 0;
    let last = "";
    let content: number | null = null;
    const tick = () => {
      const el = document.querySelector<HTMLElement>(`[data-ask-for="${CSS.escape(widgetId)}"]`);
      const box = boxRef.current;
      const list = listRef.current;
      const messages = messagesRef.current;
      // Header and footer, plus the messages at their natural height (a 1px
      // change is rounding, not worth moving for).
      const measured = box && list && messages ? box.offsetHeight - list.clientHeight + messages.offsetHeight : null;
      if (measured == null || content == null || Math.abs(measured - content) > 1) content = measured;
      const next = placeFor(el ? el.getBoundingClientRect() : null, window.innerWidth, window.innerHeight, content);
      const sig = JSON.stringify(next);
      if (sig !== last) {
        last = sig;
        setPlace(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [widgetId]);

  // Esc or a click outside closes it (the sparkles toggle it themselves).
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t || boxRef.current?.contains(t) || t.closest("[data-ask-for]")) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Closing the chat stops reading the answer; the server still finishes and saves it.
  useEffect(() => () => asking.current?.abort(), []);

  // Ready to type once it shows (not on phones, where the keyboard would cover it).
  const shown = place?.mode === "pop" && place.ready;
  useEffect(() => {
    if (shown) inputRef.current?.focus({ preventScroll: true });
  }, [shown]);

  const suggestions = useJson<{ range: Period; suggestions: PeriodSuggestion[] }>(
    api(`/api/ga4/explain?${query(filterQs, { mode: "periods", metric: initialMetric, start: startDate, end: endDate })}`),
    true
  );
  const history = useJson<History>(api(`/api/ai/explain?${query(filterQs, { widget: widgetId })}`), false);
  // This card's earlier questions, then the ones asked since it opened.
  const thread = useMemo(() => {
    const saved = (history.data?.answers ?? []).map((a) => turnOf(a, today));
    const ids = new Set(saved.map((t) => t.answer?.id));
    return [...saved, ...turns.filter((t) => !t.answer?.id || !ids.has(t.answer.id))];
  }, [history.data, turns, today]);
  // A typed question follows on from the last answer in the chat.
  const lastAnswer = useMemo(() => [...thread].reverse().find((t) => t.state === "done" && t.answer?.id) ?? null, [thread]);
  const shownUsage = usage ?? history.data?.usage ?? null;
  const configured = history.data?.configured !== false && !history.error;
  const busy = turns.some((t) => t.state !== "done" && t.state !== "error");

  // Keep the newest message in view unless the person scrolled up to read.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [thread, suggestions.data, place]);

  // What the next question will use: what it names, else what the chat was
  // last about (this visit or before), else the dashboard's dates.
  const base: Context =
    ctx.source === "dashboard" && lastAnswer ? { metric: lastAnswer.metric, period: lastAnswer.period, source: "chat" } : ctx;
  const named = useMemo(() => ({ period: datesInQuestion(draft, today), metric: metricInQuestion(draft) }), [draft, today]);
  const nextPeriod = named.period ?? base.period;
  const nextMetric = named.metric ?? base.metric;
  const source = named.period
    ? "from your question"
    : base.source === "dashboard"
      ? "the dashboard's dates"
      : base.source === "picked"
        ? "you picked"
        : "as before";

  function update(key: string, f: (t: Turn) => Partial<Turn>) {
    setTurns((ts) => ts.map((t) => (t.key === key ? { ...t, ...f(t) } : t)));
  }

  async function ask(o: { question: string; metric: ExplainMetricId; period: Period; explain: boolean }) {
    if (busy) return;
    const key = `q${Date.now()}`;
    const parentId = o.explain ? null : (lastAnswer?.answer?.id ?? null);
    stick.current = true;
    setTurns((ts) => [...ts, { key, question: o.question, metric: o.metric, period: o.period, state: "numbers", text: "", answer: null, numbers: null, error: null }]);
    setCtx({ metric: o.metric, period: o.period, source: "chat" });
    const ac = new AbortController();
    asking.current = ac;
    let ended = false;
    try {
      const r = await fetch(api("/api/ai/explain"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({
          widgetId,
          metric: o.metric,
          start: o.period.start,
          end: o.period.end,
          filters: filterQs,
          focus: focusFor(widgetId, o.metric),
          ...(o.explain ? { explain: true, label: o.question } : { question: o.question, ...(parentId ? { parentId } : {}) }),
        }),
      });
      if (!r.ok || !r.body) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || FAILED);
      }
      await readLines(r.body, (line) => {
        if (line.type === "numbers") {
          const numbers = line.explain as Explain;
          setCached(explainUrl(filterQs, widgetId, o.metric, o.period), numbers);
          update(key, () => ({ numbers, state: "thinking" }));
        } else if (line.type === "text" && typeof line.text === "string") {
          const piece = line.text;
          update(key, (t) => ({ text: t.text + piece, state: "writing" }));
        } else if (line.type === "done") {
          ended = true;
          update(key, () => ({ answer: line.answer as Answer, state: "done" }));
          if (line.usage) setUsage(line.usage as Usage);
        } else if (line.type === "error") {
          ended = true;
          update(key, () => ({ state: "error", text: "", error: typeof line.error === "string" ? line.error : FAILED }));
        }
      });
      if (!ended) update(key, () => ({ state: "error", text: "", error: "The answer was cut off. Try again." }));
    } catch (e) {
      if (ac.signal.aborted) return;
      update(key, () => ({ state: "error", text: "", error: e instanceof Error ? e.message : FAILED }));
      // A typed question goes back in the box to try again.
      if (!o.explain && !drafts.get(draftKey)) {
        setDraft(o.question);
        drafts.set(draftKey, o.question);
      }
    }
  }

  function send() {
    const q = draft.trim();
    if (!q || busy || !configured) return;
    ask({ question: q, metric: nextMetric, period: clampPeriod(nextPeriod, today) ?? nextPeriod, explain: false });
    setDraft("");
    drafts.delete(draftKey);
  }

  function askSuggestion(s: PeriodSuggestion) {
    ask({ question: suggestionQuestion(s, today), metric: initialMetric, period: s.period, explain: true });
  }

  const pickOk = pick != null && isIsoDate(pick.start) && isIsoDate(pick.end) && pick.start <= pick.end && pick.start <= today;
  const metricLabel = explainMetric(initialMetric).noun.toLowerCase();

  if (!place) return null;
  const sheet = place.mode === "sheet";
  const box = (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={`Ask AI about ${title}`}
      className={`fixed z-50 flex flex-col border border-zinc-200 bg-white text-sm text-zinc-900 shadow-2xl ${
        sheet ? "inset-x-0 bottom-0 max-h-[85dvh] rounded-t-2xl" : "rounded-2xl"
      }`}
      style={
        sheet
          ? undefined
          : { left: place.left, top: place.top, width: place.width, height: place.height, visibility: place.ready ? undefined : "hidden" }
      }
    >
      {!sheet && <Pointer place={place} />}
      <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3">
        <div className="flex min-w-0 gap-2">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Ask AI</h2>
            <p className="truncate text-xs text-zinc-500">{title}</p>
            {isAdmin && shownUsage && (
              <p className="text-[11px] text-zinc-400" title="Only admins see this">
                AI this month: ${shownUsage.spent.toFixed(2)} of ${shownUsage.cap.toFixed(2)}
              </p>
            )}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-auto overflow-y-auto"
      >
        <div ref={messagesRef} className="flex flex-col gap-2.5 px-3.5 py-3.5 text-[13.5px] leading-snug">
          <div className="max-w-[92%] self-start rounded-2xl rounded-tl-md bg-zinc-100 px-3 py-2">
            Ask me about {metricLabel}. I check your GA4 numbers first, so answers stick to your data.
          </div>
          {suggestions.loading && (
            <p className="flex items-center gap-1.5 text-xs text-zinc-500" role="status">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Looking for spikes and drops…
            </p>
          )}
          {suggestions.data && suggestions.data.suggestions.length > 0 && (
            <div className="flex flex-col items-start gap-1.5" aria-label="Suggested questions">
              {suggestions.data.suggestions.map((s) => (
                <button
                  key={`${s.kind}:${s.period.start}:${s.period.end}`}
                  type="button"
                  disabled={busy || !configured}
                  onClick={() => askSuggestion(s)}
                  className="rounded-full border border-green-200 bg-green-50 px-3 py-1 text-left text-xs font-medium text-green-800 hover:border-green-300 hover:bg-green-100 disabled:opacity-50"
                >
                  {suggestionQuestion(s, today)}
                </button>
              ))}
            </div>
          )}
          {history.loading && <p className="text-xs text-zinc-400">Loading earlier questions…</p>}

          {thread.map((t) => (
            <div key={t.key} className="flex flex-col gap-1">
              <div className="max-w-[88%] self-end whitespace-pre-line break-words rounded-2xl rounded-tr-md bg-green-600 px-3 py-2 text-white">
                {t.question}
              </div>
              <p className="self-end text-[11px] text-zinc-500">
                {comparedLine(t.period, today)}
                {t.metric !== initialMetric ? ` · ${explainMetric(t.metric).label}` : ""}
              </p>
              {t.state === "error" ? (
                <p className="max-w-[92%] self-start rounded-2xl rounded-tl-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                  {t.error}
                </p>
              ) : (
                <div className="mt-1 max-w-[92%] self-start rounded-2xl rounded-tl-md border border-green-200 bg-white px-3 py-2">
                  {t.state === "numbers" || t.state === "thinking" ? (
                    <p className="flex items-center gap-1.5 text-zinc-500" role="status">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t.state === "numbers" ? "Checking GA4…" : "Thinking…"}
                    </p>
                  ) : (
                    <AnswerText text={t.answer?.answer ?? t.text} writing={t.state === "writing"} />
                  )}
                  {(t.state === "done" || t.numbers) && <NumbersFold turn={t} widgetId={widgetId} filterQs={filterQs} />}
                  {t.answer && (
                    <p className="mt-1.5 text-[11px] text-zinc-500">
                      {[
                        t.answer.askedBy ? `Asked by ${myEmail && t.answer.askedBy === myEmail ? "you" : t.answer.askedBy}` : null,
                        formatWhen(t.answer.createdAt),
                        t.answer.cached ? "Saved answer" : null,
                        t.answer.stale ? "GA4 may have updated these days since" : null,
                        isAdmin && t.answer.cost != null && !t.answer.cached ? `$${t.answer.cost.toFixed(3)}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
          {thread.some((t) => t.state === "done") && (
            <p className="text-[11px] text-zinc-400">AI summary of your GA4 data. Check the numbers before sharing.</p>
          )}
        </div>
      </div>

      <div className="border-t border-zinc-200 px-3 pb-3 pt-2.5">
        {!configured ? (
          <p className="text-xs text-zinc-500">
            {history.error
              ? history.error
              : isAdmin
                ? "AI answers aren't set up yet. Add ANTHROPIC_API_KEY to the server's environment."
                : "AI answers aren't set up yet. Ask an admin."}
          </p>
        ) : (
          <>
            {pick ? (
              <div className="mb-2 flex flex-wrap items-end gap-2 text-xs text-zinc-600">
                <label>
                  From
                  <input
                    type="date"
                    value={pick.start}
                    max={pick.end}
                    onChange={(e) => setPick({ ...pick, start: e.target.value })}
                    className={`${inputClass} mt-0.5 block`}
                  />
                </label>
                <label>
                  To
                  <input
                    type="date"
                    value={pick.end}
                    min={pick.start}
                    max={today}
                    onChange={(e) => setPick({ ...pick, end: e.target.value })}
                    className={`${inputClass} mt-0.5 block`}
                  />
                </label>
                <label>
                  Metric
                  <select
                    value={pick.metric}
                    onChange={(e) => setPick({ ...pick, metric: e.target.value as ExplainMetricId })}
                    className={`${inputClass} mt-0.5 block`}
                  >
                    {EXPLAIN_METRICS.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </label>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={!pickOk}
                    onClick={() => {
                      const period = clampPeriod({ start: pick.start, end: pick.end }, today);
                      if (period) setCtx({ metric: pick.metric, period, source: "picked" });
                      setPick(null);
                    }}
                    className="rounded-md bg-green-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-40"
                  >
                    Use
                  </button>
                  <button
                    type="button"
                    onClick={() => setPick(null)}
                    className="rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <p className="mb-1.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-zinc-500" aria-live="polite">
                <span>Dates:</span>
                <span className="font-semibold text-zinc-700">{formatPeriod(nextPeriod, today)}</span>
                <span>({source})</span>
                {nextMetric !== initialMetric && <span className="font-semibold text-zinc-700">· {explainMetric(nextMetric).label}</span>}
                <button
                  type="button"
                  onClick={() => setPick({ ...nextPeriod, metric: nextMetric })}
                  className="font-medium text-green-700 underline hover:text-green-800"
                >
                  Change
                </button>
              </p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              className="flex gap-2"
            >
              <input
                ref={inputRef}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  drafts.set(draftKey, e.target.value);
                }}
                maxLength={500}
                placeholder={thread.length ? 'Ask a follow-up, e.g. "Did leads go up too?"' : `Ask about ${metricLabel}…`}
                aria-label="Question for the AI"
                className={`${inputClass} min-w-0 flex-1 py-2`}
              />
              <button
                type="submit"
                disabled={busy || !draft.trim()}
                aria-label="Send"
                className="inline-flex w-10 items-center justify-center rounded-md bg-green-600 text-white hover:bg-green-700 disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );

  return createPortal(
    sheet ? (
      <>
        <div className="fixed inset-0 z-40 bg-black/20" aria-hidden />
        {box}
      </>
    ) : (
      box
    ),
    document.body
  );
}
