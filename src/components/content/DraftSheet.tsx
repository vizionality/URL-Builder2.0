"use client";

// One saved draft (or a new one written here): its approval (send, approve
// or ask for changes, mark as posted), its preview, checklist and tagged
// link, editing, results once posted, history and delete. Viewers can read
// and copy it; approvers who are viewers approve without editing.
import { useEffect, useRef, useState } from "react";
import { Check, Link2, Loader2, Sparkles, Trash2 } from "lucide-react";
import { api } from "@/lib/client-scope";
import {
  LINK_TOKEN,
  PLATFORMS,
  PLATFORM_IDS,
  checkDraft,
  checkLink,
  cleanCampaign,
  defaultCampaign,
  fillLink,
  randomTag,
  taggedLink,
  utmContentFor,
  type DraftAction,
  type DraftEvent,
  type Platform,
  type PostResult,
  type ResultsState,
  type ReviewRights,
  type SavedDraft,
  type Voice,
} from "@/lib/content";
import { refreshContentAttention } from "@/lib/use-content-attention";
import { DraftChecklist } from "./DraftChecklist";
import { PostPreview, foldNote } from "./PostPreview";
import { DraftHistory, PostResults, ReviewBox, type StepBusy } from "./ReviewBox";
import { CopyButton, PlatformMark, Sheet, StatusBadge, ViewToggle, inputClass, labelClass, secondaryButton, selectClass, sendJson } from "./ui";
import { formatWhen } from "@/lib/dates";

type Form = { platform: Platform; topic: string; body: string; linkUrl: string; campaign: string };

const formOf = (d: SavedDraft | null, platform: Platform): Form =>
  d
    ? { platform: d.platform, topic: d.topic, body: d.body, linkUrl: d.linkUrl ?? "", campaign: d.campaign ?? "" }
    : { platform, topic: "", body: "", linkUrl: "", campaign: "" };

const fmt = (n: number) => n.toLocaleString("en-US");

// After saving edits: what happened to the approval.
function savedMessage(before: SavedDraft, after: SavedDraft): string {
  if (before.status === "approved" && after.status === "draft") return "Saved. Changing the post took the approval back.";
  if (after.status === "in_review") return "Saved. It's still waiting for approval.";
  if (after.status === "changes_requested") return "Saved. Send it for approval again when it's ready.";
  return "Saved.";
}

export function DraftSheet({
  draft,
  newPlatform,
  voice,
  clientName,
  rights,
  result,
  resultsState,
  onClose,
  onSaved,
  onDeleted,
}: {
  // null: a new draft written here.
  draft: SavedDraft | null;
  newPlatform: Platform;
  voice: Voice;
  clientName: string;
  rights: ReviewRights;
  // GA4 results, for posted drafts.
  result: PostResult | null;
  resultsState: ResultsState | null;
  onClose: () => void;
  onSaved: (d: SavedDraft) => void;
  onDeleted: (id: string) => void;
}) {
  const canEdit = rights.canEdit;
  const [current, setCurrent] = useState<SavedDraft | null>(draft);
  const [form, setForm] = useState<Form>(() => formOf(draft, newPlatform));
  const [view, setView] = useState<"desktop" | "phone">("desktop");
  const [busy, setBusy] = useState<StepBusy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [history, setHistory] = useState<{ key: string; events: DraftEvent[] | null; error: string | null } | null>(null);
  // A new draft's tag, picked once so its link stays the same while typing.
  const [tag] = useState(() => randomTag(crypto.getRandomValues(new Uint8Array(5))));
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setMessage(null);
  };
  const status = current?.status ?? "draft";
  // What went out stays as it went out.
  const editable = canEdit && status !== "posted";
  const spec = PLATFORMS[form.platform];
  const link = checkLink(form.linkUrl);
  const linkUrl = link.ok ? link.url : null;
  const campaign = cleanCampaign(form.campaign) || (linkUrl ? defaultCampaign(form.topic || form.body, new Date()) : "");
  const utmContent = current?.utmContent ?? utmContentFor(form.platform, form.topic || form.body, tag);
  const tagged = linkUrl && campaign ? taggedLink({ linkUrl, platform: form.platform, campaign, utmContent }) : null;
  const text = fillLink(form.body, tagged);
  const items = checkDraft({ body: form.body, platform: form.platform, avoid: voice.avoid, link: tagged });
  const dirty = editable && JSON.stringify(form) !== JSON.stringify(formOf(current, newPlatform));
  const valid = form.body.trim().length > 0 && link.ok;
  const canSave = editable && valid && !busy;
  const name = voice.authorName || clientName;

  // The history, again after every change.
  const draftId = current?.id ?? null;
  const version = current?.updatedAt ?? null;
  const historyKey = draftId ? `${draftId}|${version}` : "";
  useEffect(() => {
    if (!draftId) return;
    const key = `${draftId}|${version}`;
    const ac = new AbortController();
    fetch(api(`/api/content/history?id=${encodeURIComponent(draftId)}`), { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load the history.");
        setHistory({ key, events: Array.isArray(d.events) ? (d.events as DraftEvent[]) : [], error: null });
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setHistory({ key, events: null, error: e instanceof Error ? e.message : "Couldn't load the history." });
      });
    return () => ac.abort();
  }, [draftId, version]);
  const shownHistory = history?.key === historyKey ? history : null;

  const close = () => {
    if (busy) return;
    if (dirty && !window.confirm("Discard your changes to this draft?")) return;
    onClose();
  };

  const fields = () => ({ platform: form.platform, topic: form.topic, body: form.body, linkUrl: form.linkUrl.trim(), campaign: form.campaign });

  function applySaved(d: SavedDraft, note: string | null) {
    setCurrent(d);
    setForm(formOf(d, newPlatform));
    setMessage(note);
    setConfirmDelete(false);
    onSaved(d);
  }

  async function request(kind: StepBusy, method: "POST" | "PATCH", body: Record<string, unknown>, note: (d: SavedDraft) => string): Promise<boolean> {
    setBusy(kind);
    setError(null);
    setMessage(null);
    const r = await sendJson(method, "/api/content/drafts", body);
    setBusy(null);
    if (r.ok) {
      applySaved(r.data.draft as SavedDraft, note(r.data.draft as SavedDraft));
      refreshContentAttention();
      return true;
    }
    setError(r.error);
    // Someone changed it meanwhile: show their version.
    if (r.status === 409 && r.data.draft) applySaved(r.data.draft as SavedDraft, null);
    return false;
  }

  function save() {
    if (current) return request("save", "PATCH", { id: current.id, expectedUpdatedAt: current.updatedAt, ...fields() }, (d) => savedMessage(current, d));
    return request("save", "POST", { ...fields(), utmContent }, () => "Saved.");
  }

  // A step. Sending and approving take the edits with them: what's approved is
  // what's on screen.
  function step(action: DraftAction, extra: Record<string, unknown>, note: string): Promise<boolean> {
    if (!current) return request(action, "POST", { ...fields(), utmContent, action, ...extra }, () => note);
    const edits = dirty && (action === "submit" || action === "approve") ? fields() : {};
    return request(action, "PATCH", { id: current.id, expectedUpdatedAt: current.updatedAt, action, ...edits, ...extra }, () => note);
  }

  async function remove() {
    if (!current) return;
    setBusy("delete");
    setError(null);
    const r = await sendJson("DELETE", "/api/content/drafts", { id: current.id });
    setBusy(null);
    if (!r.ok && r.status !== 404) {
      setConfirmDelete(false);
      // Someone marked it as posted meanwhile: show it as it is now.
      if (r.status === 409 && r.data.draft) applySaved(r.data.draft as SavedDraft, null);
      return setError(r.error);
    }
    refreshContentAttention();
    onDeleted(current.id);
  }

  function insertLink() {
    const el = bodyRef.current;
    const at = el ? el.selectionStart : form.body.length;
    const before = form.body.slice(0, at);
    const after = form.body.slice(at);
    const pad = before && !before.endsWith("\n") ? "\n" : "";
    set("body", `${before}${pad}${LINK_TOKEN}${after.startsWith("\n") || !after ? "" : "\n"}${after}`);
    requestAnimationFrame(() => el?.focus());
  }

  // A hand-written draft without a topic goes by its first line.
  const firstLine = current?.body.split("\n").map((l) => l.trim()).find((l) => l && l !== LINK_TOKEN);
  const title = current ? current.topic || current.angle || firstLine || "Draft" : "New draft";
  return (
    <Sheet
      titleId="draft-title"
      title={title}
      subtitle={
        <>
          <PlatformMark platform={form.platform} size={14} />
          <span>{spec.label}</span>
          {current && <StatusBadge status={current.status} />}
          {current?.angle && <span>· {current.angle}</span>}
        </>
      }
      onClose={close}
      busy={busy !== null}
      footer={
        <div className="space-y-2">
          {error && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          {message && !error && (
            <p className="flex items-center gap-1.5 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
              <Check size={14} aria-hidden /> {message}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton text={text} label="Copy the post" disabled={!text.trim()} primary={status === "approved" || status === "posted"}>
              Copy post
            </CopyButton>
            {editable && (
              <button type="button" onClick={save} disabled={!canSave || (current !== null && !dirty)} className={secondaryButton}>
                {busy === "save" && <Loader2 size={14} className="animate-spin" aria-hidden />}
                {current ? "Save changes" : "Save draft"}
              </button>
            )}
            {editable && current && !confirmDelete && (
              <button type="button" onClick={() => setConfirmDelete(true)} disabled={busy !== null} className={`${secondaryButton} ml-auto text-red-700`}>
                <Trash2 size={14} aria-hidden /> Delete
              </button>
            )}
            {editable && current && confirmDelete && (
              <div className="ml-auto flex flex-wrap items-center gap-2 rounded-md bg-red-50 px-2 py-1.5 text-sm text-red-800" role="alert">
                <span>Delete this draft?</span>
                <button type="button" onClick={() => setConfirmDelete(false)} disabled={busy !== null} className={secondaryButton}>
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={remove}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-2 rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {busy === "delete" ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Trash2 size={14} aria-hidden />} Delete
                </button>
              </div>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {(current || canEdit) && (
          <ReviewBox
            key={`${current?.id ?? "new"}|${status}`}
            draft={current}
            platform={form.platform}
            rights={rights}
            dirty={dirty}
            valid={valid}
            busy={busy}
            onStep={step}
          />
        )}

        {current && status === "posted" && <PostResults draft={current} result={result} state={resultsState} />}

        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-900">Preview</h3>
            <ViewToggle value={view} onChange={setView} />
          </div>
          <div className="flex justify-center rounded-lg bg-zinc-50 p-3">
            <PostPreview platform={form.platform} text={text} name={name} headline={voice.authorHeadline} view={view} />
          </div>
          <p className="mt-1.5 text-[11px] text-zinc-500">{foldNote(form.platform, view)}</p>
        </section>

        <DraftChecklist
          items={items}
          pillars={current && (current.generationId || current.pillars.length) ? current.pillars : null}
          brandPillars={voice.pillars}
          pillarsNote="As VizionIQ wrote it. Edits since aren't read again."
        />

        {canEdit && status === "posted" && (
          <p className="rounded-md bg-zinc-50 px-3 py-2 text-sm text-zinc-600">It&apos;s marked as posted, so it stays as it went out. Undo posted to edit or delete it.</p>
        )}

        {editable && (
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-zinc-900">{current ? "Edit" : "Write the post"}</h3>
            <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
              <div>
                <label htmlFor="draft-platform" className={labelClass}>
                  Platform
                </label>
                <select id="draft-platform" value={form.platform} onChange={(e) => set("platform", e.target.value as Platform)} className={`${selectClass} py-2`}>
                  {PLATFORM_IDS.map((p) => (
                    <option key={p} value={p}>
                      {PLATFORMS[p].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="draft-topic" className={labelClass}>
                  Topic
                </label>
                <input id="draft-topic" value={form.topic} maxLength={500} onChange={(e) => set("topic", e.target.value)} className={inputClass} placeholder="What the post is about" />
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-end justify-between gap-2">
                <label htmlFor="draft-body" className="block text-xs font-medium text-zinc-600">
                  Post
                </label>
                {tagged && !form.body.includes(LINK_TOKEN) && !form.body.includes(tagged) && (
                  <button type="button" onClick={insertLink} className="inline-flex items-center gap-1 text-xs font-medium text-green-700 hover:underline">
                    <Link2 size={12} aria-hidden /> Insert link
                  </button>
                )}
              </div>
              <textarea
                id="draft-body"
                ref={bodyRef}
                rows={12}
                maxLength={10_000}
                value={form.body}
                onChange={(e) => set("body", e.target.value)}
                className={`${inputClass} leading-relaxed`}
                placeholder="Write the post here."
              />
              <p className="mt-1 flex flex-wrap justify-between gap-2 text-[11px] text-zinc-500">
                <span>{form.body.includes(LINK_TOKEN) ? `${LINK_TOKEN} becomes the tagged link when you copy.` : "Line breaks show as typed."}</span>
                <span className="tabular-nums">
                  {fmt([...text].length)}
                  {form.platform === "linkedin" ? ` of ${fmt(spec.maxChars)}` : ""} characters
                </span>
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="draft-link" className={labelClass}>
                  Link (optional)
                </label>
                <input
                  id="draft-link"
                  type="url"
                  inputMode="url"
                  value={form.linkUrl}
                  onChange={(e) => set("linkUrl", e.target.value)}
                  className={inputClass}
                  placeholder="https://"
                  aria-invalid={!link.ok}
                  aria-describedby={!link.ok ? "draft-link-error" : undefined}
                />
                {!link.ok && (
                  <p id="draft-link-error" className="mt-1 text-[11px] text-red-700">
                    {link.error}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="draft-campaign" className={labelClass}>
                  Campaign (utm_campaign)
                </label>
                <input
                  id="draft-campaign"
                  value={form.campaign}
                  maxLength={100}
                  onChange={(e) => set("campaign", e.target.value)}
                  className={`${inputClass} font-mono text-xs`}
                  placeholder={linkUrl ? defaultCampaign(form.topic || form.body, new Date()) : "Add a link first"}
                />
              </div>
            </div>
          </section>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-zinc-900">Tracking</h3>
          {tagged ? (
            <div className="flex items-start gap-2 rounded-md bg-zinc-50 px-3 py-2">
              <code className="min-w-0 flex-1 break-all text-xs text-zinc-700">{tagged}</code>
              <CopyButton text={tagged} label="Copy the tagged link" />
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No link. Add one to tag it for this post.</p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-zinc-500">utm_source / medium</dt>
            <dd className="text-zinc-900">
              {spec.utmSource} / social
            </dd>
            <dt className="text-zinc-500">utm_content</dt>
            <dd className="break-all font-mono text-xs leading-5 text-zinc-900">{utmContent}</dd>
            {current && (
              <>
                <dt className="text-zinc-500">Created</dt>
                <dd className="text-zinc-900">
                  {formatWhen(current.createdAt)}
                  {current.createdBy ? ` by ${current.createdBy}` : ""}
                  {current.generationId && (
                    <span className="ml-1 inline-flex items-center gap-0.5 text-xs text-violet-700">
                      <Sparkles size={11} aria-hidden /> drafted by VizionIQ
                    </span>
                  )}
                </dd>
                {current.updatedAt !== current.createdAt && (
                  <>
                    <dt className="text-zinc-500">Last change</dt>
                    <dd className="text-zinc-900">
                      {formatWhen(current.updatedAt)}
                      {current.updatedBy ? ` by ${current.updatedBy}` : ""}
                    </dd>
                  </>
                )}
              </>
            )}
          </dl>
        </section>

        {current && <DraftHistory events={shownHistory?.events ?? null} error={shownHistory?.error ?? null} />}
      </div>
    </Sheet>
  );
}
