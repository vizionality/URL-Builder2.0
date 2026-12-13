"use client";

// A client's brand voice: messaging pillars, tone, words to avoid, hashtags, a
// sample post, who the posts are from and the facts about the business (which
// Campaign Plans use too). Claude writes to it and the checklist checks
// against it. Viewers see it without editing.
import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { VOICE_LIMITS, cleanVoice, normalizeHashtag, type Voice } from "@/lib/content";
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
}: {
  voice: StoredVoice;
  clientName: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (v: StoredVoice) => void;
}) {
  const [form, setForm] = useState<Voice>(voice);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const L = VOICE_LIMITS;
  const set = <K extends keyof Voice>(k: K, v: Voice[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = JSON.stringify(cleanVoice(form)) !== JSON.stringify(cleanVoice(voice));

  const close = () => {
    if (saving) return;
    if (dirty && !window.confirm("Discard your changes to the brand voice?")) return;
    onClose();
  };

  async function save() {
    setSaving(true);
    setError(null);
    const r = await sendJson("PUT", "/api/content/voice", { voice: cleanVoice(form) });
    setSaving(false);
    if (!r.ok) return setError(r.error);
    onSaved(r.data.voice as StoredVoice);
  }

  return (
    <Sheet
      titleId="voice-title"
      title="Brand voice"
      subtitle={
        <span>
          {clientName}
          {voice.updatedAt ? ` · Updated ${formatWhen(voice.updatedAt)}${voice.updatedBy ? ` by ${voice.updatedBy}` : ""}` : ""}
        </span>
      }
      onClose={close}
      busy={saving}
      footer={
        canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {error && <p className="w-full rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button type="button" onClick={save} disabled={saving || !dirty} className={primaryButton}>
              {saving && <Loader2 size={14} className="animate-spin" aria-hidden />} Save brand voice
            </button>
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
          <p className="text-sm text-zinc-600">Claude writes every draft in this voice, and the checklist checks drafts against it.</p>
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
          <Field label={`Words to avoid (up to ${L.avoid})`} htmlFor="voice-avoid" hint="Claude won't use them, and the checklist flags any that get into a draft.">
            <ChipInput id="voice-avoid" values={form.avoid} onChange={(v) => set("avoid", v)} max={L.avoid} maxChars={L.avoidChars} placeholder="e.g. synergy" />
          </Field>
          <Field label={`Hashtags (up to ${L.hashtags})`} htmlFor="voice-hashtags" hint="Claude picks the ones that fit each post.">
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
          <Field label="Sample post" htmlFor="voice-sample" hint={`A post the brand likes. Claude matches its voice, not its topic. ${form.samplePost.length.toLocaleString("en-US")} of ${L.samplePost.toLocaleString("en-US")} characters.`}>
            <textarea id="voice-sample" rows={7} maxLength={L.samplePost} value={form.samplePost} onChange={(e) => set("samplePost", e.target.value)} className={inputClass} />
          </Field>
          <Field
            label="Facts about the business"
            htmlFor="voice-facts"
            hint={`The only facts Claude may use, in posts and in campaign plans: anything else becomes a [placeholder] for you to fill in. ${form.facts.length.toLocaleString("en-US")} of ${L.facts.toLocaleString("en-US")} characters.`}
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
