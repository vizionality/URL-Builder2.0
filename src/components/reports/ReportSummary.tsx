"use client";

// The summary at the top of a monthly report. Claude writes it from the
// report's numbers (POST /api/reports/summary, streamed as JSON lines), or a
// person writes or edits it. Saved per client and month; analysts and admins
// change it, everyone who can see the client reads it. Keyed by client and
// month by the page, so switching months starts fresh. In print only the
// saved text shows (PrintedSummary), without the controls or who wrote it.
import { useEffect, useRef, useState } from "react";
import { Loader2, Pencil, Sparkles, Trash2 } from "lucide-react";
import { Card } from "@/components/Card";
import { CopyButton, primaryButton, secondaryButton, sendJson } from "@/components/content/ui";
import { answerBlocks } from "@/lib/ask-question";
import { api } from "@/lib/client-scope";
import { SUMMARY_MAX, type SavedSummary } from "@/lib/client-report";
import { formatWhen } from "@/lib/dates";
import { cleanAnswer } from "@/lib/explain";
import { dayLabel, monthLabel } from "@/lib/goals";
import { readJsonLines } from "@/lib/ndjson";
import { hasRole, useMe } from "@/lib/use-me";

type Usage = { spent: number; cap: number };
type Loaded = { configured: boolean; summary: SavedSummary | null; usage: Usage | null };
type Busy = null | "write" | "save" | "remove";

const smallButton =
  "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const money = (n: number) => `$${n.toFixed(2)}`;
const summaryUrl = (month: string) => api(`/api/reports/summary?month=${month}`);

async function fetchSummary(month: string, signal?: AbortSignal): Promise<Loaded> {
  const r = await fetch(summaryUrl(month), { signal });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load the summary.");
  return d as Loaded;
}

// Paragraphs and "- " lists; a "Next steps:" line leads with its label.
export function SummaryText({ text, writing = false }: { text: string; writing?: boolean }) {
  const blocks = answerBlocks(cleanAnswer(text));
  const caret = <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-green-600" aria-hidden />;
  return (
    <div className="space-y-3 text-sm leading-relaxed text-zinc-800">
      {blocks.map((b, i) => {
        const last = i === blocks.length - 1;
        if (b.kind === "list") {
          return (
            <ul key={i} className="list-disc space-y-1.5 pl-5 marker:text-zinc-400">
              {b.items.map((item, j) => (
                <li key={j}>
                  {item}
                  {writing && last && j === b.items.length - 1 && caret}
                </li>
              ))}
            </ul>
          );
        }
        const next = /^next steps:\s*/i.exec(b.text);
        return (
          <p key={i}>
            {next ? (
              <>
                <span className="font-semibold text-zinc-900">Next steps:</span> {b.text.slice(next[0].length)}
              </>
            ) : (
              b.text
            )}
            {writing && last && caret}
          </p>
        );
      })}
      {writing && !blocks.length && <p className="text-zinc-400">{caret}</p>}
    </div>
  );
}

// The summary as it prints: the text under a heading, nothing else.
export function PrintedSummary({ text }: { text: string }) {
  return (
    <section className="hidden print:block">
      <h2 className="mb-2 text-lg font-semibold text-zinc-900 print:break-after-avoid">Summary</h2>
      <SummaryText text={text} />
    </section>
  );
}

// Who wrote it and from which data.
function byline(s: SavedSummary): string {
  const parts: string[] = [];
  if (s.generatedAt) {
    parts.push(`Written by VizionIQ on ${formatWhen(s.generatedAt)}${s.dataThrough ? ` from data through ${dayLabel(s.dataThrough)}` : ""}`);
    if (s.editedAt) parts.push(`edited${s.editedBy ? ` by ${s.editedBy}` : ""} on ${formatWhen(s.editedAt)}`);
  } else {
    parts.push(`Written${s.editedBy ? ` by ${s.editedBy}` : ""} on ${formatWhen(s.editedAt ?? s.updatedAt)}`);
  }
  return `${parts.join(", ")}.`;
}

export function ReportSummary({ month, reportEnd }: { month: string; reportEnd: string | null }) {
  const me = useMe();
  const canEdit = hasRole(me, "analyst");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<Busy>(null);
  // Claude's text so far while it writes.
  const [streamed, setStreamed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The editor's text; null while not editing.
  const [draft, setDraft] = useState<string | null>(null);
  // Set when a save found someone else's version (null: they removed it).
  const [theirs, setTheirs] = useState<SavedSummary | null | undefined>(undefined);
  const writing = useRef<AbortController | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    fetchSummary(month, ac.signal)
      .then((d) => {
        setLoaded(d);
        setLoadError(null);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setLoadError(e instanceof Error && e.message ? e.message : "Couldn't load the summary.");
      });
    return () => ac.abort();
  }, [month, reload]);

  // Leaving the page stops reading Claude's text; the server still finishes and saves it.
  useEffect(() => () => writing.current?.abort(), []);

  const saved = loaded?.summary ?? null;
  const setSaved = (s: SavedSummary | null) => setLoaded((l) => (l ? { ...l, summary: s } : l));
  const overBudget = !!loaded?.usage && loaded.usage.spent >= loaded.usage.cap;
  const canWrite = canEdit && !!loaded?.configured && !overBudget;

  async function write() {
    if (saved?.editedAt && !window.confirm("VizionIQ's new summary replaces the edited one. Write a new one?")) return;
    const ac = new AbortController();
    writing.current = ac;
    setBusy("write");
    setError(null);
    setStreamed("");
    let ended = false;
    try {
      const r = await fetch(api("/api/reports/summary"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ month, expectedUpdatedAt: saved?.updatedAt ?? null }),
        signal: ac.signal,
      });
      if (!r.ok || !r.body) {
        const d = await r.json().catch(() => ({}));
        if (r.status === 409 && "summary" in d) setSaved((d.summary ?? null) as SavedSummary | null);
        setError(typeof d.error === "string" ? d.error : "VizionIQ couldn't write the summary. Try again.");
        return;
      }
      await readJsonLines(r.body, (o) => {
        if (o.type === "text" && typeof o.text === "string") {
          const piece = o.text;
          setStreamed((t) => (t ?? "") + piece);
        } else if (o.type === "done") {
          ended = true;
          setLoaded((l) => (l ? { ...l, summary: o.summary as SavedSummary, usage: (o.usage as Usage | null) ?? l.usage } : l));
        } else if (o.type === "error") {
          ended = true;
          setError(typeof o.error === "string" ? o.error : "VizionIQ couldn't write the summary. Try again.");
          if (o.code === "conflict") fetchSummary(month).then(setLoaded, () => {});
        }
      });
      if (!ended) setError("The summary stopped part way. Reload the page in a minute: it may still have saved.");
    } catch {
      if (!ac.signal.aborted) setError("Couldn't reach the app. Try again.");
    } finally {
      if (writing.current === ac) writing.current = null;
      setBusy(null);
      setStreamed(null);
    }
  }

  async function save() {
    if (draft === null) return;
    setBusy("save");
    setError(null);
    const r = await sendJson("PATCH", "/api/reports/summary", { month, summary: draft, expectedUpdatedAt: saved?.updatedAt ?? null });
    setBusy(null);
    if (r.ok) {
      setSaved(r.data.summary as SavedSummary);
      setDraft(null);
      setTheirs(undefined);
      return;
    }
    // Someone saved since: show theirs under the editor (save again to replace it).
    if (r.status === 409 && "summary" in r.data) {
      const t = (r.data.summary ?? null) as SavedSummary | null;
      setSaved(t);
      setTheirs(t);
      return;
    }
    setError(r.error);
  }

  async function remove() {
    if (!saved || !window.confirm("Remove this month's summary? The report's numbers stay.")) return;
    setBusy("remove");
    setError(null);
    const r = await sendJson("DELETE", "/api/reports/summary", { month, expectedUpdatedAt: saved.updatedAt });
    setBusy(null);
    if (r.ok) return setSaved(null);
    if (r.status === 409 && "summary" in r.data) setSaved((r.data.summary ?? null) as SavedSummary | null);
    setError(r.error);
  }

  function edit(text: string) {
    setDraft(text);
    setTheirs(undefined);
    setError(null);
  }

  function cancel() {
    setDraft(null);
    setTheirs(undefined);
    setError(null);
  }

  const stale = saved?.dataThrough && reportEnd && saved.dataThrough < reportEnd ? saved.dataThrough : null;
  const name = monthLabel(month).split(" ")[0];

  let body: React.ReactNode;
  if (!loaded) {
    body = loadError ? (
      <div className="flex flex-wrap items-center gap-3">
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{loadError}</p>
        <button type="button" onClick={() => setReload((n) => n + 1)} className={smallButton}>
          Try again
        </button>
      </div>
    ) : (
      <div className="flex items-center gap-2 py-4 text-zinc-400">
        <Loader2 size={16} className="animate-spin" />
        <span className="text-sm">Loading the summary…</span>
      </div>
    );
  } else if (draft !== null) {
    body = (
      <div>
        <label htmlFor="report-summary" className="sr-only">
          Summary
        </label>
        <textarea
          id="report-summary"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={SUMMARY_MAX}
          rows={12}
          autoFocus
          className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none"
          placeholder={`How ${name} went, in a few sentences. Start a line with "- " for a list.`}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={save} disabled={busy !== null || !draft.trim()} className={primaryButton}>
            {busy === "save" && <Loader2 size={14} className="animate-spin" />}
            Save summary
          </button>
          <button type="button" onClick={cancel} disabled={busy !== null} className={secondaryButton}>
            Cancel
          </button>
          <span className="ml-auto text-xs tabular-nums text-zinc-400">
            {draft.length.toLocaleString("en-US")} / {SUMMARY_MAX.toLocaleString("en-US")}
          </span>
        </div>
        {theirs !== undefined && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4" role="alert">
            <p className="text-sm font-medium text-amber-900">
              {theirs
                ? "Someone saved a different summary since you opened this one. Save again to replace it with yours, or cancel to keep theirs."
                : "Someone removed this month's summary since you opened it. Save to keep yours, or cancel."}
            </p>
            {theirs && (
              <>
                <p className="mt-1 text-xs text-amber-800">{`Theirs: ${byline(theirs)}`}</p>
                <div className="mt-3 rounded-md border border-amber-100 bg-white p-3">
                  <SummaryText text={theirs.summary} />
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  } else if (streamed !== null) {
    body = streamed ? (
      <SummaryText text={streamed} writing />
    ) : (
      <div className="flex items-center gap-2 py-4 text-zinc-500">
        <Loader2 size={16} className="animate-spin" />
        <span className="text-sm">VizionIQ is reading the month&apos;s numbers…</span>
      </div>
    );
  } else if (saved) {
    body = (
      <>
        <SummaryText text={saved.summary} />
        <p className="mt-4 text-xs text-zinc-400">{byline(saved)}</p>
        {stale && (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Written from data through {dayLabel(stale)}, and the report now runs through {dayLabel(reportEnd!)}.
            {canWrite ? " Write a new one to include the days since." : ""}
          </p>
        )}
      </>
    );
  } else {
    body = (
      <p className="text-sm text-zinc-500">
        {canEdit
          ? `No summary for ${name} yet. VizionIQ can write one from this report's numbers in under a minute, and you can edit it before you send it. Or write your own.`
          : `No summary for ${name} yet.`}
      </p>
    );
  }

  const idle = busy === null && draft === null && !!loaded;
  return (
    <>
      <div className="print:hidden">
        <Card>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-900">
                <Sparkles size={16} className="text-green-600" aria-hidden />
                Summary
              </h2>
              <p className="mt-1 text-sm text-zinc-500">What changed this month and why, in plain words for the client.</p>
            </div>
            {idle && (
              <div className="flex flex-wrap items-center gap-2">
                {saved && <CopyButton text={cleanAnswer(saved.summary)} label="Copy the summary" />}
                {canEdit && saved && (
                  <button type="button" onClick={() => edit(saved.summary)} className={smallButton}>
                    <Pencil size={13} aria-hidden />
                    Edit
                  </button>
                )}
                {canEdit && saved && (
                  <button type="button" onClick={remove} className={smallButton} aria-label="Remove the summary">
                    <Trash2 size={13} aria-hidden />
                    Remove
                  </button>
                )}
              </div>
            )}
          </div>

          {body}

          {idle && canEdit && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {loaded.configured && (
                <button type="button" onClick={write} disabled={!canWrite} className={saved ? secondaryButton : primaryButton}>
                  <Sparkles size={14} aria-hidden />
                  {saved ? "Write a new one with VizionIQ" : "Write with VizionIQ"}
                </button>
              )}
              {!saved && (
                <button type="button" onClick={() => edit("")} className={secondaryButton}>
                  <Pencil size={14} aria-hidden />
                  Write your own
                </button>
              )}
            </div>
          )}
          {busy === "remove" && (
            <p className="mt-3 flex items-center gap-2 text-sm text-zinc-500">
              <Loader2 size={14} className="animate-spin" /> Removing…
            </p>
          )}

          {error && (
            <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          {loaded && !loaded.configured && canEdit && (
            <p className="mt-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              VizionIQ summaries aren&apos;t set up on the server yet. An admin needs to add ANTHROPIC_API_KEY. You can still write your own.
            </p>
          )}
          {loaded?.usage && (
            <p className={`mt-4 text-xs ${overBudget ? "text-red-700" : "text-zinc-500"}`}>
              AI this month: {money(loaded.usage.spent)} of {money(loaded.usage.cap)}, shared with Ask AI, Content and Campaign Creator.
              {overBudget ? " The budget is used up until the 1st." : ""}
            </p>
          )}
        </Card>
      </div>
      {saved && <PrintedSummary text={saved.summary} />}
    </>
  );
}
