"use client";

// A client's brand voice: messaging pillars, tone, words to avoid, hashtags, a
// sample post, who the posts are from and the facts about the business (which
// Campaign Plans use too). Claude writes to it and the checklist checks
// against it. Viewers see it without editing. A save sends the version it
// read; when someone saved since, their changes and these are put together
// part by part, and only parts both changed are left to choose.
import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { VOICE_LIMITS, cleanVoice, mergeVoice, normalizeHashtag, voiceFieldsText, type Voice } from "@/lib/content";
import { Sheet, inputClass, labelClass, primaryButton, secondaryButton, sendJson } from "./ui";
import { formatWhen } from "@/lib/dates";

export type StoredVoice = Voice & { updatedBy: string | null; updatedAt: string | null };

// Items as chips: Enter or a comma adds what's typed, Backspace on an empty
// box takes the last one off.
function ChipInput({
  id,
  values,
  onChange,
  max,
  maxChars,
  placeholder,
  normalize = (s) => s,
}: {
  id: string;
  values: string[];
  onChange: (v: string[]) => void;
  max: number;
  maxChars: number;
  placeholder: string;
  normalize?: (s: string) => string;
}) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const next = [...values];
    for (const part of raw.split(/[,\n]/)) {
      const v = normalize(part.trim().replace(/\s+/g, " ")).slice(0, maxChars);
      if (v && next.length < max && !next.some((x) => x.toLowerCase() === v.toLowerCase())) next.push(v);
    }
    onChange(next);
    setText("");
  };
  const full = values.length >= max;
  return (
    <div className="rounded-md border border-zinc-200 bg-white px-2 py-1.5 focus-within:border-green-500">
      <div className="flex flex-wrap items-center gap-1.5">
        {values.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full bg-zinc-100 py-0.5 pl-2.5 pr-1 text-sm text-zinc-800">
            {v}
            <button type="button" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`} className="rounded-full p-0.5 text-zinc-500 hover:bg-zinc-200">
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={text}
          disabled={full}
          maxLength={maxChars + 1}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,\n]/.test(v)) add(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (text.trim()) add(text);
            } else if (e.key === "Backspace" && !text && values.length) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => text.trim() && add(text)}
          placeholder={full ? `Up to ${max}` : placeholder}
          className="min-w-[8rem] flex-1 border-0 bg-transparent px-1 py-0.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
        />
      </div>
    </div>
  );
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-zinc-500">{hint}</p>}
    </div>
  );
}

function ReadOnly({ voice }: { voice: StoredVoice }) {
  const rows: [string, React.ReactNode][] = [
    ["Messaging pillars", voice.pillars.join(" · ")],
    ["Tone", voice.tone],
    ["Words to avoid", voice.avoid.join(", ")],
    ["Hashtags", voice.hashtags.join(" ")],
    ["Posting as", [voice.authorName, voice.authorHeadline].filter(Boolean).join(", ")],
    ["Sample post", voice.samplePost],
    ["Facts about the business", voice.facts],
  ];
  return (
    <dl className="space-y-3 text-sm">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-medium text-zinc-500">{k}</dt>
          <dd className="mt-0.5 whitespace-pre-wrap break-words text-zinc-900">{v || <span className="text-zinc-400">Not set</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function VoiceSheet({
  voice,
  clientName,
  canEdit,
  onClose,
  onSaved,
  onNewer,
}: {
  voice: StoredVoice;
  clientName: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (v: StoredVoice) => void;
  // Someone saved the voice since it was read: theirs, for the page's copy.
  onNewer?: (v: StoredVoice) => void;
}) {
  // The version the form's changes are made against: the one read, or the
  // newer one a save found.
  const [base, setBase] = useState<StoredVoice>(voice);
  const [form, setForm] = useState<Voice>(voice);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The parts someone else also changed, differently, since it was read.
  const [clashes, setClashes] = useState<(keyof Voice)[] | null>(null);
  const L = VOICE_LIMITS;
  const set = <K extends keyof Voice>(k: K, v: Voice[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = JSON.stringify(cleanVoice(form)) !== JSON.stringify(cleanVoice(base));

  const close = () => {
    if (saving) return;
    if (dirty && !window.confirm("Discard your changes to the brand voice?")) return;
    onClose();
  };

  // Sends the form against the version it was made from, with the facts only
  // when they changed. When someone saved since, the form's changes go onto
  // theirs: saved again at once when nothing clashes, else left to choose.
  async function save(current: Voice = form, from: StoredVoice = base, again = false) {
    setSaving(true);
    setError(null);
    setClashes(null);
    const clean = cleanVoice(current);
    const sent: Partial<Voice> = { ...clean };
    if (clean.facts === cleanVoice(from).facts) delete sent.facts;
    const r = await sendJson("PUT", "/api/content/voice", { voice: sent, expectedUpdatedAt: from.updatedAt });
    if (r.ok) {
      setSaving(false);
      onSaved(r.data.voice as StoredVoice);
      return;
    }
    const theirs = r.status === 409 ? (r.data.voice as StoredVoice | undefined) : undefined;
    if (!theirs || typeof theirs !== "object") {
      setSaving(false);
      setError(r.error);
      return;
    }
    onNewer?.(theirs);
    const merged = mergeVoice(from, current, theirs);
    setBase(theirs);
    setForm(merged.voice);
    if (!merged.clashes.length && !again) return save(merged.voice, theirs, true);
    setSaving(false);
    if (merged.clashes.length) setClashes(merged.clashes);
    else setError("Someone else saved the brand voice again while this was saving. Check it and save again.");
  }

  // Their version of the parts both changed; the other changes here stay.
  function useTheirs() {
    if (!clashes) return;
    setForm((f) => {
      const next: Record<keyof Voice, unknown> = { ...f };
      for (const k of clashes) next[k] = base[k];
      return next as Voice;
    });
    setClashes(null);
  }

  return (
    <Sheet
      titleId="voice-title"
      title="Brand voice"
      subtitle={
        <span>
          {clientName}
          {base.updatedAt ? ` · Updated ${formatWhen(base.updatedAt)}${base.updatedBy ? ` by ${base.updatedBy}` : ""}` : ""}
        </span>
      }
      onClose={close}
      busy={saving}
      footer={
        canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {clashes && (
              <p role="status" className="w-full rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {base.updatedBy ?? "Someone else"} saved the brand voice
                {base.updatedAt ? ` (${formatWhen(base.updatedAt)})` : ""} since you opened it, with a different{" "}
                {voiceFieldsText(clashes)}. Keep yours, or use theirs for {clashes.length === 1 ? "it" : "those"}. Their other
                changes are in the form already.
              </p>
            )}
            {error && <p className="w-full rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button type="button" onClick={() => save()} disabled={saving || (!dirty && !clashes)} className={primaryButton}>
              {saving && <Loader2 size={14} className="animate-spin" aria-hidden />} {clashes ? "Keep mine" : "Save brand voice"}
            </button>
            {clashes && (
              <button type="button" onClick={useTheirs} disabled={saving} className={secondaryButton}>
                Use theirs
              </button>
            )}
            <button type="button" onClick={close} disabled={saving} className={secondaryButton}>
              Cancel
            </button>
          </div>
        ) : undefined
      }
    >
      {!canEdit ? (
        <ReadOnly voice={voice} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-zinc-600">VizionIQ writes every draft in this voice, and the checklist checks drafts against it.</p>
          <Field label={`Messaging pillars (up to ${L.pillars})`} htmlFor="voice-pillars" hint="The themes the brand always comes back to, e.g. Outcome-led, Pipeline-first, No jargon.">
            <ChipInput id="voice-pillars" values={form.pillars} onChange={(v) => set("pillars", v)} max={L.pillars} maxChars={L.pillarChars} placeholder="Add a pillar" />
          </Field>
          <Field label="Tone" htmlFor="voice-tone">
            <textarea
              id="voice-tone"
              rows={3}
              maxLength={L.tone}
              value={form.tone}
              onChange={(e) => set("tone", e.target.value)}
              className={inputClass}
              placeholder="e.g. Confident and plain-spoken. Short sentences. Talks about results, not features."
            />
          </Field>
          <Field label={`Words to avoid (up to ${L.avoid})`} htmlFor="voice-avoid" hint="VizionIQ won't use them, and the checklist flags any that get into a draft.">
            <ChipInput id="voice-avoid" values={form.avoid} onChange={(v) => set("avoid", v)} max={L.avoid} maxChars={L.avoidChars} placeholder="e.g. synergy" />
          </Field>
          <Field label={`Hashtags (up to ${L.hashtags})`} htmlFor="voice-hashtags" hint="VizionIQ picks the ones that fit each post.">
            <ChipInput
              id="voice-hashtags"
              values={form.hashtags}
              onChange={(v) => set("hashtags", v)}
              max={L.hashtags}
              maxChars={L.hashtagChars}
              placeholder="#thoughtleadership"
              normalize={normalizeHashtag}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Posting as" htmlFor="voice-author" hint="Shown in the preview.">
              <input id="voice-author" maxLength={L.authorName} value={form.authorName} onChange={(e) => set("authorName", e.target.value)} className={inputClass} placeholder={`e.g. ${clientName}`} />
            </Field>
            <Field label="LinkedIn headline" htmlFor="voice-headline">
              <input id="voice-headline" maxLength={L.authorHeadline} value={form.authorHeadline} onChange={(e) => set("authorHeadline", e.target.value)} className={inputClass} placeholder={`e.g. Founder at ${clientName}`} />
            </Field>
          </div>
          <Field label="Sample post" htmlFor="voice-sample" hint={`A post the brand likes. VizionIQ matches its voice, not its topic. ${form.samplePost.length.toLocaleString("en-US")} of ${L.samplePost.toLocaleString("en-US")} characters.`}>
            <textarea id="voice-sample" rows={7} maxLength={L.samplePost} value={form.samplePost} onChange={(e) => set("samplePost", e.target.value)} className={inputClass} />
          </Field>
          <Field
            label="Facts about the business"
            htmlFor="voice-facts"
            hint={`The only facts VizionIQ may use, in posts and in campaign plans: anything else becomes a [placeholder] for you to fill in. ${form.facts.length.toLocaleString("en-US")} of ${L.facts.toLocaleString("en-US")} characters.`}
          >
            <textarea
              id="voice-facts"
              rows={6}
              maxLength={L.facts}
              value={form.facts}
              onChange={(e) => set("facts", e.target.value)}
              className={inputClass}
              placeholder={"e.g. Family-owned since 1985. Showrooms in Warwick, Holliston and Westport. Authorized Amarr dealer. Free estimates. Serves eastern Massachusetts and Rhode Island."}
            />
          </Field>
        </div>
      )}
    </Sheet>
  );
}
