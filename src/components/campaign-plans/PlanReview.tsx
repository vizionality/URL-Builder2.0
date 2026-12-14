"use client";

// The team's side of a plan's client review, on the plan page: Send to client
// (each send keeps the plan as it is now as the next version, and makes the
// review link when there's none), the strip above the tabs (where the review
// stands, edits since the last version sent, comments waiting), the Review
// tab (the link, the comments to answer, the versions and what changed
// between them) and the counts the plan's parts show for their open comments.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleAlert, ExternalLink, Loader2, Send, Trash2 } from "lucide-react";
import { CopyButton, Sheet, inputClass, labelClass, primaryButton, secondaryButton, selectClass, sendJson, smallButton, textareaClass } from "@/components/campaign-plans/ui";
import { Chip, DiffView, NoteMarker, ThreadView } from "@/components/campaign-plans/ReviewParts";
import type { PlanNotes } from "@/components/campaign-plans/PlanDocument";
import { api } from "@/lib/client-scope";
import { formatWhen } from "@/lib/dates";
import {
  COMMENT_CHARS,
  LINK_PASSWORD_MAX,
  LINK_PASSWORD_MIN,
  NOTE_CHARS,
  changeCount,
  clientPlan,
  diffPlans,
  isOpen,
  locateTarget,
  needsTeam,
  parseTarget,
  type ReviewComment,
  type Thread,
  type VersionKind,
} from "@/lib/campaign-plan-review";
import { refreshPlanAttention } from "@/lib/use-plan-attention";
import type { Plan } from "@/lib/campaign-plans";
import type { PlanRecord } from "@/lib/campaign-plan-store";
import type { ReviewLink, VersionInfo } from "@/lib/campaign-plan-review-store";

// `previousPassword`: no link in use, and a new one would ask for the last
// link's password.
export type ReviewData = { link: ReviewLink | null; previousPassword: boolean; versions: VersionInfo[]; comments: ReviewComment[] };

const card = "rounded-xl border border-zinc-200 bg-white p-5 shadow-sm";
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const isPlanRecord = (v: unknown): v is PlanRecord => typeof v === "object" && v !== null && "plan" in v && "status" in v;
const isReviewLink = (v: unknown): v is ReviewLink => typeof v === "object" && v !== null && typeof (v as ReviewLink).id === "string" && "token" in v;
const isComment = (v: unknown): v is ReviewComment => typeof v === "object" && v !== null && typeof (v as ReviewComment).id === "string" && "target" in v;

// The address the client opens (no account needed).
export function reviewUrl(token: string): string {
  return `${typeof window === "undefined" ? "" : window.location.origin}/review/${token}`;
}

// ---------- Data ----------

// The plan's review (its link, versions and comments), loaded once the plan
// has, and again on reload().
export function usePlanReview(planId: string, ready: boolean) {
  const [data, setData] = useState<ReviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    fetch(api(`/api/campaign-plans/review?id=${encodeURIComponent(planId)}`), { cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!alive) return;
        if (!r.ok) return setError(typeof d.error === "string" ? d.error : "Couldn't load the client review. Try again.");
        setError(null);
        setData({
          link: isReviewLink(d.link) ? d.link : null,
          previousPassword: d.previousPassword === true,
          versions: Array.isArray(d.versions) ? (d.versions as VersionInfo[]) : [],
          comments: Array.isArray(d.comments) ? (d.comments as ReviewComment[]).filter(isComment) : [],
        });
      })
      .catch(() => alive && setError("Couldn't reach the app. Try again."));
    return () => {
      alive = false;
    };
  }, [planId, ready, reloads]);
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  // Comments saved here, in place of the copies shown, or added.
  const putComments = useCallback(
    (list: ReviewComment[]) =>
      setData((cur) => {
        if (!cur) return cur;
        const byId = new Map(cur.comments.map((c) => [c.id, c]));
        for (const c of list) byId.set(c.id, c);
        return { ...cur, comments: [...byId.values()] };
      }),
    []
  );
  // Comments deleted here: gone from the list, with any replies of theirs.
  const dropComments = useCallback(
    (ids: string[]) =>
      setData((cur) => {
        if (!cur) return cur;
        const gone = new Set(ids);
        return { ...cur, comments: cur.comments.filter((c) => !gone.has(c.id) && !(c.parentId !== null && gone.has(c.parentId))) };
      }),
    []
  );
  // The link in use now (null: turned off, and a new one keeps its password).
  const setLink = useCallback(
    (link: ReviewLink | null) =>
      setData((cur) => (cur ? { ...cur, link, previousPassword: link ? false : cur.link ? cur.link.hasPassword : cur.previousPassword } : cur)),
    []
  );
  const addVersion = useCallback(
    (v: VersionInfo) => setData((cur) => (cur ? { ...cur, versions: [v, ...cur.versions.filter((x) => x.version !== v.version)] } : cur)),
    []
  );
  return { data, error, reload, putComments, dropComments, setLink, addVersion };
}

export type PlanReviewState = ReturnType<typeof usePlanReview>;

// Versions as the client saw them, each loaded when first needed (a version
// never changes).
export function useVersionPlans(planId: string) {
  const [plans, setPlans] = useState<Record<number, Plan>>({});
  const [failed, setFailed] = useState<number[]>([]);
  const asked = useRef(new Set<number>());
  const load = useCallback(
    (v: number) => {
      if (asked.current.has(v)) return;
      asked.current.add(v);
      fetch(api(`/api/campaign-plans/review?id=${encodeURIComponent(planId)}&version=${v}`), { cache: "no-store" })
        .then(async (r) => {
          const d = (await r.json().catch(() => ({}))) as { version?: { plan?: Plan } };
          const plan = d.version?.plan;
          if (!r.ok || !plan) throw new Error("not loaded");
          setPlans((cur) => ({ ...cur, [v]: plan }));
          setFailed((cur) => cur.filter((x) => x !== v));
        })
        .catch(() => {
          asked.current.delete(v);
          setFailed((cur) => (cur.includes(v) ? cur : [...cur, v]));
        });
    },
    [planId]
  );
  return { plans, failed, load };
}

export type VersionPlans = ReturnType<typeof useVersionPlans>;

// The plan's parts and lines with open comments show how many; a click opens
// them in the Review tab.
export function teamNotes(threads: Thread[], onOpen: (target: string) => void): PlanNotes {
  const open = new Map<string, number>();
  for (const t of threads) if (isOpen(t)) open.set(t.root.target, (open.get(t.root.target) ?? 0) + 1);
  return {
    control: (target, label) => {
      const n = open.get(target) ?? 0;
      return n > 0 ? <NoteMarker count={n} label={label} canAdd={false} onClick={() => onOpen(target)} /> : null;
    },
    below: () => null,
  };
}

// ---------- The strip above the tabs ----------

type Tone = "amber" | "rose" | "green" | "zinc";
const TONES: Record<Tone, string> = {
  amber: "border-amber-200 bg-amber-50",
  rose: "border-rose-200 bg-rose-50",
  green: "border-green-200 bg-green-50",
  zinc: "border-zinc-200 bg-white",
};

function reviewState(rec: PlanRecord, latest: VersionInfo | null, canEdit: boolean): { tone: Tone; text: string; next: string | null } {
  const v = rec.sentVersion as number;
  const decided = rec.decidedVersion === v ? rec.decision : null;
  const by = rec.decidedBy || "The client";
  const when = rec.decidedAt ? ` on ${formatWhen(rec.decidedAt)}` : "";
  const sent = `Sent ${formatWhen(rec.sentAt)}${rec.sentBy ? ` by ${rec.sentBy}` : ""}.`;
  const setUp = rec.status === "approved" && canEdit ? "Set the campaigns up, then mark the plan Live." : null;
  if (latest?.version === v && latest.kind === "final") return { tone: "green", text: `Final version ${v} sent to the client. ${sent}`, next: setUp };
  if (rec.status === "with_client") return { tone: "amber", text: `Version ${v} is with the client for review. ${sent}`, next: null };
  if (decided === "changes_requested" && rec.status === "changes_requested") {
    return { tone: "rose", text: `${by} asked for changes to version ${v}${when}.`, next: canEdit ? `Make the changes, then send version ${v + 1}.` : null };
  }
  if (decided === "approved") return { tone: "green", text: `${by} approved version ${v}${when}.`, next: setUp };
  return { tone: "zinc", text: `Version ${v} was sent to the client. ${sent}`, next: null };
}

// Where the client review stands, what was edited since the last version
// sent, and the comments waiting for an answer. Nothing before the first send.
export function ReviewStrip({
  rec,
  data,
  threads,
  sentPlan,
  canEdit,
  onSend,
  onOpenReview,
}: {
  rec: PlanRecord;
  data: ReviewData | null;
  threads: Thread[];
  // The latest version sent, once loaded.
  sentPlan: Plan | null;
  canEdit: boolean;
  onSend: () => void;
  onOpenReview: () => void;
}) {
  const [showChanges, setShowChanges] = useState(false);
  const diff = useMemo(() => (sentPlan ? diffPlans(sentPlan, clientPlan(rec.plan)) : null), [sentPlan, rec.plan]);
  if (rec.sentVersion === null) return null;
  const v = rec.sentVersion;
  const state = reviewState(rec, data?.versions[0] ?? null, canEdit);
  const edits = diff ? changeCount(diff) : 0;
  const waiting = threads.filter(needsTeam).length;
  const open = threads.filter(isOpen).length;
  const link = data?.link;
  const opened = !data ? "" : !link ? "The review link is off." : link.lastOpenedAt ? `Opened ${formatWhen(link.lastOpenedAt)}.` : "Not opened yet.";
  const approved = rec.approvedVersion !== null && (rec.status === "approved" || rec.status === "live");
  return (
    <section className={`rounded-xl border px-4 py-3 shadow-sm print:hidden ${TONES[state.tone]}`} aria-label="Client review">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-zinc-900">{state.text}</p>
          {(state.next || opened) && <p className="mt-0.5 text-xs text-zinc-600">{[state.next, opened].filter(Boolean).join(" ")}</p>}
        </div>
        {canEdit && link?.token && (
          <CopyButton text={reviewUrl(link.token)} label="Copy the review link">
            Copy link
          </CopyButton>
        )}
      </div>
      {edits > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-black/5 pt-2 text-sm text-zinc-800">
          <span className="min-w-0 flex-1">
            {`Edited since version ${v} was sent: ${plural(edits, "change")}.`}
            {approved && " Send the client the final version: their approval stands, so there's nothing more to approve."}
          </span>
          <button type="button" onClick={() => setShowChanges((s) => !s)} aria-expanded={showChanges} className={smallButton}>
            {showChanges ? "Hide the changes" : "See what changed"}
          </button>
          {canEdit && (
            <button type="button" onClick={onSend} className={smallButton}>
              <Send size={13} aria-hidden /> {approved ? "Send the final version" : `Send version ${v + 1}`}
            </button>
          )}
        </div>
      )}
      {showChanges && diff && (
        <div className="mt-2 max-h-96 overflow-y-auto rounded-lg border border-zinc-200 bg-white p-3">
          <DiffView diff={diff} empty="Nothing changed." />
        </div>
      )}
      {open > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-black/5 pt-2 text-sm text-zinc-800">
          <span className="min-w-0 flex-1">
            {waiting > 0 ? `${plural(waiting, "comment waits", "comments wait")} for an answer.` : `${plural(open, "open comment")}.`}
          </span>
          <button type="button" onClick={onOpenReview} className={smallButton}>
            Open the comments
          </button>
        </div>
      )}
    </section>
  );
}

// ---------- Send to client ----------

// A final version follows the client's approval: the plan as it will run,
// with the changes they asked for.
const canFinalOf = (r: PlanRecord) => r.approvedVersion !== null && (r.status === "approved" || r.status === "live");

export function SendSheet({
  rec,
  data,
  sentPlan,
  errors,
  onClose,
  onSent,
  onPlan,
}: {
  rec: PlanRecord;
  data: ReviewData | null;
  sentPlan: Plan | null;
  errors: number;
  onClose: () => void;
  onSent: (r: { plan: PlanRecord; link: ReviewLink | null; version: VersionInfo }) => void;
  onPlan: (rec: PlanRecord) => void;
}) {
  const canFinal = canFinalOf(rec);
  const [kind, setKind] = useState<VersionKind>(canFinal ? "final" : "review");
  const [note, setNote] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ link: ReviewLink | null; version: number } | null>(null);
  const latest = data?.versions[0]?.version ?? rec.sentVersion ?? 0;
  const next = latest + 1;
  const diff = useMemo(() => (sentPlan ? diffPlans(sentPlan, clientPlan(rec.plan)) : null), [sentPlan, rec.plan]);
  const edits = diff ? changeCount(diff) : null;
  const hasLink = Boolean(data?.link);

  async function send() {
    if (password && password.length < LINK_PASSWORD_MIN) return setError(`Use a password of at least ${LINK_PASSWORD_MIN} characters, or leave it empty.`);
    setBusy(true);
    setError(null);
    // The status this page shows: if the client decided since (or someone
    // moved the plan), nothing goes out and the page shows where it stands.
    const r = await sendJson("POST", "/api/campaign-plans/review", {
      action: "send",
      id: rec.id,
      kind,
      note,
      expectedStatus: rec.status,
      ...(password && !hasLink ? { password } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      if (isPlanRecord(r.data.plan)) {
        onPlan(r.data.plan);
        setKind(canFinalOf(r.data.plan) ? "final" : "review");
      }
      return setError(r.error);
    }
    const link = isReviewLink(r.data.link) ? r.data.link : null;
    const version = r.data.version as VersionInfo;
    if (isPlanRecord(r.data.plan)) onSent({ plan: r.data.plan, link, version });
    setSent({ link, version: version.version });
    refreshPlanAttention();
  }

  if (sent) {
    const url = sent.link?.token ? reviewUrl(sent.link.token) : "";
    return (
      <Sheet
        titleId="send-plan-title"
        title="Sent to the client"
        onClose={onClose}
        footer={
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className={primaryButton}>
              Done
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-sm text-zinc-800">
            <Check size={18} className="mt-px shrink-0 text-green-600" aria-hidden />
            {`Version ${sent.version} is ready for the client.`}
          </p>
          {url ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Review link" className={`${inputClass} min-w-0 flex-1 font-mono text-xs`} />
                <CopyButton text={url} label="Copy the review link" primary>
                  Copy link
                </CopyButton>
                <a href={url} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                  <ExternalLink size={14} aria-hidden /> Open
                </a>
              </div>
              <p className="text-sm text-zinc-600">
                {"Nothing was emailed: send the link to the client yourself. They don't need an account"}
                {sent.link?.hasPassword ? ", only the link's password." : "."}
              </p>
            </>
          ) : (
            <p className="text-sm text-zinc-600">The review link is in the Review tab.</p>
          )}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet
      titleId="send-plan-title"
      title="Send to client"
      subtitle={<span>{`Version ${next}`}</span>}
      onClose={onClose}
      busy={busy}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {error && (
            <p className="mr-auto text-sm text-rose-700" role="alert">
              {error}
            </p>
          )}
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>
            Cancel
          </button>
          <button type="button" onClick={send} disabled={busy} className={primaryButton}>
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Send size={15} aria-hidden />}
            {kind === "final" ? `Send the final version` : `Send version ${next}`}
          </button>
        </div>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-5">
          {canFinal ? (
            <fieldset>
              <legend className={labelClass}>What the client gets</legend>
              <div className="grid gap-2">
                {(
                  [
                    ["final", "The final version", `The plan as it will run, with the changes they asked for. Their approval of version ${rec.approvedVersion} stands: there's nothing more to approve.`],
                    ["review", "A version to review", "They approve it or ask for changes again."],
                  ] as const
                ).map(([k, label, hint]) => (
                  <label
                    key={k}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${kind === k ? "border-green-600 bg-green-50 ring-1 ring-green-600" : "border-zinc-200 bg-white hover:bg-zinc-50"}`}
                  >
                    <input type="radio" name="send-kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="mt-1 accent-green-600" />
                    <span>
                      <span className="block text-sm font-medium text-zinc-900">{label}</span>
                      <span className="block text-xs text-zinc-500">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p className="text-sm text-zinc-700">
              The client opens the link without an account. They read the plan, comment on any part or line, suggest new wording, and approve it or ask for
              changes.
            </p>
          )}

          {latest > 0 && (
            <div className="text-sm text-zinc-700">
              {edits === null ? (
                <p className="text-zinc-500">{`Checking what changed since version ${latest}…`}</p>
              ) : edits === 0 ? (
                <p>{`Nothing changed since version ${latest}.`}</p>
              ) : (
                <details className="rounded-lg border border-zinc-200 px-3 py-2">
                  <summary className="cursor-pointer font-medium">{`${plural(edits, "change")} since version ${latest}`}</summary>
                  <div className="mt-2 max-h-80 overflow-y-auto">{diff && <DiffView diff={diff} empty="Nothing changed." />}</div>
                </details>
              )}
              <p className="mt-1 text-xs text-zinc-500">The client sees what changed at the top of the plan.</p>
            </div>
          )}

          {errors > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
              {`The checks found ${plural(errors, "error")} in this plan. The client sees it as it is: fix them first, or send it anyway.`}
            </p>
          )}

          <div>
            <label htmlFor="send-note" className={labelClass}>
              Note to the client (optional)
            </label>
            <textarea
              id="send-note"
              value={note}
              maxLength={NOTE_CHARS}
              rows={3}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What changed, or what to look at first"
              className={textareaClass}
            />
          </div>

          {!hasLink && (
            <div>
              <label htmlFor="send-password" className={labelClass}>
                Password (optional)
              </label>
              <input
                id="send-password"
                type="password"
                autoComplete="new-password"
                value={password}
                maxLength={LINK_PASSWORD_MAX}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
              />
              <p className="mt-1 text-xs text-zinc-500">
                {data?.previousPassword
                  ? `Leave it empty to keep the old link's password. ${LINK_PASSWORD_MIN} to ${LINK_PASSWORD_MAX} characters.`
                  : `Leave it empty for a link anyone who has it can open. ${LINK_PASSWORD_MIN} to ${LINK_PASSWORD_MAX} characters.`}
              </p>
            </div>
          )}

          <p className="text-xs text-zinc-500">
            {"The client doesn't see the team notes, the brief, the checks or the plan's history. Nothing is emailed: you copy the link and send it to them."}
          </p>
        </fieldset>
      </form>
    </Sheet>
  );
}

// ---------- The Review tab ----------

export function ReviewTab({
  rec,
  review,
  threads,
  canEdit,
  versionPlans,
  focus,
  onPlan,
  onSend,
  onShow,
}: {
  rec: PlanRecord;
  review: PlanReviewState;
  threads: Thread[];
  canEdit: boolean;
  versionPlans: VersionPlans;
  // A comment to bring into view (from the plan's comment counts).
  focus: { threadId: string; at: number } | null;
  onPlan: (rec: PlanRecord) => void;
  onSend: () => void;
  onShow: (target: string) => void;
}) {
  if (!review.data) {
    return review.error ? (
      <p className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
        {review.error}{" "}
        <button type="button" onClick={review.reload} className="font-medium underline">
          Try again
        </button>
      </p>
    ) : (
      <div className="flex items-center gap-2 py-12 text-zinc-400">
        <Loader2 size={18} className="animate-spin" aria-hidden />
        <span className="text-sm">Loading…</span>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <LinkCard
        rec={rec}
        link={review.data.link}
        previousPassword={review.data.previousPassword}
        canEdit={canEdit}
        onLink={review.setLink}
        onSend={onSend}
      />
      <CommentsCard
        rec={rec}
        threads={threads}
        canEdit={canEdit}
        focus={focus}
        onComments={review.putComments}
        onDropped={review.dropComments}
        onPlan={onPlan}
        onShow={onShow}
      />
      <VersionsCard rec={rec} versions={review.data.versions} versionPlans={versionPlans} />
    </div>
  );
}

function LinkCard({
  rec,
  link,
  previousPassword,
  canEdit,
  onLink,
  onSend,
}: {
  rec: PlanRecord;
  link: ReviewLink | null;
  previousPassword: boolean;
  canEdit: boolean;
  onLink: (link: ReviewLink | null) => void;
  onSend: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [settingPassword, setSettingPassword] = useState(false);
  const [password, setPassword] = useState("");

  async function post(body: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const r = await sendJson("POST", "/api/campaign-plans/review", { id: rec.id, ...body });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    const next = isReviewLink(r.data.link) ? r.data.link : null;
    onLink(next);
    setSettingPassword(false);
    setPassword("");
    // A new link keeps the old one's password: say which it is.
    if (body.reset === true && next) {
      setNotice(
        next.hasPassword
          ? "New link made. It asks for the same password as the old one: send the client the new link."
          : "New link made, without a password: anyone who has it can open the plan."
      );
    }
  }

  const url = link?.token ? reviewUrl(link.token) : "";
  return (
    <section className={card}>
      <h3 className="text-base font-semibold text-zinc-900">Review link</h3>
      {rec.sentVersion === null ? (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-zinc-600">
            Not sent yet. Send to client keeps the plan as it is now as version 1 and makes a link the client opens without an account.
          </p>
          {canEdit && (
            <button type="button" onClick={onSend} className={primaryButton}>
              <Send size={15} aria-hidden /> Send to client
            </button>
          )}
        </div>
      ) : link ? (
        <>
          {url ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Review link" className={`${inputClass} min-w-0 flex-1 font-mono text-xs`} />
              <CopyButton text={url} label="Copy the review link">
                Copy link
              </CopyButton>
              <a href={url} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                <ExternalLink size={14} aria-hidden /> Open
              </a>
            </div>
          ) : (
            <p className="mt-2 text-sm text-zinc-500">Analysts and admins can copy the link.</p>
          )}
          <p className="mt-2 text-xs text-zinc-500">
            {[
              `Made ${formatWhen(link.createdAt)}${link.createdBy ? ` by ${link.createdBy}` : ""}.`,
              link.lastOpenedAt ? `Opened ${formatWhen(link.lastOpenedAt)}.` : "Not opened yet.",
              link.hasPassword ? "Needs a password." : "No password.",
            ].join(" ")}
          </p>
          {notice && (
            <p className="mt-2 flex items-start gap-2 text-sm text-zinc-700" role="status">
              <Check size={16} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
              {notice}
            </p>
          )}
          {canEdit && !settingPassword && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => setSettingPassword(true)} disabled={busy} className={smallButton}>
                {link.hasPassword ? "Change the password" : "Set a password"}
              </button>
              {link.hasPassword && (
                <button
                  type="button"
                  onClick={() => post({ action: "link", password: null }, "Remove the password? Anyone with the link can then open the plan.")}
                  disabled={busy}
                  className={smallButton}
                >
                  Remove the password
                </button>
              )}
              <button
                type="button"
                onClick={() => post({ action: "link", reset: true }, "Make a new link? The current one stops working, so send the client the new one.")}
                disabled={busy}
                className={smallButton}
              >
                New link
              </button>
              <button
                type="button"
                onClick={() => post({ action: "unlink" }, "Turn the link off? The client can't open the plan until you make a new link.")}
                disabled={busy}
                className={`${smallButton} hover:text-rose-700`}
              >
                Turn off
              </button>
            </div>
          )}
          {canEdit && settingPassword && (
            <form
              className="mt-3 flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (password.length < LINK_PASSWORD_MIN) return setError(`Use a password of at least ${LINK_PASSWORD_MIN} characters.`);
                void post({ action: "link", password });
              }}
            >
              <div className="min-w-48 flex-1">
                <label htmlFor="link-password" className={labelClass}>
                  New password
                </label>
                <input
                  id="link-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  maxLength={LINK_PASSWORD_MAX}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputClass}
                  autoFocus
                />
              </div>
              <button type="submit" disabled={busy || !password} className={primaryButton}>
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setSettingPassword(false);
                  setPassword("");
                  setError(null);
                }}
                className={secondaryButton}
              >
                Cancel
              </button>
              <p className="w-full text-xs text-zinc-500">Anyone who opened the link before enters the new password.</p>
            </form>
          )}
        </>
      ) : (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-zinc-600">
            {"The link is off: the client can't open the plan."}
            {previousPassword ? " A new link asks for the same password as the old one." : ""}
          </p>
          {canEdit && (
            <button type="button" onClick={() => post({ action: "link", reset: true })} disabled={busy} className={secondaryButton}>
              Make a new link
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="mt-2 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

// The thread's latest activity: its last reply, or the comment itself.
const lastAt = (t: Thread) => t.replies[t.replies.length - 1]?.createdAt ?? t.root.createdAt;

function CommentsCard({
  rec,
  threads,
  canEdit,
  focus,
  onComments,
  onDropped,
  onPlan,
  onShow,
}: {
  rec: PlanRecord;
  threads: Thread[];
  canEdit: boolean;
  focus: { threadId: string; at: number } | null;
  onComments: (list: ReviewComment[]) => void;
  onDropped: (ids: string[]) => void;
  onPlan: (rec: PlanRecord) => void;
  onShow: (target: string) => void;
}) {
  const [view, setView] = useState<"open" | "resolved">("open");
  // A comment brought into view is an open one.
  const [seenFocus, setSeenFocus] = useState(focus?.at ?? 0);
  if (focus && focus.at !== seenFocus) {
    setSeenFocus(focus.at);
    setView("open");
  }
  useEffect(() => {
    if (!focus) return;
    const el = document.getElementById(`thread-${focus.threadId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("ring-2", "ring-green-400", "ring-offset-2");
    const timer = window.setTimeout(() => el.classList.remove("ring-2", "ring-green-400", "ring-offset-2"), 1600);
    return () => window.clearTimeout(timer);
  }, [focus]);

  const open = threads.filter(isOpen).sort((a, b) => Number(needsTeam(b)) - Number(needsTeam(a)) || (lastAt(a) < lastAt(b) ? 1 : -1));
  const resolved = threads.filter((t) => !isOpen(t)).sort((a, b) => ((a.root.resolvedAt ?? "") < (b.root.resolvedAt ?? "") ? 1 : -1));
  const shown = view === "open" ? open : resolved;
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-semibold text-zinc-900">Comments</h3>
        <div className="flex gap-1" role="group" aria-label="Comments to show">
          {(
            [
              ["open", "Open", open.length],
              ["resolved", "Resolved", resolved.length],
            ] as const
          ).map(([v, label, n]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium ${view === v ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}
            >
              {label}
              <span className={`rounded-full px-1.5 text-xs ${view === v ? "bg-white/20" : "bg-zinc-100"}`}>{n}</span>
            </button>
          ))}
        </div>
      </div>
      {threads.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-500">
          {"No comments yet. The client's comments, the wording they suggest and their replies show here; your replies show on their page."}
        </p>
      ) : shown.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-500">{view === "open" ? "Nothing open: every comment is resolved." : "No resolved comments yet."}</p>
      ) : (
        <div className="mt-3 space-y-3">
          {shown.map((t) => (
            <ThreadView
              key={t.root.id}
              thread={t}
              viewer="team"
              currentVersion={rec.sentVersion}
              replyAction={canEdit ? (r) => <DeleteComment rec={rec} comment={r} replies={0} onDropped={onDropped} onComments={onComments} /> : undefined}
            >
              <TeamThreadActions rec={rec} thread={t} canEdit={canEdit} onComments={onComments} onDropped={onDropped} onPlan={onPlan} onShow={onShow} />
            </ThreadView>
          ))}
        </div>
      )}
    </section>
  );
}

function TeamThreadActions({
  rec,
  thread,
  canEdit,
  onComments,
  onDropped,
  onPlan,
  onShow,
}: {
  rec: PlanRecord;
  thread: Thread;
  canEdit: boolean;
  onComments: (list: ReviewComment[]) => void;
  onDropped: (ids: string[]) => void;
  onPlan: (rec: PlanRecord) => void;
  onShow: (target: string) => void;
}) {
  const { root } = thread;
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the line says now, when it changed since the client commented.
  const [changedTo, setChangedTo] = useState<string | null>(null);
  const open = isOpen(thread);
  const inPlan = locateTarget(rec.plan, root.target) !== null;
  const canApply = canEdit && open && Boolean(root.suggestion) && !root.appliedAt && parseTarget(root.target)?.kind === "line";

  async function act(action: "reply" | "resolve" | "reopen" | "apply", extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError(null);
    const r = await sendJson("POST", "/api/campaign-plans/comments", { id: rec.id, commentId: root.id, action, ...extra });
    setBusy(false);
    if (!r.ok) {
      if (isPlanRecord(r.data.plan)) onPlan(r.data.plan);
      if (r.data.code === "changed" && typeof r.data.current === "string") return setChangedTo(r.data.current);
      return setError(r.error);
    }
    onComments([r.data.comment, r.data.reply].filter(isComment));
    if (isPlanRecord(r.data.plan)) onPlan(r.data.plan);
    if (action === "reply") {
      setText("");
      setReplying(false);
    }
    setChangedTo(null);
    refreshPlanAttention();
  }

  return (
    <div className="mt-3 space-y-2">
      {changedTo !== null && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p>That line changed since the client commented. It now says:</p>
          <p className="mt-1 whitespace-pre-wrap font-medium wrap-anywhere">{changedTo}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => act("apply", { confirm: true })} disabled={busy} className={smallButton}>
              {"Use the client's wording"}
            </button>
            <button type="button" onClick={() => setChangedTo(null)} disabled={busy} className={smallButton}>
              Keep it
            </button>
          </div>
        </div>
      )}
      {replying && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void act("reply", { body: text });
          }}
        >
          <label htmlFor={`reply-${root.id}`} className="sr-only">
            Reply to the client
          </label>
          <textarea
            id={`reply-${root.id}`}
            value={text}
            maxLength={COMMENT_CHARS}
            rows={3}
            onChange={(e) => setText(e.target.value)}
            placeholder="Reply to the client"
            className={textareaClass}
            autoFocus
          />
          <p className="mt-1 text-xs text-zinc-500">The client sees replies on the review page.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !text.trim()} className={`${primaryButton} px-3 py-1.5 text-xs`}>
              {busy && <Loader2 size={13} className="animate-spin" aria-hidden />}
              Send reply
            </button>
            <button
              type="button"
              onClick={() => {
                setReplying(false);
                setText("");
              }}
              disabled={busy}
              className={smallButton}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {needsTeam(thread) && <Chip tone="amber">Waiting for an answer</Chip>}
        {canApply && (
          <button type="button" onClick={() => act("apply")} disabled={busy} className={smallButton} title="Puts the client's wording into the plan and resolves the comment">
            <Check size={13} aria-hidden /> Accept the wording
          </button>
        )}
        {canEdit && open && !replying && (
          <button type="button" onClick={() => setReplying(true)} disabled={busy} className={smallButton}>
            Reply
          </button>
        )}
        {canEdit && (
          <button type="button" onClick={() => act(open ? "resolve" : "reopen")} disabled={busy} className={smallButton}>
            {open ? "Resolve" : "Reopen"}
          </button>
        )}
        {inPlan && (
          <button type="button" onClick={() => onShow(root.target)} className="text-xs font-medium text-green-700 hover:underline">
            Show in plan
          </button>
        )}
        {canEdit && <DeleteComment rec={rec} comment={root} replies={thread.replies.length} onDropped={onDropped} onComments={onComments} />}
      </div>
      {error && (
        <p className="text-xs text-rose-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// Deletes a comment from both sides once the person confirms: a thread's
// first comment (`replies` of its own go with it) or one reply.
function DeleteComment({
  rec,
  comment,
  replies,
  onDropped,
  onComments,
}: {
  rec: PlanRecord;
  comment: ReviewComment;
  replies: number;
  onDropped: (ids: string[]) => void;
  onComments: (list: ReviewComment[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reply = comment.parentId !== null;

  async function remove() {
    const what = reply
      ? "this reply"
      : replies === 1
        ? "this comment and its reply"
        : replies > 1
          ? `this comment and its ${plural(replies, "reply", "replies")}`
          : "this comment";
    if (!window.confirm(`Delete ${what}? ${reply || replies === 0 ? "It goes" : "They go"} from the client's page too, and can't be brought back.`)) return;
    setBusy(true);
    setError(null);
    const r = await sendJson("POST", "/api/campaign-plans/comments", { id: rec.id, commentId: comment.id, action: "delete" });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    const ids = Array.isArray(r.data.deleted) ? r.data.deleted.filter((x): x is string => typeof x === "string") : [];
    onDropped(ids.length > 0 ? ids : [comment.id]);
    if (isComment(r.data.comment)) onComments([r.data.comment]);
    refreshPlanAttention();
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={remove}
        disabled={busy}
        aria-label={reply ? `Delete the reply by ${comment.authorName}` : `Delete the comment by ${comment.authorName}`}
        className={reply ? "inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-rose-700 disabled:opacity-50" : smallButton}
      >
        {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Trash2 size={13} aria-hidden />}
        Delete
      </button>
      {error && (
        <span className="text-xs text-rose-700" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

function VersionsCard({ rec, versions, versionPlans }: { rec: PlanRecord; versions: VersionInfo[]; versionPlans: VersionPlans }) {
  const { plans, failed, load } = versionPlans;
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | "now">("now");
  const a = from ?? versions[0]?.version ?? null;
  useEffect(() => {
    if (a !== null) load(a);
    if (typeof to === "number") load(to);
  }, [a, to, load]);
  const now = useMemo(() => clientPlan(rec.plan), [rec.plan]);
  const before = a !== null ? plans[a] : undefined;
  const after = to === "now" ? now : plans[to];
  const diff = useMemo(() => (before && after ? diffPlans(before, after) : null), [before, after]);
  const broken = (a !== null && failed.includes(a)) || (typeof to === "number" && failed.includes(to));

  return (
    <section className={card}>
      <h3 className="text-base font-semibold text-zinc-900">Versions</h3>
      {versions.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">No versions yet. Each time the plan goes to the client, the copy they see is kept here.</p>
      ) : (
        <>
          <ol className="mt-2 divide-y divide-zinc-100">
            {versions.map((v) => (
              <li key={v.version} className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-zinc-900">{`Version ${v.version}`}</span>
                  <Chip tone={v.kind === "final" ? "green" : "zinc"}>{v.kind === "final" ? "Final" : "For review"}</Chip>
                  {rec.approvedVersion === v.version && (
                    <Chip tone="green">
                      <Check size={12} aria-hidden /> Approved
                    </Chip>
                  )}
                  <span className="text-xs text-zinc-500">{`Sent ${formatWhen(v.createdAt)}${v.sentBy ? ` by ${v.sentBy}` : ""}`}</span>
                </div>
                {v.note && <p className="mt-0.5 whitespace-pre-wrap text-xs text-zinc-600 wrap-anywhere">{`Note to the client: ${v.note}`}</p>}
              </li>
            ))}
          </ol>
          <div className="mt-3 border-t border-zinc-200 pt-4">
            <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-700">
              <span>What changed from</span>
              <select value={a ?? ""} onChange={(e) => setFrom(Number(e.target.value))} className={selectClass} aria-label="From version">
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    {`version ${v.version}`}
                  </option>
                ))}
              </select>
              <span>to</span>
              <select
                value={String(to)}
                onChange={(e) => setTo(e.target.value === "now" ? "now" : Number(e.target.value))}
                className={selectClass}
                aria-label="To version"
              >
                <option value="now">the plan now</option>
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    {`version ${v.version}`}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-3">
              {a === to ? (
                <p className="text-sm text-zinc-500">Pick two different versions.</p>
              ) : broken ? (
                <p className="text-sm text-rose-700">
                  {"Couldn't load that version."}{" "}
                  <button
                    type="button"
                    onClick={() => {
                      if (a !== null) load(a);
                      if (typeof to === "number") load(to);
                    }}
                    className="font-medium underline"
                  >
                    Try again
                  </button>
                </p>
              ) : !diff ? (
                <div className="flex items-center gap-2 text-zinc-400">
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                  <span className="text-sm">Loading…</span>
                </div>
              ) : (
                <DiffView diff={diff} empty="Nothing changed." />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
