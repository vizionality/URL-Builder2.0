"use client";

// Campaign Plans with Claude, in the browser (the route is /api/campaign-plans/ai):
// - a new plan drafted from a brief, in the format of a past plan, or imported
//   from a document: a .docx is read here, so the file never leaves the
//   browser, only its text goes on;
// - the panel on a plan that writes each ad group's copy and each campaign's
//   negatives and assets, three at a time, then picks images from the Media
//   Library that fit each ad group, and shortens lines over their limits
//   (admins let Claude see the client's Google Ads images there too);
// - the editors' Rewrite and Fix lines over the limit, which change the editor
//   (nothing saves until Save).
// Admins see what Claude cost this month; nobody else sees costs.
import { CustomerQuestions } from "@/components/CustomerQuestions";
import { questionsBlock } from "@/lib/customer-questions";
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, CircleDashed, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import { iconButton, inputClass, labelClass, primaryButton, secondaryButton, selectClass, sendJson, smallButton, textareaClass } from "@/components/campaign-plans/ui";
import type { SaveOutcome } from "@/components/campaign-plans/PlanEditors";
import { api, useClientSlug } from "@/lib/client-scope";
import { readJsonLines } from "@/lib/ndjson";
import { DOCX_MAX_BYTES, DocxError, docxText } from "@/lib/docx-text";
import { VOICE_LIMITS } from "@/lib/content";
import { formatWhen } from "@/lib/dates";
import { typeSpec } from "@/lib/campaign-plan-specs";
import { MAX_PICKS, TITLE_CHARS, campaignSettings, type CampaignSettings, type Plan, type PlanGroup, type PlanOp } from "@/lib/campaign-plans";
import { dateRangeText } from "@/lib/campaign-plan-text";
import { PICK_GROUPS_PER_CALL, pickJobs, type PickJob } from "@/lib/campaign-plan-images";
import {
  BRIEF_CHANNELS,
  BRIEF_LIMITS,
  IMPORT_CHARS,
  INSTRUCTION_CHARS,
  copyJobs,
  jobKey,
  sectionsOverLimit,
  type CopyJob,
  type OverLimitSection,
} from "@/lib/campaign-plan-ai";
import type { PlanListItem, PlanRecord } from "@/lib/campaign-plan-store";

const AI_PATH = "/api/campaign-plans/ai";
const money = (n: number) => `$${n.toFixed(2)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const isRecord = (v: unknown): v is PlanRecord => typeof v === "object" && v !== null && "plan" in v && "status" in v;

// The newer of two versions of a plan (Claude's answers can arrive out of order).
export function newerRecord(current: PlanRecord | null, next: PlanRecord): PlanRecord {
  if (!current || current.id !== next.id) return next;
  return Date.parse(current.updatedAt) > Date.parse(next.updatedAt) ? current : next;
}

// ---------- Whether Claude is set up, and what it cost ----------

export type AiUsage = { spent: number; cap: number };
// What Claude picks images from: the uploads, the client's linked Google Ads
// accounts, and whether an admin let Claude see their images.
// googleAccounts and metaAccounts: the client's linked ad accounts; one switch
// (googleAllowed, clients.claude_ads_images) covers both platforms' images.
export type PickSources = { uploads: number; googleAccounts: number; metaAccounts?: number; googleAllowed: boolean };

// How many linked ad accounts (Google Ads and Meta) Claude could see images from.
const adAccountsOf = (s: PickSources) => s.googleAccounts + (s.metaAccounts ?? 0);

// "Google Ads", "Meta" or "Google Ads and Meta", by which the client has linked.
function platformsOf(s: PickSources | null): string {
  const g = (s?.googleAccounts ?? 0) > 0;
  const m = (s?.metaAccounts ?? 0) > 0;
  return g && m ? "Google Ads and Meta" : m ? "Meta" : "Google Ads";
}
export type ClaudeStatus = { configured: boolean; usage: AiUsage | null; images: PickSources | null };

function isUsage(v: unknown): v is AiUsage {
  return typeof v === "object" && v !== null && typeof (v as AiUsage).spent === "number" && typeof (v as AiUsage).cap === "number";
}

function isPickSources(v: unknown): v is PickSources {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.uploads === "number" && typeof o.googleAccounts === "number" && typeof o.googleAllowed === "boolean";
}

// For analysts (`enabled`): whether Claude is set up on the server, what it
// picks images from and, for admins, this month's AI spend, which each answer
// updates (`setUsage`).
export function useClaudeStatus(enabled: boolean): { status: ClaudeStatus | null; setUsage: (u: unknown) => void; setImages: (s: PickSources) => void } {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetch(api(AI_PATH))
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, unknown>>) : null))
      .then((d) => {
        if (alive && d) {
          setStatus({ configured: d.configured === true, usage: isUsage(d.usage) ? d.usage : null, images: isPickSources(d.images) ? d.images : null });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [enabled]);
  const setUsage = (u: unknown) => {
    if (isUsage(u)) setStatus((s) => (s ? { ...s, usage: u } : s));
  };
  const setImages = (images: PickSources) => setStatus((s) => (s ? { ...s, images } : s));
  return { status, setUsage, setImages };
}

export function UsageLine({ usage }: { usage: AiUsage | null | undefined }) {
  if (!usage) return null;
  const over = usage.spent >= usage.cap;
  return (
    <p className={`text-xs ${over ? "text-rose-700" : "text-zinc-500"}`}>
      {`AI this month: ${money(usage.spent)} of ${money(usage.cap)}, shared with Ask AI, Content, reports and Campaign Creator.${over ? " The budget is used up until the 1st." : ""}`}
    </p>
  );
}

// ---------- Between the new plan and its page ----------

// What the plan page needs from the step before, in this tab only: the
// imported document's text (Claude copies each ad group's text from it; the
// server doesn't keep it) and whether Claude stopped before the end of the outline.
export type PlanAiSession = { document: string | null; fileName: string | null; cut: boolean };

const sessionKey = (id: string) => `campaignPlanAi:${id}`;

export function rememberPlanAi(id: string, s: PlanAiSession): void {
  try {
    sessionStorage.setItem(sessionKey(id), JSON.stringify(s));
  } catch {
    // Storage off or full: the plan page offers to choose the document again.
  }
}

export function recallPlanAi(id: string): PlanAiSession | null {
  try {
    const raw = sessionStorage.getItem(sessionKey(id));
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    return {
      document: typeof o.document === "string" && o.document ? o.document : null,
      fileName: typeof o.fileName === "string" && o.fileName ? o.fileName : null,
      cut: o.cut === true,
    };
  } catch {
    return null;
  }
}

// A .docx's text, or why it couldn't be read.
async function readDocx(file: File): Promise<{ text: string } | { error: string }> {
  if (file.size > DOCX_MAX_BYTES) return { error: "Choose a document under 15 MB, or paste its text instead." };
  try {
    const text = await docxText(await file.arrayBuffer());
    return text.trim() ? { text } : { error: "This document has no text to import." };
  } catch (err) {
    return { error: err instanceof DocxError ? err.message : "This document couldn't be read. Paste its text instead." };
  }
}

// ---------- A new plan with Claude ----------

type BriefDraft = {
  title: string;
  about: string;
  offer: string;
  startDate: string;
  endDate: string;
  budget: string;
  channels: string[];
  areas: string;
  pages: string;
  notes: string;
};

const EMPTY_BRIEF: BriefDraft = { title: "", about: "", offer: "", startDate: "", endDate: "", budget: "", channels: [], areas: "", pages: "", notes: "" };

// The facts as saved, with the version of the voice they were read from.
type Facts = { state: "loading" } | { state: "off" } | { state: "ready"; saved: string; updatedAt: string | null };

// Someone else saved other facts since they were read: theirs, to choose from.
type FactsClash = { theirs: string; updatedAt: string | null; by: string | null };

type Outcome = { ok: true; id: string } | { ok: false; error: string };

const textOr = (v: unknown, fallback: string | null) => (typeof v === "string" ? v : fallback);
const fieldsOf = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null);

// The brief or the document, the facts about the business, and sending them.
export function useClaudePlanForm(enabled: boolean, plans: PlanListItem[]) {
  const [brief, setBrief] = useState<BriefDraft>(EMPTY_BRIEF);
  const [exampleId, setExampleId] = useState(plans[0]?.id ?? "");
  const [facts, setFacts] = useState<Facts>({ state: "loading" });
  const [factsText, setFactsText] = useState("");
  const [factsClash, setFactsClash] = useState<FactsClash | null>(null);
  const [doc, setDoc] = useState<{ text: string; fileName: string | null }>({ text: "", fileName: null });
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  // The campaigns Claude has outlined so far, while it writes.
  const [progress, setProgress] = useState<string[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetch(api("/api/content/voice"))
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { voice?: { facts?: unknown; updatedAt?: unknown } };
        if (!alive) return;
        const saved = d.voice?.facts;
        if (!r.ok || typeof saved !== "string") return setFacts({ state: "off" });
        setFacts({ state: "ready", saved, updatedAt: textOr(d.voice?.updatedAt, null) });
        setFactsText(saved);
      })
      .catch(() => alive && setFacts({ state: "off" }));
    return () => {
      alive = false;
    };
  }, [enabled]);

  const setBriefField = (patch: Partial<BriefDraft>) => setBrief((b) => ({ ...b, ...patch }));

  // Saves the facts when they changed, against the version they were read
  // from. When someone saved the voice since: nothing to save if their facts
  // are these, saved again on their version if they left the facts alone,
  // else both are shown to choose from. The error, or null.
  async function saveFactsIfChanged(): Promise<string | null> {
    if (facts.state !== "ready") return null;
    const mine = factsText.trim();
    const read = facts.saved.trim();
    if (mine === read) return null;
    let version = facts.updatedAt;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await sendJson("PATCH", "/api/content/voice", { facts: factsText, expectedUpdatedAt: version });
      const voice = fieldsOf(r.data.voice);
      if (r.ok) {
        setFacts({ state: "ready", saved: textOr(voice?.facts, null) ?? factsText, updatedAt: textOr(voice?.updatedAt, null) });
        return null;
      }
      const theirs = r.status === 409 ? textOr(voice?.facts, null) : null;
      if (theirs === null) return r.error;
      const updatedAt = textOr(voice?.updatedAt, null);
      if (theirs.trim() === mine) {
        setFacts({ state: "ready", saved: theirs, updatedAt });
        return null;
      }
      if (theirs.trim() !== read) {
        setFactsClash({ theirs, updatedAt, by: textOr(voice?.updatedBy, null) });
        return "Someone else changed the facts about the business since you opened this. Choose which to keep under the facts box, then try again.";
      }
      version = updatedAt;
    }
    return "Someone else saved the brand voice again while this was saving. Try again.";
  }

  // The clash settled: their facts in the box, or these kept and saved over
  // theirs on the next try.
  function settleFacts(keep: "mine" | "theirs") {
    if (!factsClash) return;
    setFacts({ state: "ready", saved: factsClash.theirs, updatedAt: factsClash.updatedAt });
    if (keep === "theirs") setFactsText(factsClash.theirs);
    setFactsClash(null);
  }

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    setFileError(null);
    setReading(true);
    const r = await readDocx(file);
    setReading(false);
    if ("error" in r) return setFileError(r.error);
    setDoc({ text: r.text, fileName: file.name });
  }

  async function submit(mode: "claude" | "import", currency: string | undefined, onUsage: (u: unknown) => void): Promise<Outcome> {
    let body: Record<string, unknown>;
    const document = doc.text.trim();
    if (mode === "claude") {
      if (!brief.about.trim()) return { ok: false, error: "Say what the plan promotes." };
      if (brief.startDate && brief.endDate && brief.endDate < brief.startDate) return { ok: false, error: "The end date is before the start date." };
      if (factsClash) return { ok: false, error: "Choose which facts about the business to keep, under the facts box." };
      const factsError = await saveFactsIfChanged();
      if (factsError) return { ok: false, error: factsError };
      body = {
        action: "outline",
        mode: "draft",
        brief: { ...brief, startDate: brief.startDate || null, endDate: brief.endDate || null },
        exampleId: exampleId || null,
        currency,
      };
    } else {
      if (!document) return { ok: false, error: "Choose a document or paste its text." };
      if (document.length > IMPORT_CHARS) {
        return { ok: false, error: `This is over ${IMPORT_CHARS.toLocaleString("en-US")} characters. Import it in parts: one campaign or section at a time.` };
      }
      body = { action: "outline", mode: "import", document, fileName: doc.fileName, currency };
    }
    setProgress([]);
    try {
      const r = await fetch(api(AI_PATH), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok || !r.body) {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        return { ok: false, error: typeof d.error === "string" ? d.error : "VizionIQ couldn't start the plan. Try again." };
      }
      let result = null as Outcome | null;
      await readJsonLines(r.body, (o) => {
        if (o.type === "progress" && Array.isArray(o.campaigns)) {
          setProgress(o.campaigns.filter((c): c is string => typeof c === "string"));
        } else if (o.type === "done" && isRecord(o.plan)) {
          rememberPlanAi(o.plan.id, { document: mode === "import" ? document : null, fileName: mode === "import" ? doc.fileName : null, cut: o.cut === true });
          onUsage(o.usage);
          result = { ok: true, id: o.plan.id };
        } else if (o.type === "error") {
          result = { ok: false, error: typeof o.error === "string" && o.error ? o.error : "VizionIQ couldn't write the plan. Try again." };
        }
      });
      return result ?? { ok: false, error: "The plan stopped part way. Check the plans list in a minute: it may still have saved." };
    } catch {
      return { ok: false, error: "Couldn't reach the app. Try again." };
    } finally {
      setProgress(null);
    }
  }

  return {
    brief,
    setBriefField,
    exampleId,
    setExampleId,
    facts,
    factsText,
    setFactsText,
    factsClash,
    settleFacts,
    doc,
    setDoc,
    reading,
    fileError,
    chooseFile,
    progress,
    submit,
  };
}

export type ClaudePlanForm = ReturnType<typeof useClaudePlanForm>;

function Field({ id, label, hint, children }: { id: string; label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

export function BriefFields({ form, plans }: { form: ClaudePlanForm; plans: PlanListItem[] }) {
  const b = form.brief;
  const set = form.setBriefField;
  const L = BRIEF_LIMITS;
  return (
    <div className="space-y-4">
      <Field id="brief-about" label="What's being promoted">
        <textarea
          id="brief-about"
          value={b.about}
          maxLength={L.about}
          onChange={(e) => set({ about: e.target.value })}
          rows={3}
          placeholder="Tax-free weekend on garage doors and entry doors, for homeowners near the showrooms"
          className={textareaClass}
        />
      </Field>
      <Field id="brief-offer" label="Offer (optional)">
        <textarea id="brief-offer" value={b.offer} maxLength={L.offer} onChange={(e) => set({ offer: e.target.value })} rows={2} placeholder="No sales tax on doors ordered August 8 to 9" className={textareaClass} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="brief-start" label="Starts (optional)">
          <input id="brief-start" type="date" min="2000-01-01" max="2100-12-31" value={b.startDate} onChange={(e) => set({ startDate: e.target.value })} className={inputClass} />
        </Field>
        <Field id="brief-end" label="Ends (optional)">
          <input id="brief-end" type="date" min="2000-01-01" max="2100-12-31" value={b.endDate} onChange={(e) => set({ endDate: e.target.value })} className={inputClass} />
        </Field>
      </div>
      <Field id="brief-budget" label="Budget (optional)">
        <input id="brief-budget" value={b.budget} maxLength={L.budget} onChange={(e) => set({ budget: e.target.value })} placeholder="$6,000 for the month, most of it on Google" className={inputClass} />
      </Field>
      <fieldset>
        <legend className={labelClass}>Channels</legend>
        <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
          {BRIEF_CHANNELS.map((c) => (
            <label key={c.id} className="flex items-center gap-2 text-sm text-zinc-700">
              <input
                type="checkbox"
                checked={b.channels.includes(c.id)}
                onChange={(e) => set({ channels: e.target.checked ? [...b.channels, c.id] : b.channels.filter((x) => x !== c.id) })}
                className="h-4 w-4 accent-green-600"
              />
              {c.label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-zinc-500">None ticked: VizionIQ suggests the ones that fit.</p>
      </fieldset>
      <Field id="brief-areas" label="Areas to target (optional)">
        <textarea id="brief-areas" value={b.areas} maxLength={L.areas} onChange={(e) => set({ areas: e.target.value })} rows={2} placeholder="30 miles around each showroom" className={textareaClass} />
      </Field>
      <Field id="brief-pages" label="Landing pages (optional)" hint="One a line. VizionIQ links only to pages you give it.">
        <textarea id="brief-pages" value={b.pages} maxLength={L.pages} onChange={(e) => set({ pages: e.target.value })} rows={3} placeholder="https://" className={textareaClass} />
      </Field>
      <Field id="brief-notes" label="Anything else (optional)">
        <textarea
          id="brief-notes"
          value={b.notes}
          maxLength={L.notes}
          onChange={(e) => set({ notes: e.target.value })}
          rows={3}
          placeholder="Audiences to leave out, wording the brand always uses, what worked last time"
          className={textareaClass}
        />
        <CustomerQuestions topic={b.about} onAdd={(q, s) => set({ notes: questionsBlock(b.notes, q, s, L.notes) })} />
      </Field>
      {plans.length > 0 && (
        <Field id="brief-example" label="Format to follow" hint="VizionIQ follows its layout: how campaigns and ad groups are split and named, and how many ads and lines each gets. Never its facts.">
          <select id="brief-example" value={form.exampleId} onChange={(e) => form.setExampleId(e.target.value)} className={`${selectClass} w-full py-2`}>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.startDate || p.endDate ? ` (${dateRangeText(p.startDate, p.endDate)})` : ""}
              </option>
            ))}
            <option value="">{"None: VizionIQ's own layout"}</option>
          </select>
        </Field>
      )}
      <Field id="brief-title" label="Working title (optional)" hint="Empty: VizionIQ names the plan.">
        <input id="brief-title" value={b.title} maxLength={TITLE_CHARS} onChange={(e) => set({ title: e.target.value })} placeholder="Tax Free Weekend 2027" className={inputClass} autoComplete="off" />
      </Field>
      {form.facts.state === "ready" && (
        <Field
          id="brief-facts"
          label="Facts about the business"
          hint="VizionIQ uses only these facts and the brief, and writes a [placeholder] where it needs one it wasn't given. Saved for this client: Content uses them too."
        >
          <textarea
            id="brief-facts"
            value={form.factsText}
            maxLength={VOICE_LIMITS.facts}
            onChange={(e) => form.setFactsText(e.target.value)}
            rows={5}
            placeholder="Showrooms, brands carried, warranty, financing, service area, years in business"
            className={textareaClass}
          />
          {form.factsClash && (
            <div role="status" className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p>
                {form.factsClash.by ?? "Someone else"} saved other facts
                {form.factsClash.updatedAt ? ` (${formatWhen(form.factsClash.updatedAt)})` : ""} since you opened this:
              </p>
              <p className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap rounded border border-amber-200 bg-white px-2 py-1.5 text-zinc-800">
                {form.factsClash.theirs || "(none)"}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => form.settleFacts("theirs")} className={secondaryButton}>
                  Use theirs
                </button>
                <button type="button" onClick={() => form.settleFacts("mine")} className={secondaryButton}>
                  Keep mine
                </button>
              </div>
            </div>
          )}
        </Field>
      )}
    </div>
  );
}

export function ImportFields({ form }: { form: ClaudePlanForm }) {
  const n = form.doc.text.trim().length;
  const over = n > IMPORT_CHARS;
  return (
    <div className="space-y-4">
      <Field id="import-file" label="Word document (.docx)">
        <input
          id="import-file"
          type="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(e) => {
            void form.chooseFile(e.target.files?.[0]);
            e.target.value = "";
          }}
          className="block w-full text-sm text-zinc-700 file:mr-3 file:rounded-md file:border file:border-zinc-200 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-zinc-700 hover:file:bg-zinc-50"
        />
        {form.reading && (
          <p className="mt-1 flex items-center gap-1.5 text-xs text-zinc-500">
            <Loader2 size={13} className="animate-spin" aria-hidden /> Reading the document…
          </p>
        )}
        {form.fileError && (
          <p className="mt-1 text-xs text-rose-700" role="alert">
            {form.fileError}
          </p>
        )}
        {form.doc.fileName && !form.reading && !form.fileError && <p className="mt-1 text-xs text-zinc-600">{`Read ${form.doc.fileName}. Check its text below: VizionIQ imports what it says.`}</p>}
      </Field>
      <Field id="import-text" label={form.doc.fileName ? "The document's text" : "Or paste the plan's text"}>
        <textarea
          id="import-text"
          value={form.doc.text}
          onChange={(e) => form.setDoc({ text: e.target.value, fileName: form.doc.fileName })}
          rows={12}
          placeholder="Paste the plan from Word, Google Docs or an email."
          className={`${textareaClass} font-mono text-xs`}
        />
        <p className={`mt-1 text-xs ${over ? "text-rose-700" : "text-zinc-500"}`}>
          {`${n.toLocaleString("en-US")} of ${IMPORT_CHARS.toLocaleString("en-US")} characters${over ? ": import it in parts" : ""}`}
        </p>
      </Field>
      <p className="text-xs text-zinc-500">
        {
          "VizionIQ copies the plan in as written: its campaigns and ad groups first, then each ad group's keywords and ads. It doesn't rewrite them; the checks flag anything over the platforms' limits. The file stays on this computer: only its text is sent."
        }
      </p>
    </div>
  );
}

export function OutlineProgress({ names, mode }: { names: string[]; mode: "claude" | "import" }) {
  return (
    <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2.5 text-sm text-zinc-800" role="status">
      <p className="flex items-center gap-2 font-medium">
        <Loader2 size={15} className="animate-spin text-green-700" aria-hidden />
        {mode === "claude" ? "VizionIQ is outlining the plan." : "VizionIQ is reading the plan."} This takes up to a minute.
      </p>
      {names.length > 0 && <p className="mt-1 text-xs text-zinc-600 wrap-anywhere">{`Campaigns so far: ${names.join(", ")}`}</p>}
    </div>
  );
}

// ---------- On a plan: write the copy, pick images, shorten what's too long ----------

type RunState = "waiting" | "running" | "done" | "empty" | "failed";
type RunKind = "copy" | "pick" | "fix";
type Run = { key: string; kind: RunKind; label: string; detail: string; state: RunState; note?: string };

const STATE_LABEL: Record<RunState, string> = { waiting: "Waiting", running: "Writing", done: "Done", empty: "Nothing added", failed: "Failed" };

function runStateLabel(r: Run): string {
  if (r.state === "running") return r.kind === "fix" ? "Shortening" : r.kind === "pick" ? "Picking" : "Writing";
  if (r.state === "empty" && r.kind === "pick") return "None fit";
  return STATE_LABEL[r.state];
}

function RunIcon({ state }: { state: RunState }) {
  if (state === "running") return <Loader2 size={15} className="mt-0.5 shrink-0 animate-spin text-green-700" aria-hidden />;
  if (state === "done") return <CircleCheck size={15} className="mt-0.5 shrink-0 text-green-600" aria-hidden />;
  if (state === "failed") return <CircleAlert size={15} className="mt-0.5 shrink-0 text-rose-600" aria-hidden />;
  return <CircleDashed size={15} className="mt-0.5 shrink-0 text-zinc-400" aria-hidden />;
}

function jobRun(job: CopyJob): Run {
  return job.kind === "group"
    ? { key: jobKey(job), kind: "copy", label: job.group, detail: job.campaign, state: "waiting" }
    : { key: jobKey(job), kind: "copy", label: "Negative keywords and assets", detail: job.campaign, state: "waiting" };
}

const pickKey = (groupId: string) => `pick:${groupId}`;

function pickRun(job: PickJob): Run {
  return { key: pickKey(job.groupId), kind: "pick", label: `Images for ${job.group}`, detail: job.campaign, state: "waiting" };
}

// How Claude's picks for an ad group went, from the plan as it saved them.
function pickOutcome(plan: Plan | null, job: PickJob): Partial<Run> {
  if (!plan) return { state: "failed", note: "Something went wrong. Try again." };
  const g = plan.campaigns.find((c) => c.id === job.campaignId)?.groups.find((x) => x.id === job.groupId);
  if (!g) return { state: "failed", note: "Someone removed it." };
  if (g.picks === null) return { state: "empty", note: "VizionIQ didn't answer for it this time. Pick again to try once more." };
  if (!g.picks.length) return { state: "empty", note: "No image in the Media Library fits it." };
  return { state: "done", note: plural(g.picks.length, "image") };
}

function fixRun(s: OverLimitSection): Run {
  return { key: s.key, kind: "fix", label: s.group ?? "Assets", detail: s.campaign, state: "waiting", note: plural(s.lines, "line") };
}

// The group noun for these campaigns' groups: "ad set" when they're all ad
// sets, else "ad group".
function groupNounOf(plan: Plan, campaignIds: Set<string>): string {
  const labels = new Set(plan.campaigns.filter((c) => campaignIds.has(c.id) && c.groups.length).map((c) => typeSpec(c.platform, c.type).groupLabel.toLowerCase()));
  return labels.size === 1 ? [...labels][0] : "ad group";
}

// "A", "A, and B", "A, B, and C".
function joinParts(parts: string[]): string {
  const list = parts.filter(Boolean);
  return list.length <= 2 ? list.join(", and ") : `${list.slice(0, -1).join(", ")}, and ${list[list.length - 1]}`;
}

// What Claude looks at when it picks images.
function sourcesText(images: PickSources | null, googleOn: boolean): string {
  const uploads = images === null || images.uploads > 0;
  const what =
    images === null
      ? "the Media Library's images"
      : uploads && googleOn
        ? `the images uploaded to the Media Library and of those in the client's ${platformsOf(images)} ad accounts`
        : googleOn
          ? `the images in the client's ${platformsOf(images)} ad accounts`
          : "the images uploaded to the Media Library";
  return `It looks at small copies of ${what}, with their names and details, never their results.`;
}

// Whether Claude sees the client's Google Ads images when it picks, and the
// admin's switch for it (`clients.claude_ads_images`, saved on the client).
// `alone`: nothing is uploaded, so those images are all Claude could pick from.
function GoogleImages({
  images,
  isAdmin,
  onImages,
  alone = false,
}: {
  images: PickSources | null;
  isAdmin: boolean;
  onImages: (s: PickSources) => void;
  alone?: boolean;
}) {
  const slug = useClientSlug();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!images || adAccountsOf(images) === 0) return null;
  const current = images;
  const platforms = platformsOf(images);

  async function change(on: boolean) {
    setBusy(true);
    setError(null);
    const r = await sendJson("PATCH", "/api/clients", { slug, claudeAdsImages: on });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setAsking(false);
    onImages({ ...current, googleAllowed: on });
  }

  const failure = error ? (
    <span className="block text-rose-700" role="alert">
      {error}
    </span>
  ) : null;
  const link = "font-medium text-green-700 hover:underline disabled:opacity-50";

  if (images.googleAllowed) {
    if (!isAdmin) return null;
    return (
      <p className="text-xs text-zinc-500">
        <button type="button" onClick={() => void change(false)} disabled={busy} className={link}>
          {busy ? "Stopping…" : `Stop VizionIQ seeing the ${platforms} images`}
        </button>
        {failure}
      </p>
    );
  }
  if (!isAdmin) return <p className="text-xs text-zinc-500">{`An admin can let VizionIQ see the images in the client's ${platforms} ad accounts too.`}</p>;
  if (!asking) {
    return (
      <p className="text-xs text-zinc-500">
        {alone
          ? `No images are uploaded to the Media Library yet. VizionIQ can pick from the images in the client's ${platforms} ad accounts once you let it see them. `
          : `VizionIQ can also look at the images in the client's ${platforms} ad accounts. `}
        <button type="button" onClick={() => setAsking(true)} className={link}>
          {`Use ${platforms} images`}
        </button>
      </p>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" role="group" aria-labelledby="google-images-ask">
      <p id="google-images-ask" className="font-medium">
        {`Let VizionIQ see this client's ${platforms} images?`}
      </p>
      <p className="text-xs">
        {
          `When it picks images for this client's plans, VizionIQ gets small copies of the images in its linked ${platforms} ad accounts, with their names and sizes and whether each one runs in an ad now (for Google Ads, the campaign and ad group, or whether it ran lately), never their results. They go to Anthropic, which makes VizionIQ; its terms don't let it train on them. Any admin can stop it here at any time.`
        }
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void change(true)} disabled={busy} className={smallButton}>
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}
          Let VizionIQ see them
        </button>
        <button type="button" onClick={() => setAsking(false)} disabled={busy} className={smallButton}>
          Cancel
        </button>
      </div>
      {failure}
    </div>
  );
}

// Runs `work` on each item, three at a time, until done or stopped.
async function inThrees<T>(items: T[], stopped: () => boolean, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (!stopped() && next < items.length) {
      const item = items[next];
      next += 1;
      await work(item);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

const STOPPING_CODES = new Set(["budget", "deleted", "setup"]);

export function ClaudePanel({
  rec,
  usage,
  images,
  isAdmin,
  onImages,
  onPlan,
  onUsage,
  apply,
  onWorking,
}: {
  rec: PlanRecord;
  usage: AiUsage | null;
  // What Claude picks images from (null: unknown, the server decides).
  images: PickSources | null;
  isAdmin: boolean;
  onImages: (s: PickSources) => void;
  onPlan: (rec: PlanRecord) => void;
  onUsage: (u: unknown) => void;
  apply: (op: PlanOp) => Promise<SaveOutcome>;
  // Whether Claude is writing or shortening parts of the plan (for Save draft).
  onWorking?: (working: boolean) => void;
}) {
  const plan = rec.plan;
  const [session, setSession] = useState<PlanAiSession | null>(() => recallPlanAi(rec.id));
  const jobs = useMemo(() => copyJobs(plan), [plan]);
  const over = useMemo(() => sectionsOverLimit(plan), [plan]);
  // The ad groups whose ads carry images and that Claude hasn't picked for
  // yet; picked only when the Media Library has images Claude may see.
  const allPicks = useMemo(() => pickJobs(plan), [plan]);
  const googleOn = images !== null && images.googleAllowed && adAccountsOf(images) > 0;
  const pickable = images === null || images.uploads > 0 || googleOn;
  const offerGoogle = isAdmin && images !== null && adAccountsOf(images) > 0 && !images.googleAllowed;
  const picks = pickable ? allPicks : [];
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [working, setWorking] = useState<"copy" | "pick" | "fix" | null>(null);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [reading, setReading] = useState(false);
  const stop = useRef(false);
  // The plan as it is now, for the work that's under way.
  const latest = useRef(rec);
  useEffect(() => {
    latest.current = rec;
  }, [rec]);

  useEffect(() => {
    if (!onWorking) return;
    onWorking(working !== null);
    return () => onWorking(false);
  }, [working, onWorking]);

  const mark = (key: string, patch: Partial<Run>) => setRuns((rs) => (rs ? rs.map((r) => (r.key === key ? { ...r, ...patch } : r)) : rs));

  function failed(status: number, data: Record<string, unknown>, message: string) {
    if (status === 501 || (typeof data.code === "string" && STOPPING_CODES.has(data.code))) {
      stop.current = true;
      setError(message);
    }
  }

  function keepDocument(document: string, fileName: string | null) {
    const next = { document, fileName, cut: session?.cut ?? false };
    rememberPlanAi(rec.id, next);
    setSession(next);
    setPasting(false);
    setPasted("");
  }

  async function chooseDocument(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    const r = await readDocx(file);
    setReading(false);
    if ("error" in r) return setError(r.error);
    if (r.text.trim().length > IMPORT_CHARS) return setError(`This document is over ${IMPORT_CHARS.toLocaleString("en-US")} characters.`);
    keepDocument(r.text.trim(), file.name);
  }

  // The copy, three parts at a time, then the images for the ad groups
  // without any picked yet.
  async function writeCopy() {
    const list = jobs;
    const pickList = picks;
    if (!list.length && !pickList.length) return;
    if (session?.cut) {
      const next = { ...session, cut: false };
      rememberPlanAi(rec.id, next);
      setSession(next);
    }
    stop.current = false;
    setStopping(false);
    setError(null);
    setRuns([...list.map(jobRun), ...pickList.map(pickRun)]);
    if (list.length) {
      setWorking("copy");
      const source = session?.document ? { mode: "import", document: session.document, fileName: session.fileName } : undefined;
      await inThrees(
        list,
        () => stop.current,
        async (job) => {
          const key = jobKey(job);
          mark(key, { state: "running" });
          const target = job.kind === "group" ? { kind: "group", campaignId: job.campaignId, groupId: job.groupId } : { kind: "campaign", campaignId: job.campaignId };
          const r = await sendJson("POST", AI_PATH, { action: "fill", id: rec.id, job: target, source });
          if (!r.ok) {
            mark(key, { state: "failed", note: r.error });
            return failed(r.status, r.data, r.error);
          }
          if (isRecord(r.data.plan)) onPlan(r.data.plan);
          onUsage(r.data.usage);
          mark(key, r.data.filled === true ? { state: "done" } : { state: "empty", note: "It already had its copy, or VizionIQ found none for it." });
        }
      );
    }
    if (pickList.length && !stop.current) {
      setWorking("pick");
      await pickImages(pickList);
    }
    setWorking(null);
  }

  // Up to 12 ad groups a call, one call at a time: after the first, Claude
  // reads the same images from its cache, at a tenth of the price.
  async function pickImages(list: PickJob[]) {
    for (let i = 0; i < list.length && !stop.current; i += PICK_GROUPS_PER_CALL) {
      const batch = list.slice(i, i + PICK_GROUPS_PER_CALL);
      for (const job of batch) mark(pickKey(job.groupId), { state: "running" });
      const r = await sendJson("POST", AI_PATH, { action: "pick", id: rec.id, groupIds: batch.map((j) => j.groupId) });
      if (!r.ok) {
        // No images to pick from: none of the rest gets any either.
        const rest = r.data.code === "no_images" ? list.slice(i) : batch;
        for (const job of rest) mark(pickKey(job.groupId), { state: "failed", note: r.error });
        if (r.data.code === "no_images") return;
        failed(r.status, r.data, r.error);
        continue;
      }
      const next = isRecord(r.data.plan) ? r.data.plan : null;
      if (next) onPlan(next);
      onUsage(r.data.usage);
      for (const job of batch) mark(pickKey(job.groupId), pickOutcome(next?.plan ?? null, job));
    }
  }

  // Only the images Claude hasn't picked yet (copy all written).
  async function pickOnly() {
    const list = picks;
    if (!list.length) return;
    stop.current = false;
    setStopping(false);
    setError(null);
    setRuns(list.map(pickRun));
    setWorking("pick");
    await pickImages(list);
    setWorking(null);
  }

  async function shortenLines() {
    const list = over;
    if (!list.length) return;
    stop.current = false;
    setStopping(false);
    setError(null);
    setWorking("fix");
    setRuns(list.map(fixRun));
    await inThrees(
      list,
      () => stop.current,
      async (s) => {
        mark(s.key, { state: "running" });
        const c = latest.current.plan.campaigns.find((x) => x.id === s.campaignId);
        const g = s.kind === "group" ? c?.groups.find((x) => x.id === s.groupId) : undefined;
        if (!c || (s.kind === "group" && !g)) return mark(s.key, { state: "failed", note: "Someone removed it." });
        const r = await sendJson("POST", AI_PATH, { action: "fix", id: rec.id, target: s.kind, campaignId: c.id, value: g ?? campaignSettings(c) });
        if (!r.ok) {
          mark(s.key, { state: "failed", note: r.error });
          return failed(r.status, r.data, r.error);
        }
        onUsage(r.data.usage);
        const fixed = typeof r.data.fixed === "number" ? r.data.fixed : 0;
        const left = typeof r.data.left === "number" ? r.data.left : 0;
        if (fixed === 0) return mark(s.key, { state: "empty", note: "VizionIQ couldn't shorten these lines: shorten them by hand." });
        const op: PlanOp = g
          ? { op: "group.set", campaignId: c.id, id: g.id, value: r.data.value as PlanGroup, expected: g }
          : { op: "campaign.set", id: c.id, value: r.data.value as CampaignSettings, expected: campaignSettings(c) };
        const saved = await apply(op);
        if (!saved.ok) {
          return mark(s.key, { state: "failed", note: saved.code === "conflict" ? "Someone changed it meanwhile. Open it to shorten its lines." : saved.error });
        }
        mark(s.key, { state: "done", note: `${plural(fixed, "line")} shortened${left ? `, ${left} still over: shorten ${left === 1 ? "it" : "them"} by hand` : ""}` });
      }
    );
    setWorking(null);
  }

  const overLines = over.reduce((n, s) => n + s.lines, 0);
  // Nothing in the Media Library to pick from yet, but an admin can let
  // Claude see the client's Google Ads images.
  const waitsForGoogle = !pickable && offerGoogle && allPicks.length > 0;
  if (hidden || (!jobs.length && !picks.length && !waitsForGoogle && !over.length && !runs && !session?.cut && !error)) return null;

  const groupJobs = jobs.filter((j) => j.kind === "group").length;
  const campaignJobs = jobs.length - groupJobs;
  const groupNoun = groupNounOf(plan, new Set(plan.campaigns.map((c) => c.id)));
  const pickNoun = groupNounOf(plan, new Set(allPicks.map((j) => j.campaignId)));
  const pickCount = waitsForGoogle ? allPicks.length : picks.length;
  const needs = joinParts([
    groupJobs ? `${plural(groupJobs, groupNoun)} ${groupJobs === 1 ? "has" : "have"} no copy yet` : "",
    campaignJobs ? `${plural(campaignJobs, "campaign")} ${campaignJobs === 1 ? "has" : "have"} no negative keywords or assets` : "",
    pickCount ? `${plural(pickCount, pickNoun)} ${pickCount === 1 ? "has" : "have"} no images from the Media Library yet` : "",
  ]);
  const from = session?.document
    ? `From ${session.fileName ?? "the pasted text"}: VizionIQ copies each one's text from it as written.`
    : plan.brief
      ? "From the plan's brief, the client's facts and brand voice."
      : "From the plan as it is, the client's facts and brand voice. A brief in Edit details gives VizionIQ more to go on.";

  return (
    <section className="rounded-xl border border-green-200 bg-green-50/40 p-4 shadow-sm print:hidden" aria-labelledby="claude-panel-title">
      <div className="flex items-start gap-2">
        <Sparkles size={18} className="mt-0.5 shrink-0 text-green-700" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id="claude-panel-title" className="text-sm font-semibold text-zinc-900">
            Write with VizionIQ
          </h2>
          {session?.cut && (
            <p className="text-sm text-amber-800">{"VizionIQ stopped before the end of the outline. Check for missing campaigns and add them before writing the copy."}</p>
          )}
          {needs && working === null && (
            <p className="text-sm text-zinc-700">
              {`${needs[0].toUpperCase()}${needs.slice(1)}.`}
              {jobs.length > 0 && " Check the campaigns, ad groups and budgets first: VizionIQ writes the copy for them as they are."}
            </p>
          )}
          {jobs.length > 0 && working === null && (
            <>
              <p className="text-xs text-zinc-500">{from}</p>
              {!session?.document && !pasting && (
                <p className="text-xs text-zinc-500">
                  {"Imported this plan from a document? "}
                  <label className="cursor-pointer font-medium text-green-700 hover:underline">
                    Choose it again
                    <input
                      type="file"
                      accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      className="sr-only"
                      onChange={(e) => {
                        void chooseDocument(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {" or "}
                  <button type="button" onClick={() => setPasting(true)} className="font-medium text-green-700 hover:underline">
                    paste its text
                  </button>
                  {", so VizionIQ copies its text instead."}
                  {reading && <Loader2 size={12} className="ml-1 inline animate-spin" aria-hidden />}
                </p>
              )}
            </>
          )}
          {picks.length > 0 && working === null && (
            <>
              <p className="text-xs text-zinc-500">
                {`${jobs.length ? "After the copy, " : ""}VizionIQ picks as many images for each ${pickNoun} as its campaign type takes (up to ${MAX_PICKS}) that fit when it runs (the season, the weather, any holidays) and what it promotes, or none. ${sourcesText(images, googleOn)}`}
              </p>
              <GoogleImages images={images} isAdmin={isAdmin} onImages={onImages} />
            </>
          )}
          {waitsForGoogle && working === null && <GoogleImages images={images} isAdmin={isAdmin} onImages={onImages} alone />}
          {over.length > 0 && working === null && (
            <p className="text-sm text-zinc-700">{`${plural(overLines, "line")} ${overLines === 1 ? "is" : "are"} over the platforms' limits, in ${plural(over.length, "section")}.`}</p>
          )}
          {runs && working === null && !jobs.length && !picks.length && !over.length && (
            <p className="text-sm text-zinc-700">{"Done. Read it through: the Checks tab lists anything left to fix."}</p>
          )}
        </div>
        {working === null && (
          <button type="button" onClick={() => setHidden(true)} className={iconButton} aria-label="Hide Write with VizionIQ" title="Hide">
            <X size={16} aria-hidden />
          </button>
        )}
      </div>

      {pasting && working === null && (
        <div className="mt-3 space-y-2">
          <label htmlFor="claude-paste" className={labelClass}>
            {"The document's text"}
          </label>
          <textarea id="claude-paste" value={pasted} onChange={(e) => setPasted(e.target.value)} rows={6} className={`${textareaClass} font-mono text-xs`} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const text = pasted.trim();
                if (!text) return setError("Paste the document's text first.");
                if (text.length > IMPORT_CHARS) return setError(`Paste up to ${IMPORT_CHARS.toLocaleString("en-US")} characters.`);
                setError(null);
                keepDocument(text, null);
              }}
              className={smallButton}
            >
              Use this text
            </button>
            <button type="button" onClick={() => setPasting(false)} className={smallButton}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {working === null && (jobs.length > 0 || picks.length > 0 || over.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {jobs.length > 0 && (
            <button type="button" onClick={() => void writeCopy()} className={primaryButton}>
              <Sparkles size={15} aria-hidden /> {`Write the copy (${jobs.length})`}
            </button>
          )}
          {picks.length > 0 && (
            <button type="button" onClick={() => void pickOnly()} className={jobs.length > 0 ? secondaryButton : primaryButton}>
              {jobs.length > 0 ? (
                `Pick images only (${picks.length})`
              ) : (
                <>
                  <Sparkles size={15} aria-hidden /> {`Pick images (${picks.length})`}
                </>
              )}
            </button>
          )}
          {over.length > 0 && (
            <button type="button" onClick={() => void shortenLines()} className={jobs.length > 0 || picks.length > 0 ? secondaryButton : primaryButton}>
              {`Shorten ${overLines === 1 ? "it" : "them"} with VizionIQ`}
            </button>
          )}
        </div>
      )}

      {working !== null && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-zinc-700" role="status">
          <Loader2 size={15} className="animate-spin text-green-700" aria-hidden />
          <span>
            {working === "copy"
              ? "VizionIQ is writing the copy, three at a time. Each takes up to a minute."
              : working === "pick"
                ? `VizionIQ is picking images from the Media Library, for up to ${PICK_GROUPS_PER_CALL} ${pickNoun}s at a time. Each batch takes up to a minute.`
                : "VizionIQ is shortening the lines."}
          </span>
          <button
            type="button"
            onClick={() => {
              stop.current = true;
              setStopping(true);
            }}
            disabled={stopping}
            className={smallButton}
          >
            {stopping ? "Stopping after the ones under way…" : "Stop"}
          </button>
        </div>
      )}

      {runs && (
        <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto rounded-lg border border-zinc-200 bg-white p-2 text-sm">
          {runs.map((r) => (
            <li key={r.key} className="flex items-start gap-2 px-1 py-0.5">
              <RunIcon state={r.state} />
              <span className="min-w-0 flex-1">
                <span className="text-zinc-800 wrap-anywhere">{r.label}</span>
                <span className="text-zinc-500 wrap-anywhere">{` in ${r.detail}`}</span>
                {r.note && r.state !== "waiting" && <span className={`block text-xs ${r.state === "failed" ? "text-rose-700" : "text-zinc-500"}`}>{r.note}</span>}
              </span>
              <span className="shrink-0 text-xs text-zinc-500">{runStateLabel(r)}</span>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p className="mt-3 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}
      {usage && (
        <div className="mt-3">
          <UsageLine usage={usage} />
        </div>
      )}
    </section>
  );
}

// ---------- In an editor: rewrite it, shorten what's too long ----------

const REWRITE_EXAMPLES = {
  details: "Make the summary shorter and add an objective about phone calls",
  campaign: "Add sitelinks for financing and the showrooms",
  group: "Make the headlines about the tax-free weekend and add a second ad",
} as const;

export function ClaudeTools({
  planId,
  target,
  campaignId,
  what,
  current,
  overLimit,
  onResult,
  onUsage,
  onBusyChange,
}: {
  planId: string;
  target: "details" | "campaign" | "group";
  campaignId?: string;
  // "the plan's details", "this campaign", "this ad set"
  what: string;
  // The section as it would save now.
  current: () => unknown;
  // Its lines over their hard limits now: Fix is offered when there are any.
  overLimit: number;
  // Claude's version, or the one before it (Undo), into the editor.
  onResult: (value: unknown) => void;
  onUsage: (u: unknown) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"rewrite" | "fix" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [before, setBefore] = useState<{ value: unknown } | null>(null);
  const inputId = `claude-${target}-instruction`;

  async function run(kind: "rewrite" | "fix") {
    const value = current();
    setBusy(kind);
    setError(null);
    setNote(null);
    onBusyChange(true);
    const r = await sendJson(
      "POST",
      AI_PATH,
      kind === "rewrite" ? { action: "rewrite", id: planId, target, campaignId, value, instruction } : { action: "fix", id: planId, target, campaignId, value }
    );
    setBusy(null);
    onBusyChange(false);
    if (!r.ok) return setError(r.error);
    onUsage(r.data.usage);
    if (typeof r.data.value !== "object" || r.data.value === null) return setError("Something went wrong. Try again.");
    if (kind === "fix") {
      const fixed = typeof r.data.fixed === "number" ? r.data.fixed : 0;
      const left = typeof r.data.left === "number" ? r.data.left : 0;
      if (fixed === 0) return setNote("VizionIQ couldn't shorten these lines. Shorten them by hand.");
      setNote(`VizionIQ shortened ${plural(fixed, "line")}.${left ? ` ${plural(left, "line")} still over: shorten ${left === 1 ? "it" : "them"} by hand.` : ""} Check, then save.`);
    } else {
      setOpen(false);
      setInstruction("");
      setNote("VizionIQ rewrote it. Check it, then save.");
    }
    onResult(r.data.value);
    setBefore({ value });
  }

  return (
    <div className="rounded-lg border border-green-200 bg-green-50/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={15} className="shrink-0 text-green-700" aria-hidden />
        <span className="mr-auto text-sm font-medium text-zinc-800">VizionIQ</span>
        <button type="button" onClick={() => setOpen((o) => !o)} disabled={busy !== null} aria-expanded={open} aria-controls={inputId} className={smallButton}>
          Rewrite
        </button>
        {overLimit > 0 && (
          <button type="button" onClick={() => void run("fix")} disabled={busy !== null} className={smallButton}>
            {busy === "fix" && <Loader2 size={13} className="animate-spin" aria-hidden />}
            {`Fix ${plural(overLimit, "line")} over the limit`}
          </button>
        )}
        {before && busy === null && (
          <button
            type="button"
            onClick={() => {
              onResult(before.value);
              setBefore(null);
              setNote("Put back as it was before VizionIQ's change.");
            }}
            className={smallButton}
          >
            <RotateCcw size={13} aria-hidden /> {"Undo VizionIQ's change"}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          <label htmlFor={inputId} className={labelClass}>
            {`What should VizionIQ change in ${what}?`}
          </label>
          <textarea
            id={inputId}
            value={instruction}
            maxLength={INSTRUCTION_CHARS}
            onChange={(e) => setInstruction(e.target.value)}
            rows={3}
            placeholder={REWRITE_EXAMPLES[target]}
            disabled={busy !== null}
            className={textareaClass}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void run("rewrite")} disabled={busy !== null || !instruction.trim()} className={`${primaryButton} px-3 py-1.5`}>
              {busy === "rewrite" && <Loader2 size={14} className="animate-spin" aria-hidden />}
              Rewrite
            </button>
            <span className="text-xs text-zinc-500">Nothing saves until you save.</span>
          </div>
        </div>
      )}
      {busy && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-zinc-600" role="status">
          <Loader2 size={13} className="animate-spin" aria-hidden />
          {busy === "rewrite" ? "VizionIQ is rewriting it. This can take up to a minute." : "VizionIQ is shortening the lines."}
        </p>
      )}
      {note && !busy && (
        <p className="mt-2 text-xs text-zinc-700" role="status">
          {note}
        </p>
      )}
      {error && (
        <p className="mt-2 text-xs text-rose-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
