"use client";

import { useState } from "react";
import { Loader2, MessageCircleQuestion } from "lucide-react";
import { api } from "@/lib/client-scope";

// "Find customer questions": Google's "People also ask" questions and related
// searches for the topic, ticked ones added to the field Claude reads.
export function CustomerQuestions({ topic, onAdd }: { topic: string; onAdd: (questions: string[], searches: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<{ questions: string[]; searches: string[] } | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const term = topic.replace(/\s+/g, " ").trim().slice(0, 120);

  async function find() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(api(`/api/questions?q=${encodeURIComponent(term)}`));
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "The search failed.");
      setFound(d);
      setTicked([...(d.questions ?? []), ...(d.searches ?? [])]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The search failed.");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (s: string) => setTicked((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  const box = (s: string) => (
    <label key={s} className="flex items-start gap-2 text-sm text-zinc-700">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-green-600" checked={ticked.includes(s)} onChange={() => toggle(s)} />
      <span>{s}</span>
    </label>
  );

  return (
    <div className="mt-1.5 text-sm">
      <button
        type="button"
        onClick={find}
        disabled={busy || term.length < 3}
        title={term.length < 3 ? "Type a topic first" : undefined}
        className="inline-flex items-center gap-1.5 font-medium text-green-700 hover:underline disabled:text-zinc-400 disabled:no-underline"
      >
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <MessageCircleQuestion size={14} aria-hidden />}
        Find customer questions
      </button>
      {error && <p className="mt-1 text-rose-700">{error}</p>}
      {found && (
        <div className="mt-2 space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
          {found.questions.length === 0 && found.searches.length === 0 && <p className="text-zinc-500">Google showed no questions for this topic.</p>}
          {found.questions.length > 0 && <p className="text-xs font-medium text-zinc-500">People also ask</p>}
          {found.questions.map(box)}
          {found.searches.length > 0 && <p className="pt-1 text-xs font-medium text-zinc-500">Related searches</p>}
          {found.searches.map(box)}
          {(found.questions.length > 0 || found.searches.length > 0) && (
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                disabled={!ticked.length}
                onClick={() => {
                  onAdd(found.questions.filter((q) => ticked.includes(q)), found.searches.filter((q) => ticked.includes(q)));
                  setFound(null);
                }}
                className="rounded-md bg-green-600 px-3 py-1 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
              >
                Add {ticked.length} for VizionIQ
              </button>
              <button type="button" onClick={() => setFound(null)} className="text-zinc-500 hover:underline">Cancel</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
