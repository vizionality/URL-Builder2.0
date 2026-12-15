"use client";

// The client's side of a campaign plan's review (/review/<token>: public, no
// account). The latest version the team sent, what changed in it, comments on
// the whole plan or any part or line (with new wording for a line), replies,
// and Approve or Ask for changes under the client's name. It calls only the
// routes under /api/review with the link's token, never the app's own routes.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Lock, MessageSquarePlus, Printer } from "lucide-react";
import { PlanDocument, type PlanActions, type PlanNotes } from "@/components/campaign-plans/PlanDocument";
import { PickViewsProvider } from "@/components/campaign-plans/PickImages";
import { DiffView, NoteMarker, ThreadView } from "@/components/campaign-plans/ReviewParts";
import { CharCounter, Sheet, inputClass, labelClass, primaryButton, secondaryButton, smallButton, textareaClass } from "@/components/campaign-plans/ui";
import { indexIssues } from "@/lib/campaign-plan-checks";
import {
  COMMENT_CHARS,
  LINK_PASSWORD_MAX,
  NAME_CHARS,
  NOTE_CHARS,
  SUGGESTION_CHARS,
  changeCount,
  decisionNeedsNote,
  isOpen,
  locateTarget,
  threadsOf,
  type Decision,
  type Located,
  type ReviewComment,
  type Thread,
} from "@/lib/campaign-plan-review";
import { charCount, parseKeyword } from "@/lib/campaign-plans";
import { planPrintTitle } from "@/lib/campaign-plan-text";
import { formatWhen, localToday } from "@/lib/dates";
import { useInBrowser } from "@/lib/use-in-browser";
import { usePrintTitle } from "@/lib/use-print-title";
import type { ReviewPage } from "@/lib/plan-review-access";

// ---------- Requests ----------

type Answer = { ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string; data: Record<string, unknown> };

// Plain JSON to the review routes (never api(), which is for the signed-in app).
async function post(path: string, body: Record<string, unknown>): Promise<Answer> {
  try {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d: unknown = await r.json().catch(() => ({}));
    const data = d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : {};
    if (!r.ok) return { ok: false, status: r.status, error: typeof data.error === "string" ? data.error : "Something went wrong. Try again.", data };
    return { ok: true, data };
  } catch {
    return { ok: false, status: 0, error: "Couldn't reach the server. Check your connection and try again.", data: {} };
  }
}

const isComment = (v: unknown): v is ReviewComment => typeof v === "object" && v !== null && typeof (v as ReviewComment).id === "string" && "target" in v;
const isReviewPage = (v: unknown): v is ReviewPage => typeof v === "object" && v !== null && "plan" in v && Array.isArray((v as ReviewPage).comments);

// The reader's name, kept in this browser so they type it once.
const NAME_KEY = "planReviewName";

function storedName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function keepName(name: string): void {
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    // A private window can refuse: the name is asked for again next time.
  }
}

// Comments added or changed (a reply reopens its thread) into the list.
function upsert(list: ReviewComment[], changed: ReviewComment[]): ReviewComment[] {
  const byId = new Map(changed.map((c) => [c.id, c]));
  const known = new Set(list.map((c) => c.id));
  return [...list.map((c) => byId.get(c.id) ?? c), ...changed.filter((c) => !known.has(c.id))];
}

// Open comments first, then the resolved ones.
const openFirst = (list: Thread[]) => [...list.filter(isOpen), ...list.filter((t) => !isOpen(t))];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const noop = () => {};
const READ_ONLY: PlanActions = {
  canEdit: false,
  busy: false,
  editDetails: noop,
  addCampaign: noop,
  editCampaign: noop,
  moveCampaign: noop,
  duplicateCampaign: noop,
  removeCampaign: noop,
  addGroup: noop,
  editGroup: noop,
  moveGroup: noop,
  duplicateGroup: noop,
  removeGroup: noop,
};
const NO_ISSUES = indexIssues([]);

// What the comment boxes need from the page.
type Ctx = {
  token: string;
  version: number;
  name: string;
  onName: (name: string) => void;
  onComments: (list: ReviewComment[]) => void;
  // The link's password changed: the page asks for it again.
  onLocked: () => void;
  // A newer version was sent since the page loaded.
  onStale: (message: string) => void;
};

const card = "rounded-xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5";

// ---------- Comment boxes ----------

// The writer's name: asked for once, then shown with Change.
function NameField({ id, name, onName }: { id: string; name: string; onName: (name: string) => void }) {
  const [editing, setEditing] = useState(name.trim() === "");
  if (!editing) {
    return (
      <p className="text-xs text-zinc-500">
        {"As "}
        <span className="font-medium text-zinc-800">{name}</span>
        {". "}
        <button type="button" onClick={() => setEditing(true)} className="font-medium text-green-700 hover:underline">
          Change
        </button>
      </p>
    );
  }
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        Your name
      </label>
      <input id={id} value={name} maxLength={NAME_CHARS} autoComplete="name" onChange={(e) => onName(e.target.value)} className={`${inputClass} sm:max-w-xs`} />
    </div>
  );
}

type Draft = { body: string; suggesting: boolean; suggestion: string };
const EMPTY_DRAFT: Draft = { body: "", suggesting: false, suggestion: "" };

// A new comment on the whole plan or a part or line of it, with new wording
// where the line can take it.
function Composer({
  ctx,
  target,
  where,
  draft,
  onDraft,
  onDone,
}: {
  ctx: Ctx;
  target: string;
  where: Located;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suggest = where.suggest;
  const wording = draft.suggestion.replace(/\s+/g, " ").trim();
  const suggesting = suggest !== null && draft.suggesting && wording !== "";
  const unchanged = suggesting && wording === where.quote;
  const ready = !unchanged && (draft.body.trim() !== "" || suggesting);
  // A keyword's limit leaves out its match type's brackets or quotes.
  const counted = suggest?.keyword ? parseKeyword(wording).text : wording;
  const over = suggest?.chars != null && charCount(counted) > suggest.chars;
  const id = `comment-${target.replace(/[^A-Za-z0-9_-]/g, "-")}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = ctx.name.trim();
    if (!name) return setError("Add your name so the team knows who wrote this.");
    if (!ready) return;
    setBusy(true);
    setError(null);
    const r = await post("/api/review/comments", {
      t: ctx.token,
      name,
      version: ctx.version,
      target,
      body: draft.body,
      suggestion: suggesting ? wording : null,
    });
    setBusy(false);
    if (!r.ok) {
      if (r.status === 401) return ctx.onLocked();
      if (r.data.code === "stale") return ctx.onStale(r.error);
      return setError(r.error);
    }
    keepName(name);
    if (isComment(r.data.comment)) ctx.onComments([r.data.comment]);
    onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
      <div>
        <label htmlFor={id} className="sr-only">
          {target === "plan" ? "Comment on the whole plan" : `Comment on ${where.path[where.path.length - 1] ?? "this"}`}
        </label>
        <textarea
          id={id}
          value={draft.body}
          rows={3}
          maxLength={COMMENT_CHARS}
          onChange={(e) => onDraft({ ...draft, body: e.target.value })}
          placeholder={suggest ? "Your comment (optional with new wording)" : "Your comment"}
          className={textareaClass}
          autoFocus
        />
      </div>
      {suggest && (
        <div>
          <label className="inline-flex items-center gap-2 text-sm text-zinc-700">
            <input
              type="checkbox"
              checked={draft.suggesting}
              onChange={(e) => onDraft({ ...draft, suggesting: e.target.checked, suggestion: draft.suggestion || where.quote })}
              className="h-4 w-4 accent-green-600"
            />
            Suggest new wording
          </label>
          {draft.suggesting && (
            <div className="mt-2">
              <div className="flex items-end justify-between gap-2">
                <label htmlFor={`${id}-wording`} className={labelClass}>
                  New wording
                </label>
                <CharCounter text={counted} limit={suggest.chars} recommended={suggest.recommended} />
              </div>
              <textarea
                id={`${id}-wording`}
                value={draft.suggestion}
                rows={2}
                maxLength={SUGGESTION_CHARS}
                onChange={(e) => onDraft({ ...draft, suggestion: e.target.value.replace(/[\r\n]+/g, " ") })}
                className={textareaClass}
              />
              {suggest.keyword && (
                <p className="mt-1 text-xs text-zinc-500">{'[Brackets] make it exact match and "quotes" phrase match. Without either, it keeps its match type.'}</p>
              )}
              {unchanged && <p className="mt-1 text-xs text-zinc-500">Change the wording, or untick this to leave a comment only.</p>}
              {over && <p className="mt-1 text-xs text-rose-700">{`Over the platform's limit of ${suggest.chars} characters: the team will need to shorten it.`}</p>}
            </div>
          )}
        </div>
      )}
      <NameField id={`${id}-name`} name={ctx.name} onName={ctx.onName} />
      {error && (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !ready} className={`${primaryButton} px-3 py-1.5 text-xs`}>
          {busy && <Loader2 size={13} className="animate-spin" aria-hidden />}
          Send comment
        </button>
        <button type="button" onClick={onDone} disabled={busy} className={smallButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// Reply under a comment. A reply on a resolved comment opens it again.
function ClientReply({ ctx, thread }: { ctx: Ctx; thread: Thread }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `reply-${thread.root.id}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = ctx.name.trim();
    if (!name) return setError("Add your name so the team knows who wrote this.");
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    const r = await post("/api/review/comments", { t: ctx.token, name, parentId: thread.root.id, body: text });
    setBusy(false);
    if (!r.ok) {
      if (r.status === 401) return ctx.onLocked();
      return setError(r.error);
    }
    keepName(name);
    ctx.onComments([r.data.comment, r.data.root].filter(isComment));
    setText("");
    setOpen(false);
  }

  if (!open) {
    return (
      <div className="mt-2">
        <button type="button" onClick={() => setOpen(true)} className={smallButton}>
          Reply
        </button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="mt-2 space-y-2">
      <label htmlFor={id} className="sr-only">
        Your reply
      </label>
      <textarea
        id={id}
        value={text}
        rows={3}
        maxLength={COMMENT_CHARS}
        onChange={(e) => setText(e.target.value)}
        placeholder="Your reply"
        className={textareaClass}
        autoFocus
      />
      <NameField id={`${id}-name`} name={ctx.name} onName={ctx.onName} />
      {error && (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !text.trim()} className={`${primaryButton} px-3 py-1.5 text-xs`}>
          {busy && <Loader2 size={13} className="animate-spin" aria-hidden />}
          Send reply
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setText("");
            setError(null);
          }}
          disabled={busy}
          className={smallButton}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function Threads({ ctx, threads, showContext }: { ctx: Ctx; threads: Thread[]; showContext: boolean }) {
  if (threads.length === 0) return null;
  return (
    <div className="space-y-2">
      {threads.map((t) => (
        <ThreadView key={t.root.id} thread={t} viewer="client" currentVersion={ctx.version} showContext={showContext}>
          <ClientReply ctx={ctx} thread={t} />
        </ThreadView>
      ))}
    </div>
  );
}

// ---------- Where the plan stands ----------

function DecisionButtons({ onDecide }: { onDecide: (d: Decision) => void }) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" onClick={() => onDecide("approved")} className={primaryButton}>
        <Check size={16} aria-hidden /> Approve this plan
      </button>
      <button type="button" onClick={() => onDecide("changes_requested")} className={secondaryButton}>
        Ask for changes
      </button>
    </div>
  );
}

function StatusPanel({ page, onDecide }: { page: ReviewPage; onDecide: (d: Decision) => void }) {
  const p = page.plan;
  const sent = `Version ${p.version}, sent ${formatWhen(p.sentAt)}.`;
  let tone = "border-zinc-200 bg-white";
  let title: string;
  let text: string;
  if (p.kind === "final") {
    tone = "border-green-200 bg-green-50";
    title = "The final version";
    text = `${sent} This is the plan as the campaigns will be set up${
      p.approvedVersion !== null ? `, with what changed since version ${p.approvedVersion} was approved` : ""
    }. There's nothing to approve: comment if something isn't right.`;
  } else if (page.canDecide) {
    title = "Ready for your review";
    text = `${sent} Read it through and comment on anything: the whole plan here, or any part or line with the comment button beside it. Then approve it or ask for changes.`;
  } else if (p.decision && p.decidedVersion === p.version) {
    const when = formatWhen(p.decidedAt);
    if (p.decision === "approved") {
      tone = "border-green-200 bg-green-50";
      title = `Approved by ${p.decidedBy ?? "the client"}`;
      text = `${when ? `${when}. ` : ""}${sent} The team will set the campaigns up from this version.`;
    } else {
      tone = "border-amber-200 bg-amber-50";
      title = `${p.decidedBy ?? "The client"} asked for changes`;
      text = `${when ? `${when}. ` : ""}The team will make them and send a new version. You can keep commenting on this one.`;
    }
  } else {
    title = "The team is working on this plan";
    text = `${sent} You can still read it and comment.`;
  }
  return (
    <section className={`rounded-xl border p-4 shadow-sm sm:p-5 print:hidden ${tone}`} aria-live="polite">
      <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
      <p className="mt-1 text-sm text-zinc-700">{text}</p>
      {page.canDecide && <DecisionButtons onDecide={onDecide} />}
    </section>
  );
}

function DecisionSheet({
  ctx,
  page,
  decision,
  onClose,
  onDone,
}: {
  ctx: Ctx;
  page: ReviewPage;
  decision: Decision;
  onClose: () => void;
  onDone: (page: ReviewPage) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const version = page.plan.version;
  // The client's own comments on this version that the team hasn't resolved.
  const yours = page.comments.filter((c) => !c.parentId && c.authorKind === "client" && c.version === version && c.resolvedAt === null).length;
  const needsNote = decisionNeedsNote(decision, yours);
  const approve = decision === "approved";
  const ready = ctx.name.trim() !== "" && (!needsNote || note.trim() !== "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    const name = ctx.name.trim();
    setBusy(true);
    setError(null);
    const r = await post("/api/review/decision", { t: ctx.token, name, decision, version, note });
    setBusy(false);
    if (!r.ok) {
      if (r.status === 401) return ctx.onLocked();
      if (r.data.code === "stale") {
        onClose();
        return ctx.onStale(r.error);
      }
      return setError(r.error);
    }
    keepName(name);
    if (isReviewPage(r.data.page)) onDone(r.data.page);
    else onClose();
  }

  const intro = approve
    ? `You're approving version ${version} as it reads on this page. The team will set the campaigns up from it.${
        yours > 0 ? ` Your ${plural(yours, "open comment")} still go to them.` : ""
      }`
    : yours > 0
      ? `Your ${plural(yours, "comment")} on this version go to the team with this. Add anything else to change, or send it as it is.`
      : "Say what the team should change. Or comment on the parts to change first (each part and line has a comment button), then come back here.";
  return (
    <Sheet
      titleId="decision-title"
      title={approve ? "Approve this plan" : "Ask for changes"}
      subtitle={`Version ${version}`}
      onClose={onClose}
      busy={busy}
      footer={
        <div className="flex flex-wrap gap-2">
          <button type="submit" form="decision-form" disabled={busy || !ready} className={primaryButton}>
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : approve && <Check size={15} aria-hidden />}
            {approve ? `Approve version ${version}` : "Send to the team"}
          </button>
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>
            Cancel
          </button>
        </div>
      }
    >
      <form id="decision-form" onSubmit={submit} className="space-y-4">
        <p className="text-sm text-zinc-700">{intro}</p>
        <div>
          <label htmlFor="decision-name" className={labelClass}>
            Your name
          </label>
          <input
            id="decision-name"
            value={ctx.name}
            maxLength={NAME_CHARS}
            autoComplete="name"
            onChange={(e) => ctx.onName(e.target.value)}
            className={inputClass}
          />
          <p className="mt-1 text-xs text-zinc-500">{approve ? "The team sees who approved the plan." : "The team sees who asked."}</p>
        </div>
        <div>
          <label htmlFor="decision-note" className={labelClass}>
            {approve ? "Note for the team (optional)" : needsNote ? "What to change" : "Anything else (optional)"}
          </label>
          <textarea id="decision-note" value={note} rows={6} maxLength={NOTE_CHARS} onChange={(e) => setNote(e.target.value)} className={textareaClass} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        )}
      </form>
    </Sheet>
  );
}

function changesTitle(page: ReviewPage): string {
  const changes = page.changes;
  if (!changes) return "";
  const n = changeCount(changes);
  const since =
    page.plan.kind === "final" && changes.since === page.plan.approvedVersion ? `the approved version (version ${changes.since})` : `version ${changes.since}`;
  return `What changed since ${since}: ${n === 0 ? "nothing" : plural(n, "change")}`;
}

// ---------- The page ----------

export function ClientReview({ token, initial }: { token: string; initial: ReviewPage }) {
  const router = useRouter();
  const inBrowser = useInBrowser();
  const [page, setPage] = useState(initial);
  // Read from this browser while the page hydrates; shown only after.
  const [name, setName] = useState(storedName);
  // The part or line whose comment box is open ("plan": the whole plan).
  const [active, setActive] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [stale, setStale] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  usePrintTitle(planPrintTitle(page.client.name, page.plan.title));

  const { plan } = page;
  const content = plan.content;
  // Comments by what they're about; those on parts this version no longer has
  // list at the end.
  const byTarget = new Map<string, Thread[]>();
  const earlier: Thread[] = [];
  for (const t of threadsOf(page.comments)) {
    const target = t.root.target;
    if (target === "plan" || locateTarget(content, target)) byTarget.set(target, [...(byTarget.get(target) ?? []), t]);
    else earlier.push(t);
  }

  const ctx: Ctx = {
    token,
    version: plan.version,
    name,
    onName: setName,
    onComments: (list) => setPage((p) => ({ ...p, comments: upsert(p.comments, list) })),
    onLocked: () => router.refresh(),
    onStale: setStale,
  };

  const finish = (target: string) => {
    setDrafts((all) => {
      const next = { ...all };
      delete next[target];
      return next;
    });
    setActive(null);
  };
  const composer = (target: string) => {
    const where = locateTarget(content, target);
    if (!where) return null;
    return (
      <Composer
        ctx={ctx}
        target={target}
        where={where}
        draft={drafts[target] ?? EMPTY_DRAFT}
        onDraft={(d) => setDrafts((all) => ({ ...all, [target]: d }))}
        onDone={() => finish(target)}
      />
    );
  };

  // Beside each part and line: its open comments' count, or a button to
  // comment. Under it: the open comments, and once opened the resolved ones
  // and a comment box.
  const notes: PlanNotes = {
    control: (target, label) =>
      target === "plan" ? null : (
        <NoteMarker
          count={(byTarget.get(target) ?? []).filter(isOpen).length}
          label={label}
          canAdd
          active={active === target}
          onClick={() => setActive((a) => (a === target ? null : target))}
        />
      ),
    below: (target) => {
      if (target === "plan") return null;
      const list = byTarget.get(target) ?? [];
      const expanded = active === target;
      const shown = expanded ? openFirst(list) : list.filter(isOpen);
      if (!expanded && shown.length === 0) return null;
      return (
        <div className="mt-2 space-y-2">
          <Threads ctx={ctx} threads={shown} showContext={false} />
          {expanded && composer(target)}
        </div>
      );
    },
  };

  const planThreads = byTarget.get("plan") ?? [];
  const planOpen = planThreads.filter(isOpen);
  const planResolved = planThreads.filter((t) => !isOpen(t));

  const header = (
    <header className="border-b border-zinc-200 bg-white print:hidden">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-zinc-400">Campaign plan for review</p>
          <h1 className="text-xl font-semibold text-zinc-900 wrap-anywhere">{page.client.name}</h1>
        </div>
        {inBrowser && (
          <button type="button" onClick={() => window.print()} className={secondaryButton}>
            <Printer size={15} aria-hidden /> Print
          </button>
        )}
      </div>
    </header>
  );

  // Times and the date the plan printed show in the reader's time zone, which
  // the server doesn't know.
  if (!inBrowser) {
    return (
      <div className="min-h-screen bg-zinc-50">
        {header}
        <p className="mx-auto max-w-4xl px-4 py-6 text-sm text-zinc-500 sm:px-6">Loading the plan…</p>
      </div>
    );
  }

  return (
    <>
      <div className="flex min-h-screen flex-col bg-zinc-50 print:bg-white" inert={deciding !== null}>
        {header}
        <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-6 sm:px-6 print:max-w-none print:p-0">
          {stale && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 print:hidden">
              <p className="min-w-0 flex-1">{stale}</p>
              <button type="button" onClick={() => window.location.reload()} className={smallButton}>
                Reload
              </button>
            </div>
          )}

          <StatusPanel page={page} onDecide={setDeciding} />

          {plan.note && (
            <section className={`${card} print:hidden`}>
              <h2 className="text-sm font-semibold text-zinc-900">A note from the team</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-700 wrap-anywhere">{plan.note}</p>
            </section>
          )}

          {page.changes && (
            <details className={`${card} print:hidden`}>
              <summary className="cursor-pointer text-sm font-semibold text-zinc-900">{changesTitle(page)}</summary>
              <div className="mt-3">
                <DiffView diff={page.changes} empty="Nothing in the plan's text changed." />
              </div>
            </details>
          )}

          <section className={`${card} print:hidden`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-zinc-900">Comments on the whole plan</h2>
              {active !== "plan" && (
                <button type="button" onClick={() => setActive("plan")} className={smallButton}>
                  <MessageSquarePlus size={14} aria-hidden /> Add a comment
                </button>
              )}
            </div>
            <p className="mt-1 text-sm text-zinc-500">For one part or line, use the comment button beside it in the plan below.</p>
            {(planOpen.length > 0 || (showResolved && planResolved.length > 0)) && (
              <div className="mt-3">
                <Threads ctx={ctx} threads={showResolved ? [...planOpen, ...planResolved] : planOpen} showContext={false} />
              </div>
            )}
            {planResolved.length > 0 && (
              <button type="button" onClick={() => setShowResolved((v) => !v)} className="mt-2 text-xs font-medium text-green-700 hover:underline">
                {showResolved ? "Hide resolved comments" : `Show ${plural(planResolved.length, "resolved comment")}`}
              </button>
            )}
            {active === "plan" && <div className="mt-3">{composer("plan")}</div>}
          </section>

          <PickViewsProvider value={{ views: page.images, loading: false, failed: false }}>
            <PlanDocument
              plan={content}
              status={null}
              clientName={page.client.name}
              issues={NO_ISSUES}
              actions={READ_ONLY}
              today={localToday(new Date(plan.sentAt))}
              audience="client"
              notes={notes}
            />
          </PickViewsProvider>

          {earlier.length > 0 && (
            <details className={`${card} print:hidden`}>
              <summary className="cursor-pointer text-sm font-semibold text-zinc-900">{`Comments on parts no longer in the plan (${earlier.length})`}</summary>
              <div className="mt-3">
                <Threads ctx={ctx} threads={openFirst(earlier)} showContext />
              </div>
            </details>
          )}

          {page.canDecide && (
            <section className={`${card} print:hidden`}>
              <h2 className="text-base font-semibold text-zinc-900">Done reading?</h2>
              <p className="mt-1 text-sm text-zinc-600">{`Approve version ${plan.version}, or ask the team for changes.`}</p>
              <DecisionButtons onDecide={setDeciding} />
            </section>
          )}
        </main>
        <footer className="px-4 py-8 text-center text-xs text-zinc-400 print:hidden">
          Anyone with this link can read this plan and comment on it. Comments and decisions go to the team.
        </footer>
      </div>
      {deciding && (
        <DecisionSheet
          ctx={ctx}
          page={page}
          decision={deciding}
          onClose={() => setDeciding(null)}
          onDone={(next) => {
            setPage(next);
            setDeciding(null);
          }}
        />
      )}
    </>
  );
}

// The link's password, before the plan shows. Opens it in this browser for 30 days.
export function ReviewPassword({ token, clientName }: { token: string; clientName: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await post("/api/review/unlock", { t: token, password });
    if (!r.ok) {
      setBusy(false);
      return setError(r.error);
    }
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
        <Lock className="h-6 w-6 text-green-600" aria-hidden />
        <h1 className="mt-3 text-lg font-semibold text-zinc-900">{clientName}</h1>
        <p className="mt-1 text-sm text-zinc-500">Enter the password to see the campaign plan.</p>
        <label htmlFor="review-password" className="sr-only">
          Password
        </label>
        <input
          id="review-password"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          maxLength={LINK_PASSWORD_MAX}
          onChange={(e) => setPassword(e.target.value)}
          className={`${inputClass} mt-4`}
          placeholder="Password"
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-rose-700">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !password} className={`${primaryButton} mt-4 w-full`}>
          {busy ? "Checking…" : "View plan"}
        </button>
      </form>
    </main>
  );
}
