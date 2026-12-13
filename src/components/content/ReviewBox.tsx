"use client";

// A draft's approval: where it stands (sent by whom, approved or sent back
// with a note, posted where) and the steps this person may take. Also the
// draft's history and, once posted, what it brought in (GA4).
import { useState } from "react";
import Link from "next/link";
import { Check, CornerUpLeft, ExternalLink, Loader2, Send, Undo2 } from "lucide-react";
import { useClientPath } from "@/lib/client-scope";
import {
  EVENT_LABELS,
  MAX_NOTE,
  PLATFORMS,
  canTake,
  checkPostUrl,
  resultsFrom,
  type DraftAction,
  type DraftEvent,
  type Platform,
  type PostResult,
  type ResultsState,
  type ReviewRights,
  type SavedDraft,
} from "@/lib/content";
import { inputClass, labelClass, primaryButton, secondaryButton } from "./ui";
import { formatWhen } from "@/lib/dates";
import { SOCIAL_PROJECT_ID } from "@/lib/social-posts";

export type StepBusy = DraftAction | "save" | "delete";
export type OnStep = (action: DraftAction, extra: Record<string, unknown>, message: string) => Promise<boolean>;

const MESSAGES: Record<DraftAction, string> = {
  submit: "Sent for approval.",
  withdraw: "Taken back. It's a draft again.",
  approve: "Approved.",
  request_changes: "Sent back with your note.",
  post: "Marked as posted. Its results show here as GA4 counts visits.",
  unpost: "Posted undone. It's approved again.",
};

const fmt = (n: number) => n.toLocaleString("en-US");

// datetime-local's value for now, in this browser's time zone.
function localNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Quote({ children, tone = "zinc" }: { children: React.ReactNode; tone?: "zinc" | "rose" }) {
  return (
    <blockquote
      className={`mt-2 whitespace-pre-line rounded-md border-l-2 px-3 py-2 text-sm ${
        tone === "rose" ? "border-rose-300 bg-rose-50 text-rose-900" : "border-zinc-300 bg-zinc-50 text-zinc-700"
      }`}
    >
      {children}
    </blockquote>
  );
}

export function ReviewBox({
  draft,
  platform,
  rights,
  dirty,
  valid,
  busy,
  onStep,
}: {
  // null: a new draft, not saved yet.
  draft: SavedDraft | null;
  platform: Platform;
  rights: ReviewRights;
  // Unsaved edits in the form.
  dirty: boolean;
  // The form could be saved as it is.
  valid: boolean;
  busy: StepBusy | null;
  onStep: OnStep;
}) {
  const status = draft?.status ?? "draft";
  const clientPath = useClientPath();
  const [note, setNote] = useState("");
  const [posting, setPosting] = useState(false);
  const can = (a: DraftAction) => canTake(a, status, rights);
  const off = busy !== null;
  const spinner = (a: DraftAction) => busy === a && <Loader2 size={14} className="animate-spin" aria-hidden />;
  const take = async (a: DraftAction, extra: Record<string, unknown> = {}) => {
    if (await onStep(a, extra, MESSAGES[a])) setNote("");
  };
  const withNote = { note };

  const noted = can("submit") || can("approve") || can("request_changes");
  const noteLabel = can("request_changes")
    ? can("approve")
      ? "Note (optional to approve, needed to ask for changes)"
      : "What needs to change?"
    : can("submit") && !can("approve")
      ? "Note for the approver (optional)"
      : "Note (optional)";
  // Editors' edits go with sending and approving; other steps need them saved first.
  const saveFirst = dirty ? "Save or undo your edits first." : undefined;

  let summary: React.ReactNode;
  if (!draft) summary = <p className="text-sm text-zinc-700">Send it for approval when it&apos;s ready, or save it as a draft.</p>;
  else if (status === "in_review") {
    summary = (
      <>
        <p className="text-sm text-zinc-700">
          Sent for approval{draft.submittedBy ? ` by ${draft.submittedBy}` : ""}
          {draft.submittedAt ? ` · ${formatWhen(draft.submittedAt)}` : ""}
        </p>
        {draft.submitNote && <Quote>{draft.submitNote}</Quote>}
        {rights.canEdit && !rights.canApprove && <p className="mt-2 text-xs text-zinc-500">Waiting for an approver. You can still edit it: it stays waiting.</p>}
      </>
    );
  } else if (status === "changes_requested") {
    summary = (
      <>
        <p className="text-sm text-zinc-700">
          {draft.reviewedBy ?? "An approver"} asked for changes{draft.reviewedAt ? ` · ${formatWhen(draft.reviewedAt)}` : ""}
        </p>
        {draft.reviewNote && <Quote tone="rose">{draft.reviewNote}</Quote>}
        {rights.canEdit && <p className="mt-2 text-xs text-zinc-500">Edit the post below, then send it for approval again.</p>}
      </>
    );
  } else if (status === "approved") {
    summary = (
      <>
        <p className="text-sm text-zinc-700">
          Approved{draft.approvedBy ? ` by ${draft.approvedBy}` : ""}
          {draft.approvedAt ? ` · ${formatWhen(draft.approvedAt)}` : ""}
        </p>
        {draft.reviewNote && <Quote>{draft.reviewNote}</Quote>}
        {rights.canEdit && (
          <p className="mt-2 text-xs text-zinc-500">
            {dirty
              ? "Saving your edits takes the approval back."
              : `Copy the post, put it on ${PLATFORMS[platform].name}, then mark it as posted here to follow its results.`}
          </p>
        )}
      </>
    );
  } else if (status === "posted") {
    summary = (
      <>
        <p className="text-sm text-zinc-700">
          Posted{draft.postedAt ? ` ${formatWhen(draft.postedAt)}` : ""}
          {draft.postedBy ? ` · marked by ${draft.postedBy}` : ""}
        </p>
        {(draft.postUrl || draft.linkUrl) && (
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {draft.postUrl && (
              <a href={draft.postUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline">
                View the post <ExternalLink size={13} aria-hidden />
              </a>
            )}
            {/* Its tagged link is listed there (lib/social-posts.ts). */}
            {draft.linkUrl && (
              <Link href={clientPath(`/bulk?project=${SOCIAL_PROJECT_ID}`)} className="text-sm font-medium text-green-700 hover:underline">
                Its link in the Bulk Builder&apos;s Social posts
              </Link>
            )}
          </div>
        )}
      </>
    );
  } else {
    summary = <p className="text-sm text-zinc-700">Not sent for approval yet.</p>;
  }

  const tone =
    status === "approved"
      ? "border-green-200 bg-green-50/50"
      : status === "in_review"
        ? "border-amber-200 bg-amber-50/50"
        : status === "changes_requested"
          ? "border-rose-200 bg-rose-50/40"
          : status === "posted"
            ? "border-sky-200 bg-sky-50/50"
            : "border-zinc-200";

  return (
    <section className={`rounded-lg border px-4 py-3 ${tone}`} aria-labelledby="review-title">
      {/* Its status shows in the sheet's header, right above. */}
      <h3 id="review-title" className="mb-1.5 text-sm font-semibold text-zinc-900">
        Approval
      </h3>
      {summary}

      {noted && (
        <div className="mt-3">
          <label htmlFor="review-note" className={labelClass}>
            {noteLabel}
          </label>
          <textarea id="review-note" rows={2} maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </div>
      )}

      {posting && can("post") ? (
        <PostForm platform={platform} busy={busy === "post"} disabled={off} onCancel={() => setPosting(false)} onSubmit={(extra) => take("post", extra)} />
      ) : (
        (noted || can("withdraw") || can("post") || can("unpost")) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {can("approve") && (
              <button type="button" onClick={() => take("approve", withNote)} disabled={off || !valid} className={primaryButton}>
                {spinner("approve") || <Check size={14} aria-hidden />}
                {!draft ? "Save and approve" : dirty ? "Save and approve" : "Approve"}
              </button>
            )}
            {can("submit") && (
              <button type="button" onClick={() => take("submit", withNote)} disabled={off || !valid} className={can("approve") ? secondaryButton : primaryButton}>
                {spinner("submit") || <Send size={14} aria-hidden />}
                {!draft || dirty ? "Save and send for approval" : status === "changes_requested" ? "Send for approval again" : "Send for approval"}
              </button>
            )}
            {can("request_changes") && (
              <button
                type="button"
                onClick={() => take("request_changes", withNote)}
                disabled={off || dirty || !note.trim()}
                title={saveFirst ?? (!note.trim() ? "Write a note saying what to change." : undefined)}
                className={secondaryButton}
              >
                {spinner("request_changes") || <CornerUpLeft size={14} aria-hidden />} Request changes
              </button>
            )}
            {can("withdraw") && (
              <button type="button" onClick={() => take("withdraw")} disabled={off || dirty} title={saveFirst} className={secondaryButton}>
                {spinner("withdraw") || <Undo2 size={14} aria-hidden />} Take back
              </button>
            )}
            {can("post") && (
              <button type="button" onClick={() => setPosting(true)} disabled={off || dirty} title={saveFirst} className={primaryButton}>
                <Send size={14} aria-hidden /> Mark as posted
              </button>
            )}
            {can("unpost") && (
              <button type="button" onClick={() => take("unpost")} disabled={off} className={secondaryButton}>
                {spinner("unpost") || <Undo2 size={14} aria-hidden />} Undo posted
              </button>
            )}
          </div>
        )
      )}
      {!rights.canEdit && !rights.canApprove && status !== "posted" && (
        <p className="mt-2 text-xs text-zinc-500">Analysts and admins send drafts for approval; approvers approve them.</p>
      )}
    </section>
  );
}

// Where and when it went out.
function PostForm({
  platform,
  busy,
  disabled,
  onCancel,
  onSubmit,
}: {
  platform: Platform;
  busy: boolean;
  disabled: boolean;
  onCancel: () => void;
  onSubmit: (extra: { postUrl: string; postedAt: string }) => void;
}) {
  const [url, setUrl] = useState("");
  const [at, setAt] = useState(localNow);
  const check = checkPostUrl(url);
  const time = Date.parse(at);
  const ok = check.ok && Number.isFinite(time);
  return (
    <form
      className="mt-3 space-y-3 rounded-md border border-zinc-200 bg-white p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSubmit({ postUrl: url.trim(), postedAt: new Date(time).toISOString() });
      }}
    >
      <div>
        <label htmlFor="post-url" className={labelClass}>
          Link to the live post (optional)
        </label>
        <input
          id="post-url"
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className={inputClass}
          placeholder={platform === "linkedin" ? "https://www.linkedin.com/feed/update/..." : "https://www.facebook.com/..."}
          aria-invalid={!check.ok}
          aria-describedby={!check.ok ? "post-url-error" : undefined}
        />
        {!check.ok && (
          <p id="post-url-error" className="mt-1 text-[11px] text-red-700">
            {check.error}
          </p>
        )}
      </div>
      <div>
        <label htmlFor="post-at" className={labelClass}>
          Posted at
        </label>
        <input id="post-at" type="datetime-local" value={at} max={localNow()} onChange={(e) => setAt(e.target.value)} className={`${inputClass} sm:w-auto`} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={disabled || !ok} className={primaryButton}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Send size={14} aria-hidden />} Mark as posted
        </button>
        <button type="button" onClick={onCancel} disabled={disabled} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// What a posted draft brought in, from GA4.
export function PostResults({ draft, result, state }: { draft: SavedDraft; result: PostResult | null; state: ResultsState | null }) {
  const clientPath = useClientPath();
  let body: React.ReactNode;
  if (!state) {
    body = (
      <p className="flex items-center gap-2 text-sm text-zinc-500">
        <Loader2 size={14} className="animate-spin" aria-hidden /> Loading results…
      </p>
    );
  } else if (state.state === "not_connected" || state.state === "no_property") {
    body = (
      <p className="text-sm text-zinc-600">
        {state.state === "not_connected" ? "Connect Google Analytics" : "Pick a GA4 property"} to see the visits this post brings in.{" "}
        <Link href={clientPath("/integrations/google-analytics")} className="font-medium text-green-700 hover:underline">
          Set it up
        </Link>
      </p>
    );
  } else if (state.state === "error") {
    body = <p className="text-sm text-red-700">{state.message ?? "Couldn't load results from GA4."}</p>;
  } else {
    const r = result ?? { sessions: 0, engagedSessions: 0, keyEvents: 0, days: [] };
    const tiles = [
      { label: "Sessions", value: r.sessions },
      { label: "Engaged sessions", value: r.engagedSessions },
      { label: "Key events", value: r.keyEvents },
    ];
    body = (
      <>
        <dl className="grid grid-cols-3 gap-2">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-md border border-zinc-200 bg-white px-3 py-2">
              <dt className="text-[11px] font-medium text-zinc-500">{t.label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums text-zinc-900">{fmt(t.value)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-1.5 text-[11px] text-zinc-500">
          {r.sessions === 0 ? "No visits from the tagged link yet. GA4 can take a day to show new visits. " : ""}
          From GA4 since {draft.postedAt ? resultsFrom(draft.postedAt) : "it was posted"}: visits from links tagged utm_content={draft.utmContent}, with the
          client&apos;s bot filter.
        </p>
      </>
    );
  }
  return (
    <section aria-labelledby="results-title">
      <h3 id="results-title" className="mb-2 text-sm font-semibold text-zinc-900">
        Results
      </h3>
      {body}
    </section>
  );
}

// Every step, oldest first.
export function DraftHistory({ events, error }: { events: DraftEvent[] | null; error: string | null }) {
  return (
    <section aria-labelledby="history-title">
      <h3 id="history-title" className="mb-2 text-sm font-semibold text-zinc-900">
        History
      </h3>
      {error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : !events ? (
        <p className="flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 size={14} className="animate-spin" aria-hidden /> Loading…
        </p>
      ) : events.length === 0 ? (
        <p className="text-sm text-zinc-500">No steps recorded yet.</p>
      ) : (
        <ol className="space-y-2 border-l border-zinc-200 pl-4">
          {events.map((e) => (
            <li key={e.id} className="relative text-sm">
              <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-zinc-300 ring-2 ring-white" aria-hidden />
              <p className="text-zinc-700">
                <span className="font-medium text-zinc-900">{e.by ?? "Someone"}</span> {EVENT_LABELS[e.kind]}
                <span className="text-zinc-400"> · {formatWhen(e.at)}</span>
              </p>
              {e.note && <p className="mt-0.5 whitespace-pre-line text-xs text-zinc-600">&ldquo;{e.note}&rdquo;</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
