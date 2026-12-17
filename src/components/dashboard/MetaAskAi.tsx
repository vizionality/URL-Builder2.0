"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronRight, Loader2, Send, Sparkles, X } from "lucide-react";
import { api } from "@/lib/client-scope";
import { readJsonLines } from "@/lib/ndjson";
import { useEscape } from "@/lib/use-escape";
import { metaMetricInfo, type MetaMetricId } from "@/lib/meta-report";
import { metaSuggestions } from "@/lib/meta-explain";

export type MetaAsk = { metric: MetaMetricId; start: string; end: string; account: string | null; currency: string | null };

type Turn = { question: string; answer: string; data: string | null; error: string | null; done: boolean; cost?: number };

// The sparkle button on a Meta Ads card.
export function AskButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Ask AI about ${label}`}
      title="Ask AI"
      className="rounded-md p-1 text-zinc-400 hover:bg-green-50 hover:text-green-700"
    >
      <Sparkles size={14} />
    </button>
  );
}

// Ask AI about one Meta Ads card: a panel on the right (a sheet on phones).
// The app gathers the numbers; Claude explains them. Answers aren't saved:
// closing the panel ends the chat.
export function MetaAskAi({ ask, isAdmin, onClose }: { ask: MetaAsk; isAdmin: boolean; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<{ spent: number; cap: number } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  // A block, not an arrow's value: newer browsers return a promise from
  // scrollIntoView, which React would take for a cleanup function.
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [turns]);
  const label = metaMetricInfo(ask.metric).label;

  async function send(question: string | null, shown: string) {
    if (busy) return;
    setBusy(true);
    const earlier = [...turns].reverse().find((t) => t.done && t.answer)?.answer ?? null;
    setTurns((ts) => [...ts, { question: shown, answer: "", data: null, error: null, done: false }]);
    const patch = (p: Partial<Turn>) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? { ...t, ...p } : t)));
    try {
      const r = await fetch(api("/api/ai/meta"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...ask, question, earlier: question ? earlier : null }),
      });
      if (!r.ok || !r.body) {
        const d = await r.json().catch(() => ({}));
        patch({ error: typeof d.error === "string" ? d.error : "Couldn't ask.", done: true });
        return;
      }
      let text = "";
      await readJsonLines(r.body, (o) => {
        if (o.type === "text" && typeof o.text === "string") {
          text += o.text;
          patch({ answer: text });
        } else if (o.type === "done") {
          patch({ answer: typeof o.answer === "string" ? o.answer : text, data: typeof o.data === "string" ? o.data : null, done: true, cost: typeof o.cost === "number" ? o.cost : undefined });
          if (o.usage && typeof o.usage === "object") setUsage(o.usage as { spent: number; cap: number });
        } else if (o.type === "error") {
          patch({ error: typeof o.error === "string" ? o.error : "Couldn't answer.", done: true });
        }
      });
      patch({ done: true });
    } catch {
      patch({ error: "Couldn't reach the server. Try again.", done: true });
    } finally {
      setBusy(false);
    }
  }

  const suggestions = metaSuggestions(ask.metric);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/20 sm:items-stretch" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Ask AI about ${label}`}
        className="flex max-h-[85vh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:max-h-none sm:w-[420px] sm:rounded-none sm:rounded-l-2xl"
      >
        <div className="flex items-start gap-2 border-b border-zinc-100 px-4 py-3">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-zinc-900">Ask AI about {label}</p>
            <p className="text-xs text-zinc-500">
              {ask.start} to {ask.end}, against the same number of days before
              {isAdmin && usage ? ` · $${usage.spent.toFixed(2)} of $${usage.cap.toFixed(2)} this month` : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-zinc-400 hover:bg-zinc-100">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
          {turns.length === 0 && (
            <div className="space-y-2">
              <p className="text-sm text-zinc-600">The app gathers the synced Meta numbers (campaigns, placements, ages and regions) and VizionIQ explains them.</p>
              {suggestions.map((s, i) => (
                <button
                  key={s}
                  type="button"
                  disabled={busy}
                  onClick={() => send(i === 0 ? null : s, s)}
                  className="flex w-full items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-left text-sm text-zinc-700 hover:border-green-300 hover:bg-green-50/40"
                >
                  <ChevronRight size={14} className="shrink-0 text-green-600" />
                  {s}
                </button>
              ))}
            </div>
          )}
          {turns.map((t, i) => (
            <div key={i} className="space-y-1.5">
              <p className="ml-8 rounded-lg bg-green-50 px-3 py-2 text-sm text-zinc-800">{t.question}</p>
              {t.error ? (
                <p className="flex items-start gap-2 text-sm text-red-700">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {t.error}
                </p>
              ) : t.answer ? (
                <p className="whitespace-pre-wrap text-sm text-zinc-700">{t.answer}</p>
              ) : (
                <p className="flex items-center gap-2 text-sm text-zinc-400">
                  <Loader2 size={14} className="animate-spin" /> Gathering the numbers…
                </p>
              )}
              {t.done && t.data && (
                <details className="text-xs text-zinc-500">
                  <summary className="cursor-pointer select-none">Numbers from Meta{isAdmin && t.cost !== undefined ? ` · cost $${t.cost.toFixed(3)}` : ""}</summary>
                  <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-zinc-50 p-2 font-sans">{t.data}</pre>
                </details>
              )}
            </div>
          ))}
          <div ref={bottom} />
        </div>
        <form
          className="flex items-center gap-2 border-t border-zinc-100 px-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            const q = draft.trim();
            if (!q) return;
            setDraft("");
            send(q, q);
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 500))}
            placeholder={`Ask about ${label.toLowerCase()}…`}
            className="min-w-0 flex-1 rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-green-500 focus:outline-none"
            aria-label="Your question"
          />
          <button type="submit" disabled={busy || !draft.trim()} aria-label="Ask" className="rounded-lg bg-green-600 p-2 text-white hover:bg-green-700 disabled:opacity-50">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        </form>
      </div>
    </div>
  );
}
