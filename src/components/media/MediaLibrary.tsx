"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Clock, Copy, ExternalLink, FlaskConical, ImageOff, Images, LayoutGrid, List, Loader2, Search, Trash2, Upload, X } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { Notice, accountName } from "@/components/dashboard/GoogleAdsReport";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { GoogleAdsIcon } from "@/components/integrations/IntegrationIcons";
import { api, useClientPath } from "@/lib/client-scope";
import { createClient } from "@/lib/supabase/client";
import { downloadCsv } from "@/lib/csv";
import { formatCustomerId } from "@/lib/google-ads-core";
import { formatMoney, statusLabel } from "@/lib/google-ads-report";
import { presetRange } from "@/lib/report";
import { clearCache, getCached, setCached } from "@/lib/response-cache";
import { buildUtmUrl } from "@/lib/utm";
import {
  CHANNEL_LABEL,
  MAX_FILES_PER_UPLOAD,
  MEDIA_BUCKET,
  PLACEMENT_LABEL,
  STATUS_LABEL,
  THUMB_SIZE,
  UPLOAD_CHANNELS,
  UPLOAD_STATUSES,
  aspectLabel,
  filterMedia,
  formatBytes,
  imageRates,
  mediaCsvRows,
  nameFromFile,
  scoreNote,
  sortMedia,
  suggestedUtm,
  uploadProblem,
  uploadRates,
  type GoogleImage,
  type MediaFilters,
  type MediaItem,
  type MediaSort,
  type MediaStatus,
  type UploadChannel,
  type UploadImage,
  type UploadStatus,
} from "@/lib/media-library";
import { MAX_IMAGES, TEST_LETTERS, compareProblem, testKindOf, testQuery } from "@/lib/impact-test";

type Account = {
  customerId: string;
  name: string | null;
  currencyCode: string | null;
  synced: boolean;
  resultsFrom: string | null;
  updatedAt: string | null;
  problem: boolean;
  detail: string | null;
};

type GoogleSection = {
  state: "ok" | "setup" | "no_accounts" | "waiting";
  migration?: string;
  accounts: Account[];
  images: GoogleImage[];
  dataStart: string | null;
  updatedAt: string | null;
};

type Ga4State = { state: "ok" | "not_connected" | "no_property" | "error"; message?: string };

type Ok = {
  state: "ok";
  startDate: string;
  endDate: string;
  canEdit: boolean;
  isAdmin: boolean;
  website: string | null;
  google: GoogleSection;
  uploads: UploadImage[];
  ga4: Ga4State;
};

type Data = { state: "setup"; migration: string } | Ok;

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const count = (n: number) => n.toLocaleString("en-US");
const decimals = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const pct = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(v < 0.1 ? 2 : 1)}%`);
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const names = (list: Account[]) => list.map(accountName).join(", ");

const primaryButton =
  "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
const secondaryButton =
  "inline-flex items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const inputClass =
  "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const labelClass = "mb-1 block text-xs font-medium text-zinc-600";

// Only Google's own image hosts go through the app's image optimizer (see
// next.config.ts); anything else is shown as it is.
function canOptimize(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.search || u.port) return false;
    if (u.hostname === "tpc.googlesyndication.com") return u.pathname.startsWith("/simgad/");
    return u.hostname.endsWith(".googleusercontent.com");
  } catch {
    return false;
  }
}

const thumbOf = (item: MediaItem) => (item.kind === "google" ? item.url : item.thumbUrl);
const fullOf = (item: MediaItem) => (item.kind === "google" ? item.url : item.fullUrl);

// An image that fills its (relative) box: Google's resized through the app,
// then Google's own URL if that fails, then a placeholder.
export function Picture({ src, alt, sizes, google, small = false }: { src: string | null; alt: string; sizes: string; google: boolean; small?: boolean }) {
  const [step, setStep] = useState(0);
  if (!src || step >= 2) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-zinc-300" title={small ? (src ? "Image unavailable" : "No preview") : undefined}>
        <ImageOff size={small ? 16 : 28} aria-hidden />
        {!small && <span className="text-[11px] text-zinc-400">{src ? "Image unavailable" : "No preview"}</span>}
      </div>
    );
  }
  if (google && step === 0 && canOptimize(src)) {
    return <Image src={src} alt={alt} fill sizes={sizes} className="object-contain" onError={() => setStep(1)} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- signed storage URLs change every load, so the optimizer can't cache them
    <img src={src} alt={alt} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-contain" onError={() => setStep(2)} />
  );
}

function ScoreBadge({ item, size = "sm" }: { item: MediaItem; size?: "sm" | "lg" }) {
  const s = item.score;
  if (s.value === null) {
    if (s.reason === "no_results") return null;
    return (
      <span className="min-w-0 truncate rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-600 shadow-sm ring-1 ring-zinc-200" title="Not enough data">
        Not enough data
      </span>
    );
  }
  // 60+ is clearly above the average of similar images, below 40 clearly under it.
  const tone = s.value >= 60 ? "bg-green-600 text-white" : s.value >= 40 ? "bg-amber-400 text-amber-950" : "bg-rose-500 text-white";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums shadow-sm ${tone} ${size === "lg" ? "h-12 w-12 text-lg" : "h-8 min-w-8 px-1.5 text-sm"}`}
      title="Score from real results: 50 is the average of similar images"
    >
      {s.value}
    </span>
  );
}

const STATUS_TONE: Record<MediaStatus, string> = {
  approved: "bg-green-50 text-green-700",
  limited: "bg-amber-50 text-amber-800",
  disapproved: "bg-red-50 text-red-700",
  in_review: "bg-sky-50 text-sky-700",
  draft: "bg-zinc-100 text-zinc-600",
  unknown: "bg-zinc-100 text-zinc-500",
};

export function StatusChip({ status }: { status: MediaStatus }) {
  return <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}

// Where the image runs: its main Google Ads placement, or the channel picked for an upload.
const whereOf = (item: MediaItem) =>
  item.kind === "google" ? (item.placement ? PLACEMENT_LABEL[item.placement] : "Not in use") : CHANNEL_LABEL[item.channel];

// One line of results for a card or row.
function resultLine(item: MediaItem): string {
  if (item.kind === "google") {
    const t = item.totals;
    if (!t.impressions) return item.placement === "display" ? "No per-image results" : "No results in these dates";
    return `${count(t.impressions)} impr. · ${pct(imageRates(t).ctr)} CTR`;
  }
  if (!item.results) return "GA4 results unavailable";
  if (!item.results.sessions) return "No sessions in these dates";
  return `${plural(item.results.sessions, "session")} · ${pct(uploadRates(item.results).keyEventRate)} key events`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("Copy this:", text);
    return false;
  }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }
      }}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
      aria-label={label}
    >
      {copied ? <Check size={14} className="text-green-600" aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

async function sendJson(method: "POST" | "PATCH" | "DELETE", path: string, body: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const r = await fetch(api(path), { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) return { ok: false, error: typeof d.error === "string" ? d.error : "Something went wrong. Try again." };
    return { ok: true, data: d };
  } catch {
    return { ok: false, error: "Couldn't reach the app. Try again." };
  }
}

const PAGE_SIZE = 60;

// Select mode: what a card shows and whether it can be picked.
type PickState = { letter: string | null; disabled: boolean; why: string | null };

// A test compares up to MAX_IMAGES images of one kind (Google Ads or uploads).
function pickOf(selected: string[], key: string): PickState {
  const i = selected.indexOf(key);
  if (i >= 0) return { letter: TEST_LETTERS[i], disabled: false, why: null };
  if (selected.length >= MAX_IMAGES) return { letter: null, disabled: true, why: `A test compares up to ${MAX_IMAGES} images.` };
  if (selected.length && testKindOf(selected[0]) !== testKindOf(key)) {
    return { letter: null, disabled: true, why: "Compare Google Ads images with each other, or uploads with uploads." };
  }
  return { letter: null, disabled: false, why: null };
}

// Media Library: every image in the client's Google Ads accounts (from the
// nightly sync, never live from Google Ads) and the images uploaded here for
// other channels, each with its results in the range and a 0-100 score from
// real results against similar images. selectToCompare: open in select mode
// (the Impact Test page's New test).
export function MediaLibrary({ selectToCompare = false }: { selectToCompare?: boolean }) {
  const to = useClientPath();
  const router = useRouter();
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last30", includeToday: false, custom: presetRange("last30", today)! }));
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  // Bumped after an upload or edit to load the library again.
  const [version, setVersion] = useState(0);
  const url = api(`/api/media?startDate=${range.startDate}&endDate=${endDate}`);
  const [state, setState] = useState<{ url: string; version: number; data: Data | null; error: string | null } | null>(null);

  const [filters, setFilters] = useState<MediaFilters>({ query: "", source: "", channel: "", status: "", account: "" });
  const [sort, setSort] = useState<MediaSort>("score");
  const [view, setView] = useState<"grid" | "table">("grid");
  const [shownCount, setShownCount] = useState(PAGE_SIZE);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [banner, setBanner] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  // Select mode: the images picked for an Impact Test, in order (A, B, ...).
  const [selecting, setSelecting] = useState(selectToCompare);
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    const cached = getCached<Data>(url);
    if (cached) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- serve a cached report synchronously
      setState({ url, version, data: cached, error: null });
      return;
    }
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) {
          setState({ url, version, data: null, error: d.error ?? "Couldn't load the Media Library." });
          return;
        }
        // Not the setup notice: it should go as soon as the migration runs.
        if (d.state !== "setup") setCached(url, d);
        setState({ url, version, data: d, error: null });
      })
      .catch((e) => {
        if (!ac.signal.aborted) setState({ url, version, data: null, error: e instanceof Error && e.message ? e.message : "Couldn't load." });
      });
    return () => ac.abort();
  }, [url, version]);

  const loading = !state || state.url !== url || state.version !== version;
  const d = state?.data ?? null;
  const ok = d?.state === "ok" ? d : null;

  const items = useMemo<MediaItem[]>(() => (ok ? [...ok.google.images, ...ok.uploads] : []), [ok]);
  const shown = useMemo(() => sortMedia(filterMedia(items, filters), sort), [items, filters, sort]);
  const accountsById = useMemo(() => new Map((ok?.google.accounts ?? []).map((a) => [a.customerId, a])), [ok]);
  const open = openKey ? (items.find((i) => i.key === openKey) ?? null) : null;

  function reload() {
    clearCache();
    setVersion((v) => v + 1);
  }

  function setFilter<K extends keyof MediaFilters>(key: K, value: MediaFilters[K]) {
    setFilters((f) => ({ ...f, [key]: value }));
    setShownCount(PAGE_SIZE);
  }

  function toggleSelected(item: MediaItem) {
    setSelected((list) => {
      if (list.includes(item.key)) return list.filter((k) => k !== item.key);
      return pickOf(list, item.key).disabled ? list : [...list, item.key];
    });
  }

  function compare() {
    if (!ok || compareProblem(selected)) return;
    router.push(`${to("/impact-test")}?${testQuery({ items: selected, start: ok.startDate, end: ok.endDate })}`);
  }

  function exportCsv() {
    if (!ok) return;
    downloadCsv(
      `media-library_${ok.startDate}_${ok.endDate}.csv`,
      mediaCsvRows(shown, (id) => {
        const a = accountsById.get(id);
        return { name: a ? accountName(a) : formatCustomerId(id), currency: a?.currencyCode ?? null };
      })
    );
  }

  let body: React.ReactNode;
  if (state?.error && !d) {
    body = <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>;
  } else if (!d) {
    body = (
      <div className="flex items-center gap-2 py-16 text-zinc-400">
        <Loader2 size={18} className="animate-spin" />
        <span className="text-sm">Loading…</span>
      </div>
    );
  } else if (d.state === "setup") {
    body = (
      <Card title="The Media Library isn't set up yet" description="The database is missing the Media Library tables and storage.">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/{d.migration} in Supabase.</p>
      </Card>
    );
  } else {
    body = (
      <Library
        data={d}
        items={items}
        shown={shown}
        shownCount={shownCount}
        onShowMore={() => setShownCount((n) => n + PAGE_SIZE)}
        filters={filters}
        setFilter={setFilter}
        sort={sort}
        onSort={setSort}
        view={view}
        onView={setView}
        onOpen={(item) => (selecting ? toggleSelected(item) : setOpenKey(item.key))}
        selecting={selecting}
        selected={selected}
        onSelecting={(on) => {
          setSelecting(on);
          setSelected([]);
        }}
        onClearSelected={() => setSelected([])}
        onCompare={compare}
        onUpload={() => setUploading(true)}
        loading={loading}
        banner={banner}
        onDismissBanner={() => setBanner(null)}
        setupHref={to("/integrations/google-ads")}
        ga4Href={to("/integrations/google-analytics")}
      />
    );
  }

  const overlay = open !== null || uploading;
  return (
    <>
      <Header
        title="Media Library"
        subtitle="Every image asset, and how it performs"
        onExport={ok && shown.length ? exportCsv : undefined}
        actions={
          ok?.canEdit ? (
            <button type="button" onClick={() => setUploading(true)} className={primaryButton}>
              <Upload size={16} aria-hidden /> Upload images
            </button>
          ) : undefined
        }
      />
      <main className="flex-1 px-4 py-6 sm:px-6" inert={overlay}>
        {d?.state !== "setup" && (
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {ok && ok.google.accounts.length > 1 && (
              <select
                value={filters.account}
                onChange={(e) => setFilter("account", e.target.value)}
                className={selectClass}
                aria-label="Google Ads account"
              >
                <option value="">All Google Ads accounts</option>
                {ok.google.accounts.map((a) => (
                  <option key={a.customerId} value={a.customerId}>
                    {accountName(a)}
                  </option>
                ))}
              </select>
            )}
            {ok?.google.updatedAt && (
              <span className="inline-flex items-center gap-1 text-xs text-zinc-500" title="Google Ads images are synced every night.">
                <Clock size={12} aria-hidden /> Google Ads updated {formatUpdated(ok.google.updatedAt)}
              </span>
            )}
            <div className="ml-auto flex items-center gap-2">
              {loading && d && <Loader2 size={16} className="animate-spin text-zinc-400" />}
              <DateRangePicker value={dates} today={today} onChange={setDates} />
            </div>
          </div>
        )}
        {body}
      </main>
      {open && ok && (
        <DetailSheet
          key={open.key}
          item={open}
          data={ok}
          account={open.kind === "google" ? (accountsById.get(open.customerId) ?? null) : null}
          onClose={() => setOpenKey(null)}
          onChanged={(text) => {
            setBanner({ tone: "ok", text });
            reload();
          }}
          onDeleted={(text) => {
            setOpenKey(null);
            setBanner({ tone: "ok", text });
            reload();
          }}
        />
      )}
      {uploading && ok && (
        <UploadDialog
          onClose={() => setUploading(false)}
          onDone={(saved, failed) => {
            setUploading(false);
            if (saved) reload();
            setBanner(
              failed.length
                ? { tone: "warn", text: `${saved ? `Uploaded ${plural(saved, "image")}. ` : ""}${failed.join(" ")}` }
                : { tone: "ok", text: `Uploaded ${plural(saved, "image")}. Tag links with each image's utm_content to see its results.` }
            );
          }}
        />
      )}
    </>
  );
}

type SetFilter = <K extends keyof MediaFilters>(key: K, value: MediaFilters[K]) => void;

function Library({
  data,
  items,
  shown,
  shownCount,
  onShowMore,
  filters,
  setFilter,
  sort,
  onSort,
  view,
  onView,
  onOpen,
  selecting,
  selected,
  onSelecting,
  onClearSelected,
  onCompare,
  onUpload,
  loading,
  banner,
  onDismissBanner,
  setupHref,
  ga4Href,
}: {
  data: Ok;
  items: MediaItem[];
  shown: MediaItem[];
  shownCount: number;
  onShowMore: () => void;
  filters: MediaFilters;
  setFilter: SetFilter;
  sort: MediaSort;
  onSort: (s: MediaSort) => void;
  view: "grid" | "table";
  onView: (v: "grid" | "table") => void;
  onOpen: (item: MediaItem) => void;
  selecting: boolean;
  selected: string[];
  onSelecting: (on: boolean) => void;
  onClearSelected: () => void;
  onCompare: () => void;
  onUpload: () => void;
  loading: boolean;
  banner: { tone: "ok" | "warn"; text: string } | null;
  onDismissBanner: () => void;
  setupHref: string;
  ga4Href: string;
}) {
  const g = data.google;
  const waitingFor = g.state === "ok" ? g.accounts.filter((a) => !a.synced) : [];
  const problems = g.accounts.filter((a) => a.synced && a.problem);
  const partial = g.state === "ok" && g.dataStart !== null && g.dataStart > data.startDate;
  const googleCount = items.filter((i) => i.kind === "google").length;
  const ran = items.filter((i) => (i.kind === "google" ? i.totals.impressions > 0 : (i.results?.sessions ?? 0) > 0)).length;
  const scored = items.filter((i) => i.score.value !== null).length;
  const attention = items.filter((i) => i.status === "disapproved" || i.status === "limited").length;
  const page = shown.slice(0, shownCount);

  return (
    <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      {banner && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-md px-3 py-2 text-sm ${banner.tone === "ok" ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}
        >
          {banner.tone === "ok" && <Check size={16} className="mt-0.5 shrink-0" aria-hidden />}
          <span className="flex-1">{banner.text}</span>
          <button type="button" onClick={onDismissBanner} aria-label="Dismiss" className="rounded p-0.5 hover:bg-black/5">
            <X size={14} />
          </button>
        </div>
      )}
      {g.state === "setup" && (
        <Notice>Google Ads images need a database update: an admin needs to run supabase/migrations/{g.migration} in Supabase.</Notice>
      )}
      {g.state === "waiting" && (
        <Notice>
          Images from {names(g.accounts)} show here after the next Google Ads sync. An admin can start it with Sync now on the{" "}
          <Link href={setupHref} className="font-medium underline">
            Google Ads setup page
          </Link>
          ; otherwise it runs overnight.
        </Notice>
      )}
      {waitingFor.length > 0 && (
        <Notice>
          {names(waitingFor)} {waitingFor.length === 1 ? "is" : "are"} waiting for the first image sync and not included yet.
        </Notice>
      )}
      {problems.length > 0 && (
        <Notice>
          Some image data for {problems.length === 1 ? accountName(problems[0]) : `${problems.length} accounts`}{" "}couldn&apos;t update at the last
          sync, so it may be out of date.
          {problems.some((a) => a.detail) && <> ({problems.map((a) => a.detail).filter(Boolean).join("; ")})</>}{" "}
          <Link href={setupHref} className="font-medium underline">
            Google Ads setup
          </Link>
        </Notice>
      )}
      {data.uploads.length > 0 && data.ga4.state !== "ok" && (
        <Notice>
          {data.ga4.state === "not_connected"
            ? "Connect Google Analytics to see how uploaded images perform."
            : data.ga4.state === "no_property"
              ? "Pick a GA4 property for this client to see how uploaded images perform."
              : `Results for uploaded images couldn't load: ${data.ga4.message ?? "GA4 report failed."}`}{" "}
          {data.ga4.state !== "error" && data.isAdmin && (
            <Link href={ga4Href} className="font-medium underline">
              Google Analytics setup
            </Link>
          )}
        </Notice>
      )}
      {partial && g.dataStart && (
        <p className="text-sm text-zinc-500">
          Google Ads image results start {formatDay(g.dataStart)}: the first image sync goes back 90 days and the app keeps 120 days.
        </p>
      )}

      {g.state === "no_accounts" && (
        <Card>
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <GoogleAdsIcon className="h-10 w-10 shrink-0" />
            <div className="flex-1">
              <h2 className="text-base font-semibold text-zinc-900">Add your Google Ads images</h2>
              <p className="mt-1 text-sm text-zinc-500">
                Link this client&apos;s Google Ads accounts to see every image in them, with its results and score.
              </p>
            </div>
            <Link href={setupHref} className={primaryButton}>
              Set up Google Ads
            </Link>
          </div>
        </Card>
      )}

      {items.length > 0 && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Images" value={count(items.length)} sub={`${count(googleCount)} from Google Ads, ${count(items.length - googleCount)} uploaded`} />
          <Stat label="Ran in these dates" value={count(ran)} sub="With impressions or GA4 sessions" />
          <Stat label="Scored" value={count(scored)} sub="Enough results to compare" />
          <Stat label="Need attention" value={count(attention)} sub="Disapproved or limited in Google Ads" />
        </div>
      )}

      {items.length === 0 ? (
        g.state !== "no_accounts" || data.canEdit ? (
          <Card>
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <Images size={32} className="text-zinc-300" aria-hidden />
              <div>
                <h2 className="text-base font-semibold text-zinc-900">No images yet</h2>
                <p className="mt-1 max-w-md text-sm text-zinc-500">
                  {g.state === "ok"
                    ? "The linked Google Ads accounts have no image assets. "
                    : "Google Ads images show here once their accounts sync. "}
                  {data.canEdit ? "Upload creative for LinkedIn, Meta, email and other channels to keep it all in one place." : ""}
                </p>
              </div>
              {data.canEdit && (
                <button type="button" onClick={onUpload} className={primaryButton}>
                  <Upload size={16} aria-hidden /> Upload images
                </button>
              )}
            </div>
          </Card>
        ) : null
      ) : (
        <Card>
          <Toolbar
            filters={filters}
            setFilter={setFilter}
            sort={sort}
            onSort={onSort}
            view={view}
            onView={onView}
            selecting={selecting}
            onSelecting={onSelecting}
          />
          {selecting && (
            <p className="mt-3 text-sm text-zinc-600">
              Pick 2 to {MAX_IMAGES} images that ran over the same dates, all from Google Ads or all uploaded, then click Compare.
            </p>
          )}
          {shown.length === 0 ? (
            <p className="py-10 text-center text-sm text-zinc-400">No images match these filters.</p>
          ) : view === "grid" ? (
            <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {page.map((item) => (
                <li key={item.key}>
                  <MediaCard item={item} onOpen={() => onOpen(item)} pick={selecting ? pickOf(selected, item.key) : undefined} />
                </li>
              ))}
            </ul>
          ) : (
            <MediaTable items={page} onOpen={onOpen} pickFor={selecting ? (item) => pickOf(selected, item.key) : undefined} />
          )}
          {shown.length > shownCount && (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm text-zinc-500">
              <span>
                Showing {count(shownCount)} of {count(shown.length)}
              </span>
              <button type="button" onClick={onShowMore} className={secondaryButton}>
                Show more
              </button>
            </div>
          )}
          <p className="mt-4 text-xs text-zinc-500">
            Scores compare each image&apos;s click-through and conversion rates with the account&apos;s other images in the same placement
            (1,000+ impressions), and each upload&apos;s key event and engagement rates with the channel&apos;s other uploads (100+ GA4
            sessions). 50 is their average; higher is better.
          </p>
        </Card>
      )}

      {selecting && <CompareBar selected={selected} items={items} onClear={onClearSelected} onCompare={onCompare} />}
    </div>
  );
}

// Stays at the bottom of the screen while picking images for an Impact Test.
function CompareBar({
  selected,
  items,
  onClear,
  onCompare,
}: {
  selected: string[];
  items: MediaItem[];
  onClear: () => void;
  onCompare: () => void;
}) {
  const problem = compareProblem(selected);
  const picked = selected.map((key) => items.find((i) => i.key === key)).filter((i): i is MediaItem => Boolean(i));
  return (
    <div className="sticky bottom-4 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-lg" role="region" aria-label="Compare images">
      {picked.length > 0 && (
        <div className="flex -space-x-2" aria-hidden>
          {picked.map((item) => (
            <span key={item.key} className="relative h-9 w-9 overflow-hidden rounded-md bg-zinc-50 ring-2 ring-white">
              <Picture src={thumbOf(item)} alt="" sizes="36px" google={item.kind === "google"} />
            </span>
          ))}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-zinc-900" aria-live="polite">
          {selected.length} of {MAX_IMAGES} selected
        </p>
        <p className="text-xs text-zinc-500">{problem ?? "Compares them on the days they all ran in these dates."}</p>
      </div>
      <button type="button" onClick={onClear} disabled={!selected.length} className={secondaryButton}>
        Clear
      </button>
      <button type="button" onClick={onCompare} disabled={Boolean(problem)} className={primaryButton}>
        <FlaskConical size={16} aria-hidden /> Compare
      </button>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900">{value}</p>
      <p className="mt-1 text-xs text-zinc-500">{sub}</p>
    </div>
  );
}

function Toolbar({
  filters,
  setFilter,
  sort,
  onSort,
  view,
  onView,
  selecting,
  onSelecting,
}: {
  filters: MediaFilters;
  setFilter: SetFilter;
  sort: MediaSort;
  onSort: (s: MediaSort) => void;
  view: "grid" | "table";
  onView: (v: "grid" | "table") => void;
  selecting: boolean;
  onSelecting: (on: boolean) => void;
}) {
  const toggle = (v: "grid" | "table") =>
    `inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium ${view === v ? "bg-zinc-900 text-white" : "bg-white text-zinc-600 hover:bg-zinc-50"}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-48 flex-1">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
        <input
          type="search"
          value={filters.query}
          onChange={(e) => setFilter("query", e.target.value)}
          placeholder="Search names, campaigns, utm_content"
          aria-label="Search images"
          className="w-full rounded-md border border-zinc-200 bg-white py-1.5 pl-8 pr-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none"
        />
      </label>
      <select value={filters.source} onChange={(e) => setFilter("source", e.target.value as MediaFilters["source"])} className={selectClass} aria-label="Source">
        <option value="">All sources</option>
        <option value="google">Google Ads</option>
        <option value="upload">Uploaded</option>
      </select>
      <select value={filters.channel} onChange={(e) => setFilter("channel", e.target.value as MediaFilters["channel"])} className={selectClass} aria-label="Channel">
        <option value="">All channels</option>
        {UPLOAD_CHANNELS.map((c) => (
          <option key={c} value={c}>
            {CHANNEL_LABEL[c]}
          </option>
        ))}
      </select>
      <select value={filters.status} onChange={(e) => setFilter("status", e.target.value as MediaFilters["status"])} className={selectClass} aria-label="Status">
        <option value="">All statuses</option>
        {(Object.keys(STATUS_LABEL) as MediaStatus[]).map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
          </option>
        ))}
      </select>
      <select value={sort} onChange={(e) => onSort(e.target.value as MediaSort)} className={selectClass} aria-label="Sort">
        <option value="score">Sort: Score</option>
        <option value="newest">Sort: Newest</option>
        <option value="name">Sort: Name</option>
      </select>
      <div className="flex overflow-hidden rounded-md border border-zinc-200" role="group" aria-label="View">
        <button type="button" className={toggle("grid")} aria-pressed={view === "grid"} onClick={() => onView("grid")}>
          <LayoutGrid size={14} aria-hidden /> Grid
        </button>
        <button type="button" className={`${toggle("table")} border-l border-zinc-200`} aria-pressed={view === "table"} onClick={() => onView("table")}>
          <List size={14} aria-hidden /> Table
        </button>
      </div>
      <button
        type="button"
        onClick={() => onSelecting(!selecting)}
        aria-pressed={selecting}
        className={
          selecting
            ? "inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
            : "inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
        }
      >
        {selecting ? <X size={14} aria-hidden /> : <FlaskConical size={14} aria-hidden />}
        {selecting ? "Done" : "Select to compare"}
      </button>
    </div>
  );
}

// The circle on a card in select mode: the image's letter once picked.
function PickMark({ pick }: { pick: PickState }) {
  return (
    <span
      className={`absolute bottom-2 left-2 flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold shadow-sm ring-2 ${
        pick.letter ? "bg-green-600 text-white ring-white" : "bg-white/90 ring-zinc-300"
      }`}
      aria-hidden
    >
      {pick.letter}
    </span>
  );
}

const GRID_SIZES = "(min-width: 1280px) 18vw, (min-width: 1024px) 22vw, (min-width: 640px) 30vw, 46vw";

function MediaCard({ item, onOpen, pick }: { item: MediaItem; onOpen: () => void; pick?: PickState }) {
  const size = [aspectLabel(item.width, item.height), item.width && item.height ? `${item.width}×${item.height}` : null].filter(Boolean).join(" · ");
  const picked = Boolean(pick?.letter);
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={pick?.disabled}
      aria-pressed={pick ? picked : undefined}
      title={pick?.why ?? undefined}
      className={`group flex h-full w-full flex-col overflow-hidden rounded-lg border bg-white text-left shadow-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500 ${
        picked ? "border-green-500 ring-2 ring-green-500" : "border-zinc-200 hover:border-green-300 hover:shadow"
      } ${pick?.disabled ? "cursor-not-allowed opacity-50 hover:border-zinc-200 hover:shadow-sm" : ""}`}
    >
      <div className="relative aspect-square w-full bg-zinc-50">
        <Picture src={thumbOf(item)} alt={item.name} sizes={GRID_SIZES} google={item.kind === "google"} />
        {pick && <PickMark pick={pick} />}
        {/* One row, so the score and the source never overlap on a narrow card. */}
        <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-1">
          <ScoreBadge item={item} />
          <span className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-zinc-200" title={item.kind === "google" ? "From Google Ads" : "Uploaded"}>
            {item.kind === "google" ? <GoogleAdsIcon className="h-3.5 w-3.5" /> : <Upload size={13} className="text-zinc-600" aria-hidden />}
            <span className="sr-only">{item.kind === "google" ? "From Google Ads" : "Uploaded"}</span>
          </span>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <p className="truncate text-sm font-medium text-zinc-900" title={item.name}>
          {item.name}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          <StatusChip status={item.status} />
          <span className="truncate text-[11px] text-zinc-500">{whereOf(item)}</span>
        </div>
        <p className="mt-auto truncate text-xs tabular-nums text-zinc-600">{resultLine(item)}</p>
        {size && <p className="truncate text-[11px] text-zinc-400">{size}</p>}
      </div>
    </button>
  );
}

const th = "whitespace-nowrap py-2 pr-3 text-left text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";

function MediaTable({ items, onOpen, pickFor }: { items: MediaItem[]; onOpen: (item: MediaItem) => void; pickFor?: (item: MediaItem) => PickState }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[760px]">
        <thead className="border-b border-zinc-200">
          <tr>
            {pickFor && (
              <th scope="col" className={`${th} w-8`}>
                <span className="sr-only">Compare</span>
              </th>
            )}
            <th scope="col" className={th}>
              Image
            </th>
            <th scope="col" className={th}>
              Status
            </th>
            <th scope="col" className={th}>
              Where
            </th>
            <th scope="col" className={`${th} text-right`}>
              Impr. / sessions
            </th>
            <th scope="col" className={`${th} text-right`} title="Click-through rate, or engagement rate for uploads">
              CTR / engaged
            </th>
            <th scope="col" className={`${th} text-right`} title="Conversion rate, or key event rate for uploads">
              Conv. / key events
            </th>
            <th scope="col" className={`${th} text-right`}>
              Score
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {items.map((item) => {
            const g = item.kind === "google" ? imageRates(item.totals) : null;
            const u = item.kind === "upload" ? uploadRates(item.results) : null;
            const volume = item.kind === "google" ? item.totals.impressions : item.results?.sessions;
            const pick = pickFor?.(item);
            return (
              <tr
                key={item.key}
                className={`${pick?.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-zinc-50"} ${pick?.letter ? "bg-green-50/60" : ""}`}
                onClick={() => onOpen(item)}
                title={pick?.why ?? undefined}
              >
                {pick && (
                  <td className="py-2 pr-3">
                    <label className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={Boolean(pick.letter)}
                        disabled={pick.disabled}
                        onChange={() => onOpen(item)}
                        aria-label={`Compare ${item.name}`}
                        className="h-4 w-4 accent-green-600"
                      />
                      <span className="w-3 text-xs font-semibold text-zinc-800">{pick.letter}</span>
                    </label>
                  </td>
                )}
                <td className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={(e) => {
                      // The row handles the click; once is enough (twice would undo a pick).
                      e.stopPropagation();
                      onOpen(item);
                    }}
                    className="flex max-w-xs items-center gap-2 text-left"
                  >
                    <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-zinc-50 ring-1 ring-zinc-200">
                      <Picture src={thumbOf(item)} alt="" sizes="40px" google={item.kind === "google"} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-zinc-900">{item.name}</span>
                      <span className="block truncate text-xs text-zinc-500">{item.kind === "google" ? "Google Ads" : `Uploaded · ${item.utmContent}`}</span>
                    </span>
                  </button>
                </td>
                <td className="py-2 pr-3">
                  <StatusChip status={item.status} />
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-sm text-zinc-700">{whereOf(item)}</td>
                <td className={td}>{volume ? count(volume) : "-"}</td>
                <td className={td}>{g ? pct(g.ctr) : pct(u?.engagementRate ?? null)}</td>
                <td className={td}>{g ? pct(g.conversionRate) : pct(u?.keyEventRate ?? null)}</td>
                <td className={td}>{item.score.value ?? <span className="text-xs text-zinc-400">{item.score.reason === "no_results" ? "-" : "Not enough data"}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Detail sheet ----------

function useEscape(onClose: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, enabled]);
}

function DetailSheet({
  item,
  data,
  account,
  onClose,
  onChanged,
  onDeleted,
}: {
  item: MediaItem;
  data: Ok;
  account: Account | null;
  onClose: () => void;
  onChanged: (text: string) => void;
  onDeleted: (text: string) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEscape(onClose, !busy);
  const full = fullOf(item);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="media-detail-title"
        className="flex h-full w-full max-w-lg flex-col overflow-y-auto bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-zinc-200 bg-white px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="media-detail-title" className="truncate text-base font-semibold text-zinc-900" title={item.name}>
              {item.name}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
              <StatusChip status={item.status} />
              <span>{item.kind === "google" ? `Google Ads${account ? ` · ${accountName(account)}` : ""}` : `Uploaded · ${CHANNEL_LABEL[item.channel]}`}</span>
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-5 px-5 py-4">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-zinc-50 ring-1 ring-zinc-200">
            <Picture src={full} alt={item.name} sizes="(min-width: 640px) 480px, 100vw" google={item.kind === "google"} />
          </div>
          {full && (
            <a href={full} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline">
              Open full size <ExternalLink size={14} aria-hidden />
            </a>
          )}

          <section className="flex items-start gap-3 rounded-lg border border-zinc-200 p-3">
            {item.score.value !== null ? (
              <ScoreBadge item={item} size="lg" />
            ) : (
              <span className="flex h-12 shrink-0 items-center rounded-full bg-zinc-100 px-3 text-xs font-medium text-zinc-600">
                {item.score.reason === "no_results" ? "No score" : "Not enough data"}
              </span>
            )}
            <p className="text-sm text-zinc-600">{scoreNote(item)}</p>
          </section>

          {item.kind === "google" ? <GoogleDetails item={item} account={account} /> : <UploadDetails item={item} data={data} setBusy={setBusy} onChanged={onChanged} onDeleted={onDeleted} />}
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-zinc-50 px-3 py-2">
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-zinc-900">{value}</p>
    </div>
  );
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-zinc-500">{k}</dt>
          <dd className="min-w-0 break-words text-zinc-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function GoogleDetails({ item, account }: { item: GoogleImage; account: Account | null }) {
  const r = imageRates(item.totals);
  const currency = account?.currencyCode ?? null;
  const money = (v: number | null) => (v === null ? "-" : formatMoney(v, currency));
  return (
    <>
      <section>
        <h3 className="mb-2 text-sm font-semibold text-zinc-900">Results in these dates</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Metric label="Impressions" value={count(item.totals.impressions)} />
          <Metric label="Clicks" value={count(item.totals.clicks)} />
          <Metric label="CTR" value={pct(r.ctr)} />
          <Metric label="Conversions" value={decimals(item.totals.conversions)} />
          <Metric label="Conversion rate" value={pct(r.conversionRate)} />
          <Metric label="Cost per conversion" value={money(r.costPerConversion)} />
        </div>
        {item.totals.costMicros > 0 && (
          <p className="mt-2 text-xs text-zinc-500">
            {money(r.cost)} spent on ads that showed this image. Google splits results by image only where it reports them per asset.
          </p>
        )}
      </section>

      {item.uses.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-zinc-900">By placement and campaign</h3>
          <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
            {item.uses.map((u) => (
              <li key={`${u.placement}|${u.campaignId}`} className="flex items-center gap-3 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-zinc-900">{u.campaignId ? (u.campaignName ?? `Campaign ${u.campaignId}`) : "Account image assets"}</p>
                  <p className="text-xs text-zinc-500">{PLACEMENT_LABEL[u.placement]}</p>
                </div>
                <div className="text-right text-xs tabular-nums text-zinc-600">
                  <div>{count(u.impressions)} impr.</div>
                  <div>
                    {pct(imageRates(u).ctr)} CTR · {decimals(u.conversions)} conv.
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {item.links.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-zinc-900">Set up in</h3>
          <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
            {item.links.map((l) => {
              const status = statusLabel(l.status);
              return (
                <li key={`${l.placement}|${l.campaignId}|${l.groupId}|${l.adId}|${l.fieldType}`} className="px-3 py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 flex-1 truncate font-medium text-zinc-900">{l.campaignName ?? `Campaign ${l.campaignId}`}</p>
                    {status && <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">{status}</span>}
                  </div>
                  <p className="truncate text-xs text-zinc-500">
                    {l.placement === "pmax" ? "Asset group" : "Ad group"}: {l.groupName ?? l.groupId}
                    {l.fieldType ? ` · ${fieldTypeLabel(l.fieldType)}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold text-zinc-900">Details</h3>
        <Facts
          rows={[
            ["Asset ID", item.assetId],
            ["Account", account ? `${accountName(account)} (${formatCustomerId(item.customerId)})` : formatCustomerId(item.customerId)],
            ["Size", [item.width && item.height ? `${item.width}×${item.height}` : null, aspectLabel(item.width, item.height), formatBytes(item.fileSize)].filter(Boolean).join(" · ") || "-"],
            ["Type", item.mimeType ? item.mimeType.replace("image/", "").toUpperCase() : "-"],
            ["Role", item.role === "logo" ? "Logo" : "Image"],
            ["Made by", item.automatic ? "Google (automatically created)" : "Advertiser"],
            ["In the app since", item.firstSeenAt ? formatDay(item.firstSeenAt.slice(0, 10)) : "-"],
          ]}
        />
      </section>
    </>
  );
}

function fieldTypeLabel(f: string): string {
  const known: Record<string, string> = {
    MARKETING_IMAGE: "Landscape image",
    SQUARE_MARKETING_IMAGE: "Square image",
    PORTRAIT_MARKETING_IMAGE: "Portrait image",
    TALL_PORTRAIT_MARKETING_IMAGE: "Tall portrait image",
    LOGO: "Square logo",
    LANDSCAPE_LOGO: "Landscape logo",
    BUSINESS_LOGO: "Business logo",
    AD_IMAGE: "Image",
  };
  return known[f] ?? f.charAt(0) + f.slice(1).toLowerCase().replace(/_/g, " ");
}

function websiteUrl(domain: string | null): string {
  if (!domain) return "";
  return /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
}

function UploadDetails({
  item,
  data,
  setBusy,
  onChanged,
  onDeleted,
}: {
  item: UploadImage;
  data: Ok;
  setBusy: (b: boolean) => void;
  onChanged: (text: string) => void;
  onDeleted: (text: string) => void;
}) {
  const r = uploadRates(item.results);
  const [form, setForm] = useState({
    name: item.name,
    channel: item.channel as UploadChannel,
    campaign: item.campaign ?? "",
    status: item.status as UploadStatus,
    utmContent: item.utmContent,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const suggested = suggestedUtm(item.channel);
  const [link, setLink] = useState({ baseUrl: websiteUrl(data.website), source: suggested.source, medium: suggested.medium, campaign: item.campaign ?? "" });
  const built = buildUtmUrl({ ...link, content: item.utmContent });
  const dirty =
    form.name !== item.name ||
    form.channel !== item.channel ||
    form.campaign !== (item.campaign ?? "") ||
    form.status !== item.status ||
    form.utmContent !== item.utmContent;

  async function save() {
    setSaving(true);
    setBusy(true);
    setError(null);
    const r = await sendJson("PATCH", "/api/media/assets", {
      id: item.id,
      name: form.name,
      channel: form.channel,
      campaign: form.campaign,
      status: form.status,
      utmContent: form.utmContent,
    });
    setSaving(false);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onChanged(`Saved ${form.name}.`);
  }

  async function remove() {
    setSaving(true);
    setBusy(true);
    setError(null);
    const r = await sendJson("DELETE", "/api/media/assets", { ids: [item.id] });
    setSaving(false);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onDeleted(`Deleted ${item.name}.`);
  }

  return (
    <>
      <section>
        <h3 className="mb-2 text-sm font-semibold text-zinc-900">Results in these dates</h3>
        {item.results ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Metric label="Sessions" value={count(item.results.sessions)} />
            <Metric label="Engagement rate" value={pct(r.engagementRate)} />
            <Metric label="Key events" value={decimals(item.results.keyEvents)} />
            <Metric label="Key event rate" value={pct(r.keyEventRate)} />
          </div>
        ) : (
          <p className="text-sm text-zinc-500">GA4 results aren&apos;t available right now.</p>
        )}
        <p className="mt-2 text-xs text-zinc-500">
          From GA4 sessions on links tagged utm_content={item.utmContent}, with the client&apos;s bot filter.
        </p>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-zinc-900">Tagged link</h3>
        <p className="mb-2 text-xs text-zinc-500">Use this link wherever the image runs, so its visits count here.</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className={labelClass}>Website URL</span>
            <input className={inputClass} value={link.baseUrl} onChange={(e) => setLink({ ...link, baseUrl: e.target.value })} placeholder="https://example.com/page" />
          </label>
          <label>
            <span className={labelClass}>utm_source</span>
            <input className={inputClass} value={link.source} onChange={(e) => setLink({ ...link, source: e.target.value })} />
          </label>
          <label>
            <span className={labelClass}>utm_medium</span>
            <input className={inputClass} value={link.medium} onChange={(e) => setLink({ ...link, medium: e.target.value })} />
          </label>
          <label className="sm:col-span-2">
            <span className={labelClass}>utm_campaign</span>
            <input className={inputClass} value={link.campaign} onChange={(e) => setLink({ ...link, campaign: e.target.value })} />
          </label>
        </div>
        <div className="mt-2 flex items-start gap-2 rounded-md bg-zinc-50 p-2">
          <p className={`min-w-0 flex-1 break-all text-xs ${built.ok ? "text-zinc-800" : "text-zinc-500"}`}>{built.ok ? built.url : built.error}</p>
          {built.ok && <CopyButton text={built.url} label="Copy the tagged link" />}
        </div>
      </section>

      {data.canEdit ? (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-zinc-900">Details</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className={labelClass}>Name</span>
              <input className={inputClass} value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Channel</span>
              <select className={`${inputClass} py-2`} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as UploadChannel })}>
                {UPLOAD_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Status</span>
              <select className={`${inputClass} py-2`} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as UploadStatus })}>
                {UPLOAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Campaign</span>
              <input className={inputClass} value={form.campaign} maxLength={100} onChange={(e) => setForm({ ...form, campaign: e.target.value })} placeholder="e.g. 2026_q1_summer_sale" />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>utm_content</span>
              <input
                className={`${inputClass} font-mono`}
                value={form.utmContent}
                maxLength={80}
                onChange={(e) => setForm({ ...form, utmContent: e.target.value.toLowerCase() })}
              />
              <span className="mt-1 block text-[11px] text-zinc-500">Changing it changes which GA4 sessions count for this image.</span>
            </label>
          </div>
          {error && <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={save} disabled={!dirty || saving} className={primaryButton}>
              {saving && !confirmDelete ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
              Save changes
            </button>
            {!confirmDelete ? (
              <button type="button" onClick={() => setConfirmDelete(true)} disabled={saving} className={`${secondaryButton} ml-auto text-red-700`}>
                <Trash2 size={14} aria-hidden /> Delete
              </button>
            ) : (
              <div className="ml-auto flex flex-wrap items-center gap-2 rounded-md bg-red-50 px-2 py-1.5 text-sm text-red-800" role="alert">
                <span>Delete this image and its file?</span>
                <button type="button" onClick={() => setConfirmDelete(false)} disabled={saving} className={secondaryButton}>
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={remove}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Trash2 size={14} aria-hidden />} Delete
                </button>
              </div>
            )}
          </div>
        </section>
      ) : null}

      <section>
        <h3 className="mb-2 text-sm font-semibold text-zinc-900">File</h3>
        <Facts
          rows={[
            ["utm_content", <code key="u" className="text-xs">{item.utmContent}</code>],
            ["Campaign", item.campaign ?? "-"],
            ["Size", [item.width && item.height ? `${item.width}×${item.height}` : null, aspectLabel(item.width, item.height), formatBytes(item.fileSize)].filter(Boolean).join(" · ") || "-"],
            ["Type", item.mimeType.replace("image/", "").toUpperCase()],
            ["Uploaded", `${formatDay(item.uploadedAt.slice(0, 10))}${item.uploadedBy ? ` by ${item.uploadedBy}` : ""}`],
            ...(item.updatedBy ? ([["Last edited", `${formatDay(item.updatedAt.slice(0, 10))} by ${item.updatedBy}`]] as [string, string][]) : []),
          ]}
        />
      </section>
    </>
  );
}

// ---------- Upload ----------

type Picked = {
  id: number;
  file: File;
  preview: string;
  problem: string | null;
  status: "ready" | "uploading" | "done" | "failed";
  message?: string;
};

// The image's size and a WebP thumbnail (THUMB_SIZE on the long side), made in
// the browser. No thumbnail where the browser can't make WebP (Safari): the
// library then shows the image itself.
async function prepare(file: File): Promise<{ thumb: Blob | null; width: number | null; height: number | null }> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, THUMB_SIZE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
    return { thumb: blob && blob.type === "image/webp" ? blob : null, width, height };
  } catch {
    return { thumb: null, width: null, height: null };
  }
}

type Signed = { id: string; file: { path: string; token: string }; thumb: { path: string; token: string } };

function UploadDialog({ onClose, onDone }: { onClose: () => void; onDone: (saved: number, failed: string[]) => void }) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [channel, setChannel] = useState<UploadChannel>("linkedin");
  const [campaign, setCampaign] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  useEscape(onClose, !working);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  // Previews are object URLs: free them when they go.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const set = previews.current;
    return () => set.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  function add(files: FileList | File[]) {
    const list = [...files].slice(0, MAX_FILES_PER_UPLOAD - picked.length);
    const next = list.map((file) => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { id: nextId.current++, file, preview, problem: uploadProblem(file), status: "ready" as const };
    });
    setPicked((p) => [...p, ...next]);
    if (files.length > list.length) setError(`Up to ${MAX_FILES_PER_UPLOAD} images at a time.`);
  }

  function removePicked(id: number) {
    setPicked((p) => p.filter((x) => x.id !== id));
  }

  const ready = picked.filter((p) => !p.problem && p.status !== "done");
  const update = (id: number, patch: Partial<Picked>) => setPicked((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  async function upload() {
    if (!ready.length) return;
    setWorking(true);
    setError(null);
    const list = ready;
    for (const p of list) update(p.id, { status: "uploading", message: undefined });
    const failed: string[] = [];
    const fail = (p: Picked, message: string) => {
      update(p.id, { status: "failed", message });
      failed.push(`${p.file.name}: ${message}`);
    };
    const prepared = await Promise.all(list.map((p) => prepare(p.file)));
    const signed = await sendJson("POST", "/api/media/uploads", { files: list.map((p) => ({ type: p.file.type, size: p.file.size })) });
    if (!signed.ok || !Array.isArray(signed.data.uploads)) {
      for (const p of list) update(p.id, { status: "ready" });
      setError(signed.ok ? "Couldn't start the upload. Try again." : signed.error);
      setWorking(false);
      return;
    }
    const uploads = signed.data.uploads as Signed[];
    const bucket = createClient().storage.from(MEDIA_BUCKET);
    const items: { id: string; type: string; size: number; name: string; width: number | null; height: number | null; thumb: boolean; pick: Picked }[] = [];
    // Two files at a time.
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const i = next++;
        const p = list[i];
        const s = uploads[i];
        if (!s?.file?.token) {
          fail(p, "Couldn't start this upload.");
          continue;
        }
        const res = await bucket.uploadToSignedUrl(s.file.path, s.file.token, p.file, { contentType: p.file.type });
        if (res.error) {
          fail(p, "The upload failed.");
          continue;
        }
        const thumb = prepared[i].thumb;
        let hasThumb = false;
        if (thumb && s.thumb?.token) {
          const t = await bucket.uploadToSignedUrl(s.thumb.path, s.thumb.token, thumb, { contentType: "image/webp" });
          hasThumb = !t.error;
        }
        items.push({
          id: s.id,
          type: p.file.type,
          size: p.file.size,
          name: nameFromFile(p.file.name),
          width: prepared[i].width,
          height: prepared[i].height,
          thumb: hasThumb,
          pick: p,
        });
      }
    };
    await Promise.all([worker(), worker()]);

    let saved = 0;
    if (items.length) {
      const r = await sendJson("POST", "/api/media/assets", {
        channel,
        campaign,
        items: items.map((it) => ({ id: it.id, type: it.type, size: it.size, name: it.name, width: it.width, height: it.height, thumb: it.thumb })),
      });
      if (!r.ok) {
        for (const it of items) fail(it.pick, r.error);
      } else {
        const savedIds = new Set((r.data.saved as string[] | undefined) ?? []);
        const problems = new Map(((r.data.failed as { id: string; message: string }[] | undefined) ?? []).map((f) => [f.id, f.message]));
        for (const it of items) {
          if (savedIds.has(it.id)) {
            saved++;
            update(it.pick.id, { status: "done" });
          } else fail(it.pick, problems.get(it.id) ?? "Couldn't save this image.");
        }
      }
    }
    setWorking(false);
    onDone(saved, failed);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-0 sm:items-center sm:p-4" onClick={() => !working && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-title"
        className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-xl bg-white shadow-xl sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-zinc-200 px-5 py-4">
          <div className="flex-1">
            <h2 id="upload-title" className="text-base font-semibold text-zinc-900">
              Upload images
            </h2>
            <p className="mt-0.5 text-sm text-zinc-500">PNG, JPEG, WebP or GIF, up to 10 MB each and {MAX_FILES_PER_UPLOAD} at a time.</p>
          </div>
          <button type="button" onClick={onClose} disabled={working} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (!working) add(e.dataTransfer.files);
            }}
            className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center text-sm ${dragging ? "border-green-500 bg-green-50" : "border-zinc-200 hover:bg-zinc-50"}`}
          >
            <Upload size={22} className="text-zinc-400" aria-hidden />
            <span className="font-medium text-zinc-700">Drop images here or choose files</span>
            <span className="text-xs text-zinc-500">Each image gets its own utm_content to tag links with.</span>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              disabled={working}
              className="sr-only"
              onChange={(e) => {
                if (e.target.files) add(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label>
              <span className={labelClass}>Channel</span>
              <select className={`${inputClass} py-2`} value={channel} disabled={working} onChange={(e) => setChannel(e.target.value as UploadChannel)}>
                {UPLOAD_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Campaign (optional)</span>
              <input className={inputClass} value={campaign} maxLength={100} disabled={working} onChange={(e) => setCampaign(e.target.value)} placeholder="e.g. 2026_q1_summer_sale" />
            </label>
          </div>
          {picked.length > 0 && (
            <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
              {picked.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-zinc-50 ring-1 ring-zinc-200">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the picked file */}
                    <img src={p.preview} alt="" className="h-full w-full object-cover" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-zinc-900">{p.file.name}</p>
                    <p className={`truncate text-xs ${p.problem || p.status === "failed" ? "text-red-600" : "text-zinc-500"}`}>
                      {p.problem ?? (p.status === "failed" ? p.message : p.status === "done" ? "Uploaded" : p.status === "uploading" ? "Uploading…" : formatBytes(p.file.size))}
                    </p>
                  </div>
                  {p.status === "uploading" ? (
                    <Loader2 size={16} className="animate-spin text-zinc-400" aria-label="Uploading" />
                  ) : p.status === "done" ? (
                    <Check size={16} className="text-green-600" aria-label="Uploaded" />
                  ) : (
                    <button type="button" onClick={() => removePicked(p.id)} disabled={working} aria-label={`Remove ${p.file.name}`} className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700">
                      <X size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3">
          <button type="button" onClick={onClose} disabled={working} className={secondaryButton}>
            Cancel
          </button>
          <button type="button" onClick={upload} disabled={working || !ready.length} className={primaryButton}>
            {working ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Upload size={16} aria-hidden />}
            {ready.length ? `Upload ${plural(ready.length, "image")}` : "Upload"}
          </button>
        </div>
      </div>
    </div>
  );
}
