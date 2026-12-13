"use client";

// Content: Claude drafts LinkedIn and Facebook posts in the client's brand
// voice. Each draft shows as the platform would (up to about "see more"),
// with a checklist of what the app can measure, Claude's read of the
// messaging pillars and a tagged link. Writers (analysts and admins) save
// drafts and send them for approval; approvers approve them or send them
// back with a note; writers then mark them as posted and follow their GA4
// results. Viewers read and copy the saved ones.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, Loader2, Plus, Search, Send, Sparkles, SlidersHorizontal } from "lucide-react";
import { Header } from "@/components/Header";
import { Notice } from "@/components/dashboard/GoogleAdsReport";
import { api, clientPath, useClientSlug } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { PREFILL_PARAMS, composerSuggestions, readDraftPrefill, type DraftPrefill } from "@/lib/content-bulk";
import { useBulkProjects, useUtmOptions } from "@/lib/storage";
import {
  MAX_DRAFT_COUNT,
  MAX_NOTE,
  MAX_POINTS,
  MAX_TOPIC,
  PLATFORMS,
  PLATFORM_IDS,
  attentionCounts,
  checkDraft,
  checkLink,
  defaultCampaign,
  draftLink,
  draftsCsv,
  fillLink,
  hasVoice,
  matchPillars,
  parseDrafts,
  statusCounts,
  taggedLink,
  type Attention,
  type DraftStatus,
  type GeneratedDraft,
  type Generation,
  type Platform,
  type PostResult,
  type ResultsState,
  type ReviewRights,
  type SavedDraft,
} from "@/lib/content";
import { atLeast } from "@/lib/roles";
import { useMe } from "@/lib/use-me";
import { refreshContentAttention, useContentAttention, type ClientAttention } from "@/lib/use-content-attention";
import { DraftChecklist, SummaryBadge } from "./DraftChecklist";
import { DraftSheet } from "./DraftSheet";
import { PostPreview, foldNote } from "./PostPreview";
import { VoiceSheet, type StoredVoice } from "./VoiceSheet";
import { CopyButton, PlatformMark, StatusBadge, ViewToggle, inputClass, labelClass, primaryButton, secondaryButton, selectClass, sendJson } from "./ui";
import { formatWhen } from "@/lib/dates";

type Usage = { spent: number; cap: number };
type ClientInfo = { name: string; domain: string | null };

type Base = { client: ClientInfo; canEdit: boolean; canApprove: boolean; isAdmin: boolean; userId: string };
type Ok = Base & {
  state: "ok";
  voice: StoredVoice;
  drafts: SavedDraft[];
  latest: Generation | null;
  configured: boolean;
  usage: Usage | null;
};
type Data = Ok | (Base & { state: "setup"; error: string });

// The saved drafts' status tabs ("approved" reads as ready to post).
type Tab = "all" | DraftStatus;
const TABS: { id: Tab; label: string; empty: string }[] = [
  { id: "all", label: "All", empty: "No drafts match." },
  { id: "draft", label: "Drafts", empty: "No drafts in progress." },
  { id: "in_review", label: "Waiting for approval", empty: "Nothing is waiting for approval." },
  { id: "changes_requested", label: "Changes requested", empty: "No drafts have changes requested." },
  { id: "approved", label: "Ready to post", empty: "Nothing approved is waiting to be posted." },
  { id: "posted", label: "Posted", empty: "Nothing is marked as posted yet." },
];

type Results = { state: ResultsState | null; results: Record<string, PostResult> };

// Drafts on the page: the last ones Claude wrote, or ones coming in.
type Shown = {
  id: string | null;
  platform: Platform;
  topic: string;
  linkUrl: string | null;
  campaign: string | null;
  drafts: (GeneratedDraft & { complete: boolean })[];
  // How many were asked for.
  count: number;
  streaming: boolean;
  createdAt: string | null;
  createdBy: string | null;
};

type Live = { platform: Platform; topic: string; count: number; linkUrl: string | null; campaign: string | null; utmContents: string[]; text: string };

// The last drafts Claude wrote (id null: written but not saved).
type LastGeneration = Omit<Generation, "id"> & { id: string | null };

const PAGE_SIZE = 30;
const LETTERS = "ABC";

// Reads a stream of JSON lines.
async function readLines(body: ReadableStream<Uint8Array>, onLine: (o: Record<string, unknown>) => void) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const take = (line: string) => {
    if (!line.trim()) return;
    try {
      onLine(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // A broken line: skip it.
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      take(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
    if (done) break;
  }
  take(buf + dec.decode());
}

const firstLine = (s: string) => s.trim().split("\n").find((l) => l.trim()) ?? "";
const money = (n: number) => `$${n.toFixed(2)}`;
const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

export function ContentStudio() {
  const slug = useClientSlug();
  const me = useMe();
  const [version, setVersion] = useState(0);
  const [load, setLoad] = useState<{ data: Data | null; error: string | null; version: number } | null>(null);
  const [voice, setVoice] = useState<StoredVoice | null>(null);
  const [drafts, setDrafts] = useState<SavedDraft[]>([]);
  const [generation, setGeneration] = useState<LastGeneration | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [tab, setStatusTab] = useState<Tab>("all");

  const [live, setLive] = useState<Live | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [draftTab, setDraftTab] = useState(0);
  const [platform, setPlatform] = useState<Platform>("linkedin");
  // What the composer starts with when a Bulk row's Draft a post opened the page.
  const [prefill, setPrefill] = useState<(DraftPrefill & { key: number }) | null>(null);

  const [voiceOpen, setVoiceOpen] = useState(false);
  // The open draft sheet: a saved draft's id, or null for one being written
  // here (which keeps its sheet once saved).
  const [sheet, setSheet] = useState<{ id: string | null; key: string } | null>(null);
  const setOpenDraft = (id: string) => setSheet({ id: id === "new" ? null : id, key: id === "new" ? `new-${Date.now()}` : id });

  useEffect(() => {
    const ac = new AbortController();
    fetch(api("/api/content"), { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) {
          setLoad({ data: null, error: typeof d.error === "string" ? d.error : "Couldn't load Content.", version });
          return;
        }
        const data = d as unknown as Data;
        setLoad({ data, error: null, version });
        if (data.state === "ok") {
          setVoice(data.voice);
          setDrafts(data.drafts);
          setGeneration(data.latest);
          setUsage(data.usage);
          // A link to one draft (?draft=<id>, from the Bulk Builder's Social
          // posts) opens it, and a Bulk row's Draft a post (?link=&campaign=
          // &platform=) fills in the composer, once.
          const url = new URL(window.location.href);
          const wanted = url.searchParams.get("draft");
          const fill = readDraftPrefill(url.searchParams);
          const used = ["draft", ...PREFILL_PARAMS].filter((k) => url.searchParams.has(k));
          if (used.length) {
            for (const k of used) url.searchParams.delete(k);
            window.history.replaceState(window.history.state, "", url);
          }
          if (wanted && data.drafts.some((x) => x.id === wanted)) setSheet({ id: wanted, key: wanted });
          if (fill && data.canEdit) {
            setPrefill({ ...fill, key: Date.now() });
            if (fill.platform) setPlatform(fill.platform);
          }
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) setLoad({ data: null, error: "Couldn't reach the app. Try again.", version });
      });
    return () => ac.abort();
  }, [version]);

  const data = load?.data ?? null;
  const ok = data?.state === "ok" ? data : null;
  const loading = !load || load.version !== version;
  const clientName = data?.client.name ?? "";
  const savedByUtm = useMemo(() => new Map(drafts.map((d) => [d.utmContent, d])), [drafts]);
  const canEdit = data?.canEdit ?? false;
  const canApprove = data?.canApprove ?? false;
  const rights: ReviewRights = useMemo(() => ({ canEdit, canApprove }), [canEdit, canApprove]);

  // GA4 results of the posted drafts: again whenever the posted ones change.
  // The last results stay on screen meanwhile.
  const postedKey = drafts
    .filter((d) => d.status === "posted")
    .map((d) => `${d.id}@${d.postedAt}`)
    .sort()
    .join(",");
  const okLoaded = data?.state === "ok";
  useEffect(() => {
    if (!okLoaded || !postedKey) return;
    const ac = new AbortController();
    fetch(api("/api/content/results"), { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load the posts' results.");
        setResults({ state: d.ga4 as ResultsState, results: (d.results ?? {}) as Record<string, PostResult> });
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setResults((r) => ({ state: { state: "error", message: e instanceof Error ? e.message : "Couldn't load the posts' results." }, results: r?.results ?? {} }));
      });
    return () => ac.abort();
  }, [okLoaded, postedKey]);

  // What needs this person here (from the drafts on screen) and in other clients.
  const attention = useContentAttention(Boolean(me && (atLeast(me.role, "analyst") || me.canApproveContent)));
  const userId = data?.userId ?? "";
  const here: Attention = useMemo(
    () =>
      attentionCounts(
        drafts.map((d) => ({ clientId: "here", status: d.status, submittedById: d.submittedById })),
        { userId, ...rights }
      ).get("here") ?? { waiting: 0, changes: 0, ready: 0 },
    [drafts, userId, rights]
  );
  const elsewhere = (attention?.clients ?? []).filter((c) => c.slug !== slug);

  function showTab(t: Tab) {
    setStatusTab(t);
    requestAnimationFrame(() => document.getElementById("saved-drafts")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  const shown: Shown | null = useMemo(() => {
    if (live) {
      const pillars = voice?.pillars ?? [];
      return {
        id: null,
        platform: live.platform,
        topic: live.topic,
        linkUrl: live.linkUrl,
        campaign: live.campaign,
        drafts: parseDrafts(live.text).map((d, i) => ({
          angle: d.angle,
          body: d.body,
          pillars: matchPillars(d.pillars, pillars),
          utmContent: live.utmContents[i] ?? "",
          complete: d.complete,
        })),
        count: live.count,
        streaming: true,
        createdAt: null,
        createdBy: null,
      };
    }
    if (!generation) return null;
    return {
      ...generation,
      drafts: generation.drafts.map((d) => ({ ...d, complete: true })),
      count: generation.drafts.length,
      streaming: false,
    };
  }, [live, generation, voice?.pillars]);

  async function generate(input: { platform: Platform; topic: string; points: string; link: string; campaign: string; pillars: string[]; count: number }) {
    setGenError(null);
    setDraftTab(0);
    setLive({ platform: input.platform, topic: input.topic.trim(), count: input.count, linkUrl: null, campaign: null, utmContents: [], text: "" });
    let res: Response;
    try {
      res = await fetch(api("/api/content/generate"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    } catch {
      setLive(null);
      return setGenError("Couldn't reach the app. Try again.");
    }
    if (!res.ok || !res.body) {
      const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      setLive(null);
      return setGenError(typeof d.error === "string" ? d.error : "Couldn't write drafts. Try again.");
    }
    let finished = false;
    try {
      await readLines(res.body, (o) => {
        if (o.type === "start") {
          setLive((l) =>
            l && {
              ...l,
              linkUrl: typeof o.linkUrl === "string" ? o.linkUrl : null,
              campaign: typeof o.campaign === "string" ? o.campaign : null,
              utmContents: Array.isArray(o.utmContents) ? (o.utmContents as string[]) : [],
            }
          );
        } else if (o.type === "text" && typeof o.text === "string") {
          const piece = o.text;
          setLive((l) => l && { ...l, text: l.text + piece });
        } else if (o.type === "done") {
          finished = true;
          setGeneration(o.generation as LastGeneration);
          if (o.usage) setUsage(o.usage as Usage);
          setLive(null);
        } else if (o.type === "error") {
          finished = true;
          setGenError(typeof o.error === "string" ? o.error : "Couldn't write drafts. Try again.");
          setLive(null);
        }
      });
    } catch {
      // The connection dropped: handled below.
    }
    if (!finished) {
      setLive(null);
      setGenError("The connection dropped before the drafts came through. If Claude finished, they show here after a reload.");
    }
  }

  function upsertDraft(d: SavedDraft) {
    setDrafts((list) => [d, ...list.filter((x) => x.id !== d.id)]);
  }

  const openSaved = sheet?.id ? (drafts.find((d) => d.id === sheet.id) ?? null) : null;
  const overlay = voiceOpen || sheet !== null;

  let body: React.ReactNode;
  if (loading && !data) {
    body = (
      <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white p-6 text-sm text-zinc-500 shadow-sm">
        <Loader2 size={16} className="animate-spin" aria-hidden /> Loading Content…
      </div>
    );
  } else if (load?.error && !data) {
    body = (
      <div className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
        <p className="text-sm text-red-700">{load.error}</p>
        <button type="button" onClick={() => setVersion((v) => v + 1)} className={`${secondaryButton} mt-3`}>
          Try again
        </button>
      </div>
    );
  } else if (data?.state === "setup") {
    body = <Notice>{data.error}</Notice>;
  } else if (ok && voice) {
    body = (
      <div className="space-y-6">
        <NeedsYou here={here} elsewhere={elsewhere} onShow={showTab} />
        {ok.canEdit ? (
          <Composer
            key={`${slug}:${prefill?.key ?? 0}`}
            prefill={prefill}
            drafts={drafts}
            platform={platform}
            onPlatform={setPlatform}
            clientName={clientName}
            voice={voice}
            configured={ok.configured}
            busy={live !== null}
            error={genError}
            usage={ok.isAdmin ? usage : null}
            onVoice={() => setVoiceOpen(true)}
            onGenerate={generate}
          />
        ) : (
          <p className="rounded-xl border border-zinc-200 bg-white px-5 py-4 text-sm text-zinc-600 shadow-sm">
            {ok.canApprove
              ? "You approve drafts here: open one that's waiting to approve it, or send it back with a note. Analysts and admins write them."
              : "Your role is view-only: you can read and copy the saved drafts below. Analysts and admins write new ones."}
          </p>
        )}
        {shown && ok.canEdit && (
          <Generated
            shown={shown}
            tab={Math.min(draftTab, Math.max(0, shown.drafts.length - 1))}
            onTab={setDraftTab}
            voice={voice}
            clientName={clientName}
            rights={rights}
            savedByUtm={savedByUtm}
            onSaved={upsertDraft}
            onOpen={setOpenDraft}
          />
        )}
        <SavedDrafts drafts={drafts} voice={voice} canEdit={ok.canEdit} results={results?.results ?? null} tab={tab} onTab={setStatusTab} onOpen={setOpenDraft} />
      </div>
    );
  }

  return (
    <>
      <Header
        title="Content"
        subtitle="Draft on-brand LinkedIn and Facebook posts"
        onExport={ok && drafts.length ? () => downloadCsv(`content-drafts-${slug || "client"}.csv`, draftsCsv(drafts, results?.results)) : undefined}
        actions={
          ok && voice ? (
            <button type="button" onClick={() => setVoiceOpen(true)} className={secondaryButton}>
              <SlidersHorizontal size={16} aria-hidden /> Brand voice
            </button>
          ) : undefined
        }
      />
      <main className="flex-1 px-4 py-6 sm:px-6" inert={overlay}>
        {body}
      </main>
      {voiceOpen && ok && voice && (
        <VoiceSheet
          voice={voice}
          clientName={clientName}
          canEdit={ok.canEdit}
          onClose={() => setVoiceOpen(false)}
          onSaved={(v) => {
            setVoice(v);
            setVoiceOpen(false);
          }}
        />
      )}
      {sheet && ok && voice && (sheet.id === null || openSaved) && (
        <DraftSheet
          key={sheet.key}
          draft={openSaved}
          newPlatform={platform}
          voice={voice}
          clientName={clientName}
          rights={rights}
          result={openSaved ? (results?.results[openSaved.id] ?? null) : null}
          resultsState={results?.state ?? null}
          onClose={() => setSheet(null)}
          onSaved={(d) => {
            upsertDraft(d);
            // A new draft becomes the saved one, in the same sheet.
            setSheet((s) => s && { ...s, id: d.id });
          }}
          onDeleted={(id) => {
            setDrafts((list) => list.filter((d) => d.id !== id));
            setSheet(null);
          }}
        />
      )}
    </>
  );
}

// ---------- Composer ----------

function Composer({
  prefill,
  drafts,
  platform,
  onPlatform,
  clientName,
  voice,
  configured,
  busy,
  error,
  usage,
  onVoice,
  onGenerate,
}: {
  // The link and campaign from a Bulk row's Draft a post.
  prefill: DraftPrefill | null;
  // The saved drafts, whose links the Link field suggests.
  drafts: SavedDraft[];
  platform: Platform;
  onPlatform: (p: Platform) => void;
  clientName: string;
  voice: StoredVoice;
  configured: boolean;
  busy: boolean;
  error: string | null;
  usage: Usage | null;
  onVoice: () => void;
  onGenerate: (input: { platform: Platform; topic: string; points: string; link: string; campaign: string; pillars: string[]; count: number }) => void;
}) {
  const [topic, setTopic] = useState("");
  const [points, setPoints] = useState("");
  const [link, setLink] = useState(prefill?.link ?? "");
  const [campaign, setCampaign] = useState(prefill?.campaign ?? "");
  const [picked, setPicked] = useState<string[]>([]);
  const [count, setCount] = useState(MAX_DRAFT_COUNT);
  const [options] = useUtmOptions();
  const [bulk] = useBulkProjects();
  // Pages and campaigns already used in the Bulk Builder (and pages in drafts).
  const suggestions = useMemo(() => composerSuggestions(bulk?.projects ?? [], options, drafts), [bulk, options, drafts]);
  const linkCheck = checkLink(link);
  const pillars = picked.filter((p) => voice.pillars.includes(p));
  const overBudget = usage !== null && usage.spent >= usage.cap;
  const canGenerate = configured && !busy && topic.trim().length > 0 && linkCheck.ok && !overBudget;
  const also = [
    voice.tone ? "tone" : "",
    voice.avoid.length ? `${voice.avoid.length} word${voice.avoid.length === 1 ? "" : "s"} to avoid` : "",
    voice.hashtags.length ? `${voice.hashtags.length} hashtag${voice.hashtags.length === 1 ? "" : "s"}` : "",
    voice.samplePost ? "a sample post" : "",
  ].filter(Boolean);

  return (
    <form
      className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (canGenerate) onGenerate({ platform, topic, points, link: link.trim(), campaign, pillars, count });
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5" role="group" aria-label="Format">
          {PLATFORM_IDS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={platform === p}
              onClick={() => onPlatform(p)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
                platform === p ? "bg-white text-zinc-900 shadow-sm ring-1 ring-zinc-200" : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              <PlatformMark platform={p} size={15} /> {PLATFORMS[p].label}
            </button>
          ))}
        </div>
        <span className="inline-flex max-w-full items-center truncate rounded-full bg-zinc-100 px-3 py-1 text-sm font-medium text-zinc-700">{clientName}</span>
      </div>

      <h2 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-900">Draft on-brand content.</h2>
      {prefill && (
        <p className="mt-2 text-sm text-zinc-600">
          From the Bulk Builder: {prefill.campaign ? "the link and campaign are" : "the link is"} filled in. Add a topic, then Generate.
        </p>
      )}

      {!hasVoice(voice) && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <span className="min-w-0 flex-1">No brand voice yet. Set one up so drafts sound like {clientName}.</span>
          <button type="button" onClick={onVoice} className={secondaryButton}>
            Set up brand voice
          </button>
        </div>
      )}

      <div className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Messaging pillars</p>
          <button type="button" onClick={onVoice} className="text-xs font-medium text-green-700 hover:underline">
            Edit brand voice
          </button>
        </div>
        {voice.pillars.length ? (
          <>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Pillars to lean on">
              {voice.pillars.map((p) => {
                const on = pillars.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPicked(on ? picked.filter((x) => x !== p) : [...picked, p])}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-medium ring-1 ${
                      on ? "bg-green-50 text-green-800 ring-green-300" : "bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50"
                    }`}
                  >
                    {on && <Check size={13} aria-hidden />} {p}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-zinc-500">
              {pillars.length ? `Leaning on ${pillars.join(", ")}.` : "Pick the ones this post should lean on, or none to let Claude choose."}
              {also.length ? ` The voice also sets ${also.join(", ")}.` : ""}
            </p>
          </>
        ) : (
          <p className="mt-1.5 text-sm text-zinc-500">No messaging pillars yet. Add them in the brand voice.</p>
        )}
      </div>

      <div className="mt-5">
        <label htmlFor="content-topic" className={labelClass}>
          Topic
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="content-topic"
            autoFocus={prefill !== null}
            value={topic}
            maxLength={MAX_TOPIC}
            onChange={(e) => setTopic(e.target.value)}
            className={`${inputClass} py-2.5 text-base sm:text-sm`}
            placeholder="e.g. Why B2B video needs a funnel, not a film"
          />
          <button type="submit" disabled={!canGenerate} className={`${primaryButton} shrink-0 py-2.5`}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />}
            {busy ? "Writing…" : "Generate"}
          </button>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <label htmlFor="content-points" className={labelClass}>
            Key points (optional)
          </label>
          <textarea
            id="content-points"
            rows={4}
            maxLength={MAX_POINTS}
            value={points}
            onChange={(e) => setPoints(e.target.value)}
            className={inputClass}
            placeholder="Facts, results, offers or dates to include. Claude won't make any up: it leaves [placeholders] instead."
          />
        </div>
        <div className="grid content-start gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="content-link" className={labelClass}>
              Link (optional)
            </label>
            <input
              id="content-link"
              type="url"
              inputMode="url"
              list="content-links"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              className={inputClass}
              placeholder="https://"
              aria-invalid={!linkCheck.ok}
              aria-describedby="content-link-help"
            />
            <datalist id="content-links">
              {suggestions.links.map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
            <p id="content-link-help" className={`mt-1 text-[11px] ${linkCheck.ok ? "text-zinc-500" : "text-red-700"}`}>
              {linkCheck.ok
                ? `Each draft gets it tagged: utm_source=${PLATFORMS[platform].utmSource}, utm_medium=social, its own utm_content.`
                : linkCheck.error}
            </p>
          </div>
          <div>
            <label htmlFor="content-campaign" className={labelClass}>
              Campaign
            </label>
            <input
              id="content-campaign"
              list="content-campaigns"
              value={campaign}
              maxLength={100}
              disabled={!link.trim()}
              onChange={(e) => setCampaign(e.target.value)}
              className={`${inputClass} font-mono text-xs disabled:bg-zinc-50`}
              placeholder={link.trim() ? defaultCampaign(topic || "social", new Date()) : "Add a link first"}
            />
            <datalist id="content-campaigns">
              {suggestions.campaigns.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="content-count" className={labelClass}>
              Drafts
            </label>
            <select id="content-count" value={count} onChange={(e) => setCount(Number(e.target.value))} className={`${selectClass} w-full py-2`}>
              {Array.from({ length: MAX_DRAFT_COUNT }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "1 draft" : `${n} drafts, different angles`}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {!configured && <p className="mt-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">AI drafts aren&apos;t set up on the server yet. An admin needs to add ANTHROPIC_API_KEY.</p>}
      {usage && (
        <p className={`mt-4 text-xs ${overBudget ? "text-red-700" : "text-zinc-500"}`}>
          AI this month: {money(usage.spent)} of {money(usage.cap)}, shared with Ask AI and Campaign Creator.
          {overBudget ? " The budget is used up until the 1st." : ""}
        </p>
      )}
    </form>
  );
}

// ---------- Drafts from Claude ----------

function Generated({
  shown,
  tab,
  onTab,
  voice,
  clientName,
  rights,
  savedByUtm,
  onSaved,
  onOpen,
}: {
  shown: Shown;
  tab: number;
  onTab: (i: number) => void;
  voice: StoredVoice;
  clientName: string;
  rights: ReviewRights;
  savedByUtm: Map<string, SavedDraft>;
  onSaved: (d: SavedDraft) => void;
  onOpen: (id: string) => void;
}) {
  const [view, setView] = useState<"desktop" | "phone">("desktop");
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The draft whose "Send for approval" note is open, and the note.
  const [sending, setSending] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const d = shown.drafts[tab] ?? null;
  const spec = PLATFORMS[shown.platform];
  const link = d && d.utmContent ? taggedLink({ linkUrl: shown.linkUrl, platform: shown.platform, campaign: shown.campaign, utmContent: d.utmContent }) : null;
  const text = d ? fillLink(d.body, link) : "";
  const items = d && d.complete ? checkDraft({ body: d.body, platform: shown.platform, avoid: voice.avoid, link }) : [];
  const saved = d ? (savedByUtm.get(d.utmContent) ?? null) : null;
  const pending = Math.max(0, shown.count - shown.drafts.length);

  // Saves it, sending it for approval or approving it at once when asked.
  async function save(draft: GeneratedDraft, step: { action: "submit" | "approve"; note?: string } | null = null) {
    setSaving(draft.utmContent);
    setError(null);
    const r = await sendJson("POST", "/api/content/drafts", {
      platform: shown.platform,
      topic: shown.topic,
      angle: draft.angle,
      body: draft.body,
      pillars: draft.pillars,
      linkUrl: shown.linkUrl ?? "",
      campaign: shown.campaign ?? "",
      utmContent: draft.utmContent,
      generationId: shown.id,
      ...(step ?? {}),
    });
    setSaving(null);
    if (!r.ok) return setError(r.error);
    setSending(null);
    setNote("");
    onSaved(r.data.draft as SavedDraft);
    if (step) refreshContentAttention();
  }

  return (
    <section className="rounded-xl border border-zinc-200 bg-white shadow-sm" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-5 py-3">
        <h2 className="text-base font-semibold text-zinc-900">{shown.streaming ? "Writing drafts…" : shown.drafts.length === 1 ? "Draft generated" : "Drafts generated"}</h2>
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700">
          <PlatformMark platform={shown.platform} size={12} /> {spec.name}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-zinc-500" title={shown.topic}>
          {shown.topic}
          {shown.createdAt ? ` · ${formatWhen(shown.createdAt)}` : ""}
        </span>
      </div>

      {shown.drafts.length === 0 ? (
        <div className="flex items-center gap-2 px-5 py-8 text-sm text-zinc-500">
          <Loader2 size={16} className="animate-spin" aria-hidden /> Claude is thinking about the angles…
        </div>
      ) : (
        <>
          <div className="flex gap-1 overflow-x-auto border-b border-zinc-200 px-3" role="tablist" aria-label="Drafts">
            {shown.drafts.map((g, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                id={`draft-tab-${i}`}
                aria-selected={i === tab}
                aria-controls="draft-panel"
                onClick={() => onTab(i)}
                className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${
                  i === tab ? "border-green-600 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800"
                }`}
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-100 text-[11px] font-semibold text-zinc-700">{LETTERS[i]}</span>
                {g.angle || `Draft ${i + 1}`}
                {!g.complete && <Loader2 size={13} className="animate-spin text-zinc-400" aria-label="Writing" />}
                {savedByUtm.has(g.utmContent) && <Check size={13} className="text-green-600" aria-label="Saved" />}
              </button>
            ))}
            {pending > 0 && shown.streaming && (
              <span className="inline-flex shrink-0 items-center px-3 py-2.5 text-sm text-zinc-400">
                {pending} more to come
              </span>
            )}
          </div>

          {d && (
            <div id="draft-panel" role="tabpanel" aria-labelledby={`draft-tab-${tab}`} className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-w-0">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900">Preview</h3>
                  <ViewToggle value={view} onChange={setView} />
                </div>
                <div className="flex justify-center rounded-lg bg-zinc-50 p-3">
                  <PostPreview
                    platform={shown.platform}
                    text={text}
                    name={voice.authorName || clientName}
                    headline={voice.authorHeadline}
                    view={view}
                    streaming={!d.complete}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-500">{foldNote(shown.platform, view)}</p>
              </div>
              <div className="space-y-4">
                <DraftChecklist items={items} pillars={d.complete ? d.pillars : null} brandPillars={voice.pillars} pending={!d.complete} />
                {link && (
                  <div>
                    <p className="mb-1 text-xs font-medium text-zinc-600">Tagged link</p>
                    <div className="flex items-start gap-2 rounded-md bg-zinc-50 px-3 py-2">
                      <code className="min-w-0 flex-1 break-all text-[11px] leading-4 text-zinc-700">{link}</code>
                      <CopyButton text={link} label="Copy the tagged link" />
                    </div>
                  </div>
                )}
                {error && (
                  <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                    {error}
                  </p>
                )}
                {saved ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={saved.status} />
                    <button type="button" onClick={() => onOpen(saved.id)} className={secondaryButton}>
                      Open
                    </button>
                    <CopyButton text={text} label="Copy the post">
                      Copy post
                    </CopyButton>
                  </div>
                ) : sending === d.utmContent ? (
                  <form
                    className="space-y-2 rounded-md border border-zinc-200 p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      save(d, { action: "submit", note });
                    }}
                  >
                    <label htmlFor="send-note" className={labelClass}>
                      Note for the approver (optional)
                    </label>
                    <textarea id="send-note" rows={2} maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" disabled={saving !== null} className={primaryButton}>
                        {saving === d.utmContent ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Send size={14} aria-hidden />} Send for approval
                      </button>
                      <button type="button" onClick={() => setSending(null)} disabled={saving !== null} className={secondaryButton}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {rights.canApprove && (
                      <button type="button" onClick={() => save(d, { action: "approve" })} disabled={!d.complete || shown.streaming || saving !== null} className={primaryButton}>
                        {saving === d.utmContent ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />} Save and approve
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSending(d.utmContent);
                        setNote("");
                      }}
                      disabled={!d.complete || shown.streaming || saving !== null}
                      className={rights.canApprove ? secondaryButton : primaryButton}
                    >
                      <Send size={14} aria-hidden /> Send for approval
                    </button>
                    <button type="button" onClick={() => save(d)} disabled={!d.complete || shown.streaming || saving !== null} className={secondaryButton}>
                      {saving === d.utmContent && !rights.canApprove && <Loader2 size={14} className="animate-spin" aria-hidden />} Save draft
                    </button>
                    <CopyButton text={text} label="Copy the post" disabled={!d.complete}>
                      Copy post
                    </CopyButton>
                  </div>
                )}
                {!saved && sending !== d.utmContent && d.complete && !shown.streaming && (
                  <p className="text-[11px] text-zinc-500">
                    {rights.canApprove ? "Approve it to post it, or save it to work on later." : "Send it for approval when it's ready, or save it to work on later."}
                  </p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ---------- What needs this person ----------

function NeedsYou({ here, elsewhere, onShow }: { here: Attention; elsewhere: ClientAttention[]; onShow: (t: Tab) => void }) {
  const items = [
    { n: here.waiting, tab: "in_review" as const, label: plural(here.waiting, "draft waiting for your approval", "drafts waiting for your approval") },
    { n: here.changes, tab: "changes_requested" as const, label: plural(here.changes, "of your drafts sent back with changes", "of your drafts sent back with changes") },
    { n: here.ready, tab: "approved" as const, label: plural(here.ready, "of your drafts approved and ready to post", "of your drafts approved and ready to post") },
  ].filter((i) => i.n > 0);
  if (!items.length && !elsewhere.length) return null;
  return (
    <section className="rounded-xl border border-green-200 bg-green-50/60 px-5 py-3 shadow-sm" aria-label="Needs you">
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-zinc-900">Needs you:</span>
          {items.map((i) => (
            <button
              key={i.tab}
              type="button"
              onClick={() => onShow(i.tab)}
              className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm font-medium text-green-800 ring-1 ring-green-200 hover:bg-green-50"
            >
              {i.label} <span aria-hidden>→</span>
            </button>
          ))}
        </div>
      )}
      {elsewhere.length > 0 && (
        <p className={`text-sm text-zinc-700 ${items.length ? "mt-2" : ""}`}>
          <span className="font-medium">Other clients:</span>{" "}
          {elsewhere.map((c, i) => (
            <span key={c.slug}>
              {i > 0 && " · "}
              <Link href={clientPath("/content", c.slug)} className="font-medium text-green-700 hover:underline">
                {c.name}
              </Link>{" "}
              <span className="text-zinc-500">
                ({[c.waiting ? `${fmt(c.waiting)} waiting` : "", c.changes ? `${fmt(c.changes)} sent back` : "", c.ready ? `${fmt(c.ready)} ready to post` : ""].filter(Boolean).join(", ")})
              </span>
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

// ---------- Saved drafts ----------

const at = (iso: string | null) => (iso ? ` ${formatWhen(iso)}` : "");

// Where a draft stands, in a few words.
function standing(d: SavedDraft): string {
  switch (d.status) {
    case "in_review":
      return `Sent${d.submittedBy ? ` by ${d.submittedBy}` : ""}${at(d.submittedAt)}`;
    case "changes_requested":
      return `${d.reviewedBy ?? "An approver"} asked for changes${at(d.reviewedAt)}`;
    case "approved":
      return `Approved${d.approvedBy ? ` by ${d.approvedBy}` : ""}${at(d.approvedAt)}`;
    case "posted":
      return `Posted${at(d.postedAt)}`;
    default:
      return `Edited${at(d.updatedAt)}${d.updatedBy ? ` by ${d.updatedBy}` : ""}`;
  }
}

function SavedDrafts({
  drafts,
  voice,
  canEdit,
  results,
  tab,
  onTab,
  onOpen,
}: {
  drafts: SavedDraft[];
  voice: StoredVoice;
  canEdit: boolean;
  results: Record<string, PostResult> | null;
  tab: Tab;
  onTab: (t: Tab) => void;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<"" | Platform>("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const counts = useMemo(() => statusCounts(drafts), [drafts]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return drafts
      .filter((d) => (!platform || d.platform === platform) && (tab === "all" || d.status === tab))
      .filter((d) => !q || [d.topic, d.angle, d.body, d.utmContent, d.campaign ?? ""].some((s) => s.toLowerCase().includes(q)))
      .map((d) => {
        const link = draftLink(d);
        return { d, link, text: fillLink(d.body, link), items: checkDraft({ body: d.body, platform: d.platform, avoid: voice.avoid, link }) };
      });
  }, [drafts, query, platform, tab, voice.avoid]);
  const filtered = Boolean(query.trim() || platform);

  return (
    <section id="saved-drafts" className="scroll-mt-4 rounded-xl border border-zinc-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-5 py-3">
        <h2 className="text-base font-semibold text-zinc-900">Saved drafts</h2>
        <span className="text-xs text-zinc-500">{fmt(drafts.length)} saved</span>
        {canEdit && (
          <button type="button" onClick={() => onOpen("new")} className={`${secondaryButton} ml-auto`}>
            <Plus size={14} aria-hidden /> Write your own
          </button>
        )}
      </div>

      {drafts.length > 0 && (
        <>
          <div className="flex gap-1 overflow-x-auto border-b border-zinc-100 px-3 pt-1" role="group" aria-label="Status">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={tab === t.id}
                onClick={() => {
                  onTab(t.id);
                  setLimit(PAGE_SIZE);
                }}
                className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${
                  tab === t.id ? "border-green-600 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800"
                }`}
              >
                {t.label}
                <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${tab === t.id ? "bg-green-100 text-green-800" : "bg-zinc-100 text-zinc-600"}`}>
                  {fmt(counts[t.id])}
                </span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-5 py-3">
            <div className="relative min-w-[12rem] flex-1">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE_SIZE);
                }}
                className={`${inputClass} py-1.5 pl-8`}
                placeholder="Search drafts"
                aria-label="Search drafts"
              />
            </div>
            <select value={platform} onChange={(e) => setPlatform(e.target.value as "" | Platform)} className={selectClass} aria-label="Platform">
              <option value="">All platforms</option>
              {PLATFORM_IDS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORMS[p].name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {drafts.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-zinc-500">
          {canEdit ? "No saved drafts yet. Generate drafts above and save the ones you like." : "No saved drafts yet."}
        </p>
      ) : rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-zinc-500">{filtered ? "No drafts match." : TABS.find((t) => t.id === tab)?.empty}</p>
      ) : (
        <ul className="divide-y divide-zinc-100">
          {rows.slice(0, limit).map(({ d, text, items }) => {
            const result = d.status === "posted" ? results?.[d.id] : undefined;
            const note = d.status === "in_review" ? d.submitNote : d.status === "changes_requested" ? d.reviewNote : null;
            return (
              <li key={d.id} className="flex items-start gap-2 px-3 py-1.5 sm:px-4">
                <button type="button" onClick={() => onOpen(d.id)} className="flex min-w-0 flex-1 items-start gap-3 rounded-md px-2 py-2 text-left hover:bg-zinc-50">
                  <span className="mt-0.5">
                    <PlatformMark platform={d.platform} size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-900">{firstLine(text) || "(empty)"}</span>
                    <span className="mt-0.5 block truncate text-xs text-zinc-500">{[d.topic || d.angle, standing(d)].filter(Boolean).join(" · ")}</span>
                    {note && <span className="mt-0.5 block truncate text-xs italic text-zinc-600">&ldquo;{note}&rdquo;</span>}
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={d.status} />
                      {d.status !== "posted" && <SummaryBadge items={items} />}
                      {result && (
                        <span className="text-xs tabular-nums text-zinc-600">
                          {plural(result.sessions, "session", "sessions")} · {plural(result.keyEvents, "key event", "key events")}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
                <div className="pt-2">
                  <CopyButton text={text} label={`Copy the post: ${firstLine(text).slice(0, 60)}`} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > limit && (
        <div className="border-t border-zinc-100 px-5 py-3 text-center">
          <button type="button" onClick={() => setLimit((n) => n + PAGE_SIZE)} className={secondaryButton}>
            Show more ({fmt(rows.length - limit)} left)
          </button>
        </div>
      )}
    </section>
  );
}
