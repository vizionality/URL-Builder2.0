"use client";

// The Launch tab (`?tab=launch`): what's left to set the plan's campaigns up
// and run them. Reminders by day (turn a campaign on when it starts, pause it
// the day after it ends, end the plan's changes to a campaign already running,
// the team's own dated steps), then the other steps in the plan's order
// (import the Google Ads Editor file, set each campaign up, put the tagged
// links on the Meta and LinkedIn ads, the plan's own checklist), each ticked
// with who and when, with a note. Below them the Editor file to download and
// the tagged links to copy or save to the Bulk Builder. Viewers read,
// download and copy. Nothing here is sent to an ad platform.
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, Check, Download, FileSpreadsheet, FolderPlus, Link2, ListChecks, Loader2, Plus, TriangleAlert } from "lucide-react";
import { CopyButton, PlatformChip, inputClass, labelClass, primaryButton, secondaryButton, selectClass, sendJson, smallButton, textareaClass } from "@/components/campaign-plans/ui";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadFile, utf16Le } from "@/lib/csv";
import { formatWhen } from "@/lib/dates";
import { SaveStatusLine } from "@/components/bulk/SaveStatusLine";
import { GoogleAdsCreateCard } from "@/components/campaign-plans/PlanGoogleAds";
import { MAX_PROJECTS, STORAGE_KEYS, useBulkProjects, useSaveStatus, useUtmOptions } from "@/lib/storage";
import { optionsAfterImport, saveRoom } from "@/lib/bulk-import";
import { regularProjects } from "@/lib/social-posts";
import { refreshPlanAttention } from "@/lib/use-plan-attention";
import { dayText } from "@/lib/campaign-plan-text";
import {
  EDITOR_LANGUAGES,
  REMINDER_LATE_DAYS,
  STEP_NOTE_CHARS,
  STEP_TEXT_CHARS,
  editorCampaigns,
  editorFile,
  editorFileName,
  editorText,
  isLaunchStatus,
  launchProgress,
  linkRows,
  newLinkRows,
  planProjectId,
  planProjectName,
  reminderState,
  savedPlanLinks,
  splitLaunch,
  taggedLinks,
  whenText,
  withPlanLinks,
  type LaunchItem,
  type ReminderState,
  type StepRecord,
  type TaggedLink,
} from "@/lib/campaign-plan-launch";
import type { Plan, PlanStatus } from "@/lib/campaign-plans";
import type { PlanRecord } from "@/lib/campaign-plan-store";

const card = "rounded-xl border border-zinc-200 bg-white p-5 shadow-sm";
const textButton = "text-xs font-medium text-green-700 hover:underline disabled:opacity-50";
const smallPrimary =
  "inline-flex items-center gap-1 rounded-md bg-green-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50";

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const isStepRecord = (v: unknown): v is StepRecord => typeof v === "object" && v !== null && typeof (v as { key?: unknown }).key === "string";

type LaunchLoad = { records: StepRecord[] | null; error: string | null; setup: boolean };

// The plan's saved launch steps (ticks, notes, the team's own steps), loaded
// with the plan so the tab can count the reminders due.
export function useLaunch(id: string, enabled: boolean) {
  const [state, setState] = useState<LaunchLoad>({ records: null, error: null, setup: false });
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetch(api(`/api/campaign-plans/launch?id=${encodeURIComponent(id)}`))
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!alive) return;
        if (r.ok && Array.isArray(d.records)) return setState({ records: d.records.filter(isStepRecord), error: null, setup: false });
        setState((s) => ({ ...s, error: typeof d.error === "string" ? d.error : "Couldn't load the launch steps. Try again.", setup: d.code === "setup" }));
      })
      .catch(() => alive && setState((s) => ({ ...s, error: "Couldn't reach the app. Try again.", setup: false })));
    return () => {
      alive = false;
    };
  }, [id, enabled, reloads]);
  // A step as the server saved it, or one that's gone.
  const put = useCallback((r: StepRecord) => setState((s) => ({ ...s, records: [...(s.records ?? []).filter((x) => x.key !== r.key), r] })), []);
  const drop = useCallback((key: string) => setState((s) => ({ ...s, records: s.records ? s.records.filter((x) => x.key !== key) : s.records })), []);
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  return { ...state, put, drop, reload };
}

export type Launch = ReturnType<typeof useLaunch>;

export function PlanLaunch({
  rec,
  launch,
  items,
  canEdit,
  today,
  onShowCampaign,
  onPlan,
}: {
  rec: PlanRecord;
  launch: Launch;
  items: LaunchItem[];
  canEdit: boolean;
  today: string;
  onShowCampaign: (campaignId: string) => void;
  onPlan: (rec: PlanRecord) => void;
}) {
  const plan = rec.plan;
  const links = useMemo(() => taggedLinks(plan), [plan]);
  return (
    <div className="space-y-4">
      <LaunchSteps rec={rec} launch={launch} items={items} canEdit={canEdit} today={today} onShowCampaign={onShowCampaign} />
      {editorCampaigns(plan).length > 0 && <GoogleAdsCreateCard rec={rec} today={today} onCreated={launch.reload} onPlan={onPlan} />}
      {editorCampaigns(plan).length > 0 && <EditorFileCard plan={plan} today={today} />}
      {links.length > 0 && <TaggedLinksCard rec={rec} links={links} canEdit={canEdit} />}
    </div>
  );
}

function statusLine(status: PlanStatus): string {
  if (isLaunchStatus(status)) {
    return `Reminders due show in the sidebar, under Needs you and in the daily email until someone ticks them (up to ${REMINDER_LATE_DAYS} days late).`;
  }
  if (status === "ended") return "The plan has ended, so its reminders no longer show in the sidebar or the daily email.";
  return "Its reminders show in the sidebar, under Needs you and in the daily email once the plan is Approved or Live.";
}

function LaunchSteps({
  rec,
  launch,
  items,
  canEdit,
  today,
  onShowCampaign,
}: {
  rec: PlanRecord;
  launch: Launch;
  items: LaunchItem[];
  canEdit: boolean;
  today: string;
  onShowCampaign: (campaignId: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  // The box someone just ticked or unticked shows it while it saves.
  const [ticking, setTicking] = useState<{ key: string; done: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const loaded = launch.records !== null;
  // Ticks, notes and the team's own steps need what's saved.
  const canTick = canEdit && loaded;

  if (!loaded && !launch.error) {
    return (
      <section className={card}>
        <div className="flex items-center gap-2 text-zinc-400">
          <Loader2 size={18} className="animate-spin" aria-hidden />
          <span className="text-sm">Loading the launch steps…</span>
        </div>
      </section>
    );
  }

  // One change, sent with the plan's id; the steps show what the server saved.
  async function post(key: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(key);
    setNotice(null);
    const r = await sendJson("POST", "/api/campaign-plans/launch", { id: rec.id, ...body });
    setBusy(null);
    if (r.ok) return r.data;
    setNotice(r.error);
    // Someone changed the plan or its steps since: show them as they are now.
    if (r.status === 409) launch.reload();
    return null;
  }

  const take = (d: Record<string, unknown> | null): boolean => {
    if (d && isStepRecord(d.record)) launch.put(d.record);
    return d !== null;
  };

  async function tick(item: LaunchItem, done: boolean) {
    setTicking({ key: item.key, done });
    const ok = take(await post(item.key, { action: "tick", key: item.key, done }));
    setTicking(null);
    if (ok) refreshPlanAttention();
  }

  async function saveNote(item: LaunchItem, note: string): Promise<boolean> {
    return take(await post(item.key, { action: "note", key: item.key, note }));
  }

  async function editOwn(item: LaunchItem, title: string, date: string | null): Promise<boolean> {
    const ok = take(await post(item.key, { action: "edit", key: item.key, title, date }));
    if (ok && date !== item.date) refreshPlanAttention();
    return ok;
  }

  async function removeOwn(item: LaunchItem) {
    if (!window.confirm(`Remove "${item.text}"?`)) return;
    if (await post(item.key, { action: "remove", key: item.key })) {
      launch.drop(item.key);
      refreshPlanAttention();
    }
  }

  async function addOwn(title: string, date: string | null, note: string): Promise<boolean> {
    const ok = take(await post("add", { action: "add", title, date, note }));
    if (ok) {
      setAdding(false);
      if (date) refreshPlanAttention();
    }
    return ok;
  }

  const { reminders, steps } = splitLaunch(items);
  const progress = launchProgress(items);
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const row = (item: LaunchItem) => (
    <StepRow
      key={item.key}
      item={item}
      today={today}
      canTick={canTick}
      busy={busy}
      ticking={ticking?.key === item.key ? ticking.done : null}
      onTick={tick}
      onNote={saveNote}
      onEdit={editOwn}
      onRemove={removeOwn}
      onShowCampaign={onShowCampaign}
    />
  );

  return (
    <>
      <section className={card} aria-labelledby="launch-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="launch-title" className="flex items-center gap-2 text-base font-semibold text-zinc-900">
              <ListChecks size={18} className="text-green-600" aria-hidden /> Going live
            </h2>
            <p className="mt-1 text-sm text-zinc-600">{statusLine(rec.status)}</p>
          </div>
          {canTick && !adding && (
            <button type="button" onClick={() => setAdding(true)} className={secondaryButton}>
              <Plus size={15} aria-hidden /> Add a step
            </button>
          )}
        </div>
        {progress.total > 0 && (
          <div className="mt-4">
            <p id="launch-progress" className="text-xs text-zinc-600">{`${progress.done.toLocaleString("en-US")} of ${plural(progress.total, "step")} done`}</p>
            <div
              className="mt-1.5 h-2 overflow-hidden rounded-full bg-zinc-100"
              role="progressbar"
              aria-labelledby="launch-progress"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
            >
              <div className="h-full rounded-full bg-green-600" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
        {launch.error && !loaded && (
          <div className={`mt-4 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm ${launch.setup ? "border-amber-200 bg-amber-50 text-amber-900" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
            <span className="min-w-0 flex-1">{launch.setup ? launch.error : `${launch.error} Until then the steps can't be ticked.`}</span>
            {!launch.setup && (
              <button type="button" onClick={launch.reload} className={smallButton}>
                Try again
              </button>
            )}
          </div>
        )}
        {notice && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
            <span className="flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-xs font-medium underline">
              Dismiss
            </button>
          </div>
        )}
        {adding && (
          <StepForm
            initial={{ title: "", date: "" }}
            withNote
            busy={busy === "add"}
            submitLabel="Add step"
            onCancel={() => setAdding(false)}
            onSubmit={(title, date, note) => addOwn(title, date, note)}
          />
        )}
      </section>

      {reminders.length > 0 && (
        <section className={card} aria-labelledby="launch-reminders">
          <h3 id="launch-reminders" className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
            <CalendarClock size={16} className="text-zinc-500" aria-hidden /> Reminders
          </h3>
          <p className="mt-1 text-xs text-zinc-500">
            {"By day: turn each campaign on when it starts and pause it once it ends, with the team's own dated steps."}
          </p>
          <ul className="mt-2 divide-y divide-zinc-100">{reminders.map(row)}</ul>
        </section>
      )}

      <section className={card} aria-labelledby="launch-steps">
        <h3 id="launch-steps" className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
          <Check size={16} className="text-zinc-500" aria-hidden /> Steps
        </h3>
        {steps.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">
            {rec.plan.campaigns.length > 0
              ? "Every step has a day, so they're all under Reminders."
              : "Add the plan's campaigns, and the steps to set each one up show here, with reminders to turn it on and pause it."}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-zinc-100">{steps.map(row)}</ul>
        )}
      </section>
    </>
  );
}

const STATE_STYLE: Record<ReminderState, string> = {
  done: "bg-zinc-100 text-zinc-500",
  today: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
  late: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  soon: "bg-zinc-100 text-zinc-600",
};

function StepRow({
  item,
  today,
  canTick,
  busy,
  ticking,
  onTick,
  onNote,
  onEdit,
  onRemove,
  onShowCampaign,
}: {
  item: LaunchItem;
  today: string;
  canTick: boolean;
  busy: string | null;
  // While its tick saves: what it's changing to.
  ticking: boolean | null;
  onTick: (item: LaunchItem, done: boolean) => Promise<void>;
  onNote: (item: LaunchItem, note: string) => Promise<boolean>;
  onEdit: (item: LaunchItem, title: string, date: string | null) => Promise<boolean>;
  onRemove: (item: LaunchItem) => Promise<void>;
  onShowCampaign: (campaignId: string) => void;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const done = item.doneAt !== null;
  const working = busy === item.key;
  const state = item.date ? reminderState(item, today) : null;
  const campaignId = item.campaignId;

  if (editing) {
    return (
      <li className="py-3">
        <StepForm
          initial={{ title: item.text, date: item.date ?? "" }}
          busy={working}
          submitLabel="Save"
          onCancel={() => setEditing(false)}
          onSubmit={async (title, date) => {
            const ok = await onEdit(item, title, date);
            if (ok) setEditing(false);
            return ok;
          }}
        />
      </li>
    );
  }

  return (
    <li className="flex items-start gap-3 py-3">
      <input
        type="checkbox"
        checked={ticking ?? done}
        disabled={!canTick || busy !== null}
        onChange={(e) => void onTick(item, e.target.checked)}
        aria-label={item.text}
        className="mt-0.5 h-4 w-4 shrink-0 accent-green-600"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`text-sm font-medium wrap-anywhere ${done ? "text-zinc-500" : "text-zinc-900"}`}>{item.text}</span>
          {item.date && state && (
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATE_STYLE[state]}`}>
              {state === "done" ? dayText(item.date) : `${dayText(item.date)} · ${whenText(item.date, today)}`}
            </span>
          )}
          {working && <Loader2 size={13} className="animate-spin text-zinc-400" aria-hidden />}
        </div>
        {!done && item.details.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-xs text-zinc-600">
            {item.details.map((d, i) => (
              <li key={i} className="wrap-anywhere">
                {d}
              </li>
            ))}
          </ul>
        )}
        {done && (
          <p className="mt-1 flex items-center gap-1 text-xs text-green-700">
            <Check size={12} aria-hidden />
            {`Done${item.doneBy ? ` by ${item.doneBy}` : ""}, ${formatWhen(item.doneAt)}`}
          </p>
        )}
        {item.own && item.addedBy && <p className="mt-1 text-xs text-zinc-400">{`Added by ${item.addedBy}`}</p>}
        {item.note && !noteOpen && <p className="mt-1.5 whitespace-pre-wrap rounded-md bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-700 wrap-anywhere">{item.note}</p>}
        {noteOpen ? (
          <NoteForm initial={item.note} busy={working} onCancel={() => setNoteOpen(false)} onSave={(note) => onNote(item, note)} />
        ) : (
          (canTick || campaignId) && (
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
              {canTick && (
                <button type="button" onClick={() => setNoteOpen(true)} disabled={busy !== null} className={textButton}>
                  {item.note ? "Edit note" : "Add a note"}
                </button>
              )}
              {canTick && item.own && (
                <button type="button" onClick={() => setEditing(true)} disabled={busy !== null} className={textButton}>
                  Edit
                </button>
              )}
              {canTick && item.own && (
                <button type="button" onClick={() => void onRemove(item)} disabled={busy !== null} className={textButton}>
                  Remove
                </button>
              )}
              {campaignId && (
                <button type="button" onClick={() => onShowCampaign(campaignId)} className={textButton}>
                  Show in plan
                </button>
              )}
            </div>
          )
        )}
      </div>
    </li>
  );
}

function NoteForm({ initial, busy, onCancel, onSave }: { initial: string; busy: boolean; onCancel: () => void; onSave: (note: string) => Promise<boolean> }) {
  const [text, setText] = useState(initial);
  const id = useId();
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onSave(text)) onCancel();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Note
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={STEP_NOTE_CHARS}
        rows={2}
        className={textareaClass}
        placeholder="For the team: who's doing it, what to check"
      />
      <div className="flex items-center gap-2">
        <button type="submit" disabled={busy} className={smallPrimary}>
          {text.trim() || !initial ? "Save note" : "Remove note"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={smallButton}>
          Cancel
        </button>
        <span className="ml-auto text-xs tabular-nums text-zinc-400">{`${text.length}/${STEP_NOTE_CHARS}`}</span>
      </div>
    </form>
  );
}

// The team's own step: what needs doing and, for a reminder, its day.
function StepForm({
  initial,
  withNote = false,
  busy,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  initial: { title: string; date: string };
  withNote?: boolean;
  busy: boolean;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (title: string, date: string | null, note: string) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(initial.title);
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState("");
  const id = useId();
  return (
    <form
      className="mt-4 space-y-3 rounded-lg border border-zinc-200 bg-zinc-50/60 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) void onSubmit(title, date || null, note);
      }}
    >
      <div>
        <label htmlFor={`${id}-title`} className={labelClass}>
          What needs doing
        </label>
        <input
          id={`${id}-title`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={STEP_TEXT_CHARS}
          className={inputClass}
          placeholder="Send the client the ad previews"
          required
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-[12rem_1fr] sm:items-end">
        <div>
          <label htmlFor={`${id}-date`} className={labelClass}>
            Day (optional)
          </label>
          <input id={`${id}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </div>
        <p className="text-xs text-zinc-500">
          {"With a day it's a reminder: it shows in the sidebar and the daily email from that day, once the plan is Approved or Live."}
        </p>
      </div>
      {withNote && (
        <div>
          <label htmlFor={`${id}-note`} className={labelClass}>
            Note (optional)
          </label>
          <textarea id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={STEP_NOTE_CHARS} rows={2} className={textareaClass} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !title.trim()} className={primaryButton}>
          {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------- The Google Ads Editor file ----------

function EditorFileCard({ plan, today }: { plan: Plan; today: string }) {
  const languageId = useId();
  // A plan has no language: English unless someone picks another, or none.
  const [language, setLanguage] = useState("en");
  const file = useMemo(() => editorFile(plan, today, { language: language || null }), [plan, today, language]);
  const notes = [...new Set(file.notes)];
  const parts = [
    plural(file.campaigns, "campaign"),
    plural(file.groups, "ad group"),
    plural(file.keywords, "keyword"),
    plural(file.negatives, "negative keyword"),
    plural(file.ads, "responsive search ad"),
    file.locations ? plural(file.locations, "location") : "",
    file.sitelinks ? plural(file.sitelinks, "sitelink") : "",
    file.callouts ? plural(file.callouts, "callout") : "",
    file.snippets ? plural(file.snippets, "structured snippet") : "",
    file.pins ? plural(file.pins, "pin") : "",
  ].filter(Boolean);
  function download() {
    // UTF-16 "Unicode text", tab-separated, as Google Ads Editor reads it.
    downloadFile(editorFileName(plan.title), utf16Le(editorText(file)), "text/csv;charset=utf-16le");
  }
  return (
    <section className={card} aria-labelledby="launch-editor">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 id="launch-editor" className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
            <FileSpreadsheet size={16} className="text-zinc-500" aria-hidden /> Google Ads Editor file
          </h3>
          <p className="mt-1 text-sm text-zinc-600">
            {
              "The plan's new Search campaigns, paused and on Google Search only, with their budgets, dates, bidding, language, countries, sitelinks, callouts, structured snippets, ad groups, keywords, negative keywords and responsive search ads with their pins. In Google Ads Editor, open the client's account, choose Import, then From file, and check the changes. Before you post them, set each campaign's location option (people in your locations) and answer Google's EU political ads question. Nothing runs until someone turns the campaigns on."
            }
          </p>
          <p className="mt-2 text-xs text-zinc-500">{parts.join(" · ")}</p>
          <div className="mt-3 flex items-center gap-2">
            <label htmlFor={languageId} className="text-xs font-medium text-zinc-600">
              Language
            </label>
            <select id={languageId} value={language} onChange={(e) => setLanguage(e.target.value)} className={selectClass}>
              {EDITOR_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
              <option value="">Set it in Editor</option>
            </select>
          </div>
        </div>
        <button type="button" onClick={download} disabled={file.campaigns === 0} className={primaryButton}>
          <Download size={15} aria-hidden /> Download
        </button>
      </div>
      {notes.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-zinc-100 pt-3">
          {notes.map((n) => (
            <li key={n} className="flex items-start gap-1.5 text-xs text-amber-800">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
              <span className="wrap-anywhere">{n}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- Tagged links (Meta and LinkedIn ads) ----------

function TaggedLinksCard({ rec, links, canEdit }: { rec: PlanRecord; links: TaggedLink[]; canEdit: boolean }) {
  const plan = rec.plan;
  const ready = links.flatMap((l) => (l.url ? [l.url] : []));
  const byCampaign = plan.campaigns.map((c) => ({ c, links: links.filter((l) => l.campaignId === c.id) })).filter((x) => x.links.length > 0);
  return (
    <section className={card} aria-labelledby="launch-links">
      <h3 id="launch-links" className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
        <Link2 size={16} className="text-zinc-500" aria-hidden /> Tagged links
      </h3>
      <p className="mt-1 text-sm text-zinc-600">
        {
          "Each Meta and LinkedIn ad's link, tagged so GA4 counts its visits as Paid Social under the campaign's name: source facebook or linkedin, medium paid_social and a utm_content of its own. Paste each into its ad's website URL."
        }
      </p>
      {ready.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <CopyButton text={ready.join("\n")} label="Copy all the tagged links">
            {`Copy all ${ready.length.toLocaleString("en-US")}`}
          </CopyButton>
          {canEdit && <SaveToBulk planId={rec.id} title={plan.title} links={links} />}
        </div>
      )}
      <div className="mt-4 space-y-4">
        {byCampaign.map(({ c, links: mine }) => (
          <div key={c.id}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-zinc-900 wrap-anywhere">{c.name.trim() || "Campaign without a name"}</span>
              <PlatformChip platform={c.platform} type={c.type} />
            </div>
            <ul className="mt-1.5 divide-y divide-zinc-100 rounded-lg border border-zinc-100">
              {mine.map((l) => (
                <li key={`${l.groupId}:${l.adId}`} className="px-3 py-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="text-xs font-medium text-zinc-700 wrap-anywhere">{[l.group.trim(), l.ad].filter(Boolean).join(" · ")}</span>
                    <code className="text-xs text-zinc-500 wrap-anywhere">{`utm_content=${l.content}`}</code>
                  </div>
                  {l.url ? (
                    <div className="mt-1 flex items-start gap-2">
                      <span className="min-w-0 flex-1 break-all font-mono text-xs text-zinc-600">{l.url}</span>
                      <CopyButton text={l.url} label={`Copy the link for ${l.ad}`} />
                    </div>
                  ) : (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-800">
                      <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
                      {l.problem}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// What Save to Bulk Builder says: while the account saves the links (from
// `at`, the links it adds), then how it went, or why nothing was added.
type Saved =
  | { kind: "saving"; at: number; urls: string[] }
  | { kind: "saved"; count: number }
  | { kind: "had" }
  | { kind: "full" }
  | { kind: "too_big" };

// The Bulk Builder's projects, whose save Save to Bulk Builder waits for.
const BULK_KEYS = [STORAGE_KEYS.bulkProjects];

// Saves the links to the plan's own Bulk Builder project (the same one each
// time, so saving again adds only new links) and their values to UTM Options,
// so the Bulk Builder lists them with the client's other links.
function SaveToBulk({ planId, title, links }: { planId: string; title: string; links: TaggedLink[] }) {
  const to = useClientPath();
  const [projects, setProjects] = useBulkProjects();
  const [, setOptions] = useUtmOptions();
  const bulkSave = useSaveStatus(BULK_KEYS);
  const [saved, setSaved] = useState<Saved | null>(null);
  const project = { id: planProjectId(planId), name: planProjectName(title) };
  const href = to(`/bulk?project=${encodeURIComponent(project.id)}`);

  // The change is applied again to the team's latest copy when it saves, which
  // may have changed since this page read it (another project added, so the
  // plan's no longer fits): once that copy saved, it says how it went.
  if (saved?.kind === "saving" && bulkSave.status?.state === "saved" && bulkSave.status.at >= saved.at) {
    const count = savedPlanLinks(projects, project.id, saved.urls);
    setSaved(count === null ? { kind: "full" } : { kind: "saved", count });
  }

  function save() {
    const rows = linkRows(
      links,
      links.map(() => crypto.randomUUID()),
      new Date().toISOString()
    );
    const has = projects.projects.some((p) => p.id === project.id);
    if (!has && regularProjects(projects).length >= MAX_PROJECTS) return setSaved({ kind: "full" });
    const adding = newLinkRows(projects, project.id, rows);
    if (adding.length === 0) return setSaved({ kind: "had" });
    if (saveRoom(projects, withPlanLinks(projects, project, rows, MAX_PROJECTS), adding.length) !== null) return setSaved({ kind: "too_big" });
    const at = Date.now();
    // Applied again to the team's latest copy when it saves: links it has
    // since are skipped, and the project limit is checked there too.
    setProjects((prev) => withPlanLinks(prev, project, rows, MAX_PROJECTS));
    setOptions((prev) => optionsAfterImport(prev, adding));
    setSaved({ kind: "saving", at, urls: adding.map((r) => r.generatedUrl) });
  }

  // While the links save, and when they didn't (kept in this browser with Try
  // again, or refused), as the Bulk Builder says it.
  const pending = saved?.kind === "saving" ? bulkSave.status : null;
  const open = (
    <Link href={href} className="font-medium text-green-700 hover:underline">
      Open it
    </Link>
  );
  return (
    <>
      <button type="button" onClick={save} disabled={pending !== null} className={secondaryButton}>
        <FolderPlus size={15} aria-hidden /> Save to Bulk Builder
      </button>
      {pending && pending.state !== "saved" && (
        <div className="basis-full">
          <SaveStatusLine status={pending} onRetry={bulkSave.retry} />
        </div>
      )}
      {saved && saved.kind !== "saving" && (
        <p className="basis-full text-xs text-zinc-600" role="status">
          {saved.kind === "saved" && (
            <>
              {`Saved ${plural(saved.count, "link")} to the Bulk Builder project "${project.name}", with the client's other links. `}
              {open}
            </>
          )}
          {saved.kind === "had" && (
            <>
              {`The Bulk Builder project "${project.name}" has these links already. `}
              {open}
            </>
          )}
          {saved.kind === "full" && (
            <>
              {`The Bulk Builder has ${MAX_PROJECTS} projects already. Delete one there, then save again. `}
              <Link href={to("/bulk")} className="font-medium text-green-700 hover:underline">
                Open the Bulk Builder
              </Link>
            </>
          )}
          {saved.kind === "too_big" && "The Bulk Builder holds too much to add these links. Remove some rows there, then save again."}
        </p>
      )}
    </>
  );
}
