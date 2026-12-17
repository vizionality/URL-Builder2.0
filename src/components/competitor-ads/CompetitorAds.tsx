"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, Loader2, Plus, RefreshCw, Search, Sparkles, Trash2, X } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { api } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatWhen } from "@/lib/dates";
import { hasRole, useMe } from "@/lib/use-me";
import { useInBrowser } from "@/lib/use-in-browser";
import {
  LONG_RUNNING_DAYS,
  NEW_DAYS,
  adsCsv,
  isLongRunning,
  isNew,
  type AdPlatform,
  type AdSummary,
  type CompetitorAd,
} from "@/lib/competitor-ads";

type Competitor = {
  id: string;
  name: string;
  metaPageId: string | null;
  metaPageName: string | null;
  googleAdvertiserId: string | null;
  googleDomain: string | null;
  fetchedAt: string | null;
  error: string | null;
  ads: CompetitorAd[];
  summary: AdSummary | null;
};
type Data =
  | { state: "setup"; error: string }
  | { state: "ok"; configured: boolean; today: string; watch: "on" | "off" | "setup"; canWatch: boolean; competitors: Competitor[] };

const LIB: Record<AdPlatform, string> = { meta: "Meta", google: "Google" };
const btn = "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const primary = "inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
const input = "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";

async function readJson(res: Response) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error ?? "Something went wrong. Try again.");
  return d;
}

export function CompetitorAds() {
  const me = useMe();
  const canEdit = hasRole(me, "analyst");
  const inBrowser = useInBrowser();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [lib, setLib] = useState<"all" | AdPlatform>("all");
  const [only, setOnly] = useState<"all" | "long" | "new">("all");
  const [sort, setSort] = useState<"days" | "newest">("days");

  const load = useCallback(() => {
    fetch(api("/api/competitors"))
      .then(readJson)
      .then((d: Data) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const list = data?.state === "ok" ? data.competitors : [];
  const current = list.find((c) => c.id === picked) ?? list[0] ?? null;
  const today = data?.state === "ok" ? data.today : "";

  const replace = (c: Competitor) =>
    setData((d) => (d?.state === "ok" ? { ...d, competitors: d.competitors.map((x) => (x.id === c.id ? c : x)) } : d));

  async function post(action: string, payload: Record<string, unknown>) {
    const res = await fetch(api("/api/competitors"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload }),
    });
    return readJson(res);
  }

  async function refresh(c: Competitor) {
    setBusy("refresh");
    setActionError(null);
    try {
      const d = await post("refresh", { id: c.id });
      if (d.competitor) replace(d.competitor);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Refresh failed.");
    } finally {
      setBusy(null);
    }
  }

  // After adding several: read each one's ads in turn; stop at the first
  // problem (such as the refresh limit) and say what's left.
  async function refreshEach(cs: Competitor[]) {
    setBusy("refresh");
    setActionError(null);
    for (let i = 0; i < cs.length; i++) {
      try {
        const d = await post("refresh", { id: cs[i].id });
        if (d.competitor) replace(d.competitor);
      } catch (e) {
        const left = cs.length - i;
        setActionError(`${e instanceof Error ? e.message : "Refresh failed."} ${left} still to read: click Refresh on each in a minute.`);
        break;
      }
    }
    setBusy(null);
  }

  // The weekly watch (admins): re-reads every competitor each week; new
  // launches go to the Anomalies tab and the daily email.
  async function toggleWatch(on: boolean) {
    setBusy("watch");
    setActionError(null);
    try {
      const d = await post("watch", { on });
      setData((cur) => (cur?.state === "ok" ? { ...cur, watch: d.watch } : cur));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't change the watch.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(c: Competitor) {
    setBusy("remove");
    setActionError(null);
    try {
      await post("remove", { id: c.id });
      setConfirmRemove(false);
      setPicked(null);
      setData((d) => (d?.state === "ok" ? { ...d, competitors: d.competitors.filter((x) => x.id !== c.id) } : d));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't remove it.");
    } finally {
      setBusy(null);
    }
  }

  const shown = useMemo(() => {
    if (!current) return [];
    const ads = current.ads.filter(
      (a) =>
        (lib === "all" || a.platform === lib) &&
        (only === "all" || (only === "long" ? isLongRunning(a) : isNew(a, today)))
    );
    return sort === "days"
      ? [...ads].sort((a, b) => (b.days ?? 0) - (a.days ?? 0))
      : [...ads].sort((a, b) => (b.start ?? "").localeCompare(a.start ?? ""));
  }, [current, lib, only, sort, today]);

  const exportCsv = () => {
    if (!current) return;
    downloadCsv(`competitor-ads_${current.name.replace(/[^\w-]+/g, "-")}.csv`, adsCsv(current.name, shown, today));
  };

  return (
    <>
      <Header
        title="Competitor Ads"
        subtitle="The ads competitors run now, from the Meta Ad Library and Google Ads Transparency Center"
        onExport={current && current.ads.length ? exportCsv : undefined}
      />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        {error && <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {!data && !error && (
          <div className="flex items-center gap-2 py-10 text-zinc-400">
            <Loader2 size={18} className="animate-spin" /> <span className="text-sm">Loading…</span>
          </div>
        )}
        {data?.state === "setup" && (
          <Card title="One step to turn this on">
            <p className="text-sm text-zinc-600">{data.error}</p>
          </Card>
        )}
        {data?.state === "ok" && (
          <>
            {!data.configured && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Reading the ad libraries needs a SearchApi key: add SEARCHAPI_API_KEY in Vercel, then redeploy.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {list.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setPicked(c.id);
                    setConfirmRemove(false);
                    setActionError(null);
                  }}
                  className={`rounded-full border px-3 py-1 text-sm ${current?.id === c.id ? "border-green-600 bg-green-50 font-medium text-green-800" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"}`}
                >
                  {c.name}
                </button>
              ))}
              {canEdit && list.length < 20 && (
                <button type="button" onClick={() => setAdding(true)} className={btn}>
                  <Plus size={14} aria-hidden /> Add competitor
                </button>
              )}
            </div>

            {list.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm">
                <label className="inline-flex items-center gap-2 font-medium text-zinc-800">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-green-600"
                    checked={data.watch === "on"}
                    disabled={!data.canWatch || data.watch === "setup" || busy !== null}
                    onChange={(e) => toggleWatch(e.target.checked)}
                  />
                  Watch these competitors weekly
                </label>
                <span className="text-zinc-500">
                  {data.watch === "setup"
                    ? "An admin needs to run supabase/migrations/20261225_competitor_watch.sql in Supabase first."
                    : `Each competitor is read again every week (about ${list.length * 2} SearchApi searches a week). New ads show on the Anomalies tab and in the daily email.${data.canWatch ? "" : " Admins turn this on."}`}
                </span>
              </div>
            )}

            {adding && canEdit && (
              <AddCompetitor
                configured={data.configured}
                onClose={() => setAdding(false)}
                onAddMany={async (items) => {
                  const d = await post("add_many", { items });
                  const added: Competitor[] = d.competitors ?? [];
                  setData((cur) => (cur?.state === "ok" ? { ...cur, competitors: [...cur.competitors, ...added] } : cur));
                  if (added[0]) setPicked(added[0].id);
                  setAdding(false);
                  if (data.configured) void refreshEach(added);
                }}
                onAdd={async (payload) => {
                  const d = await post("add", payload);
                  setData((cur) => (cur?.state === "ok" ? { ...cur, competitors: [...cur.competitors, d.competitor] } : cur));
                  setPicked(d.competitor.id);
                  setAdding(false);
                  if (data.configured) void refresh(d.competitor);
                }}
              />
            )}

            {list.length === 0 && !adding && (
              <Card title="No competitors yet">
                <p className="text-sm text-zinc-600">
                  {canEdit
                    ? "Add a competitor's Facebook page and Google advertiser to see the ads they run now, how long each has run, and what they launched lately."
                    : "An analyst or admin can add competitors to follow here."}
                </p>
              </Card>
            )}

            {current && (
              <>
                <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-600">
                  <span>
                    {[current.metaPageName || (current.metaPageId && `Facebook page ${current.metaPageId}`), current.googleAdvertiserId ? `Google advertiser ${current.googleAdvertiserId}` : current.googleDomain && `Google: ${current.googleDomain}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <span className="text-zinc-400">
                    {current.fetchedAt ? `Read ${inBrowser ? formatWhen(current.fetchedAt) : ""}` : "Not read yet"}
                  </span>
                  {canEdit && (
                    <div className="ml-auto flex items-center gap-2">
                      <button type="button" className={btn} disabled={busy !== null || !data.configured} onClick={() => refresh(current)}>
                        <RefreshCw size={14} aria-hidden className={busy === "refresh" ? "animate-spin" : ""} />
                        {busy === "refresh" ? "Reading the libraries…" : "Refresh"}
                      </button>
                      {confirmRemove ? (
                        <>
                          <button type="button" className={`${btn} text-rose-700`} disabled={busy !== null} onClick={() => remove(current)}>
                            Remove {current.name}?
                          </button>
                          <button type="button" className={btn} onClick={() => setConfirmRemove(false)}>Cancel</button>
                        </>
                      ) : (
                        <button type="button" className={btn} aria-label={`Remove ${current.name}`} onClick={() => setConfirmRemove(true)}>
                          <Trash2 size={14} aria-hidden />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {actionError && <p className="text-sm text-rose-700">{actionError}</p>}
                {current.error && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{current.error}</p>}

                {current.summary && (
                  <>
                    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                      <Stat label="Active ads" value={current.summary.active} note={`${current.summary.byPlatform.meta} Meta · ${current.summary.byPlatform.google} Google`} />
                      <Stat label="Long-running" value={current.summary.longRunning} note={`Active ${LONG_RUNNING_DAYS}+ days: likely working`} />
                      <Stat label="New launches" value={current.summary.fresh} note={`First shown in the last ${NEW_DAYS} days`} />
                      <Stat label="Formats" value={current.summary.formats.length} note={current.summary.formats.slice(0, 3).map((f) => `${f.count} ${f.format}`).join(", ") || "None"} />
                    </div>
                    {current.summary.skips.length > 0 && (
                      <Card title="What they don't run">
                        <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-700">
                          {current.summary.skips.map((s) => <li key={s}>{s}</li>)}
                        </ul>
                      </Card>
                    )}
                  </>
                )}

                {current.ads.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select value={lib} onChange={(e) => setLib(e.target.value as typeof lib)} aria-label="Library" className={btn}>
                      <option value="all">All libraries</option>
                      <option value="meta">Meta</option>
                      <option value="google">Google</option>
                    </select>
                    <select value={only} onChange={(e) => setOnly(e.target.value as typeof only)} aria-label="Show" className={btn}>
                      <option value="all">All ads</option>
                      <option value="long">Long-running ({LONG_RUNNING_DAYS}+ days)</option>
                      <option value="new">New (last {NEW_DAYS} days)</option>
                    </select>
                    <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort" className={btn}>
                      <option value="days">Longest running first</option>
                      <option value="newest">Newest first</option>
                    </select>
                    <span className="text-sm text-zinc-500">{shown.length} ads</span>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {shown.map((a) => <AdCard key={`${a.platform}:${a.id}`} ad={a} today={today} />)}
                </div>
                {current.fetchedAt && current.ads.length === 0 && !current.error && (
                  <p className="text-sm text-zinc-500">No active ads found in the libraries.</p>
                )}
                <p className="text-xs text-zinc-400">
                  The ad libraries show no spend or results for ordinary ads. An ad that keeps running is only a sign it works.
                  Meta&apos;s images expire after a while: Refresh reloads them.
                </p>
              </>
            )}
          </>
        )}
      </main>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <Card>
      <p className="text-xs font-medium text-zinc-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900">{value.toLocaleString("en-US")}</p>
      <p className="mt-1 truncate text-xs text-zinc-500" title={note}>{note}</p>
    </Card>
  );
}

function AdCard({ ad, today }: { ad: CompetitorAd; today: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
      <div className={`relative bg-zinc-100 ${ad.image && !broken ? "aspect-square" : "h-32"}`}>
        {ad.image && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote library images, shown as is
          <img src={ad.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center p-4 text-center text-sm text-zinc-400">
            {ad.platform === "google" ? `Google ${ad.format} ad: open it in the library to see it` : "No preview"}
          </div>
        )}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          <span className="rounded-full bg-white/90 px-2 py-0.5 text-xs font-medium text-zinc-800">{LIB[ad.platform]}</span>
          {isLongRunning(ad) && <span className="rounded-full bg-green-600 px-2 py-0.5 text-xs font-medium text-white">Long-running</span>}
          {isNew(ad, today) && <span className="rounded-full bg-sky-600 px-2 py-0.5 text-xs font-medium text-white">New</span>}
        </div>
        {ad.days != null && (
          <span className="absolute bottom-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-medium text-white">
            {ad.days} {ad.days === 1 ? "day" : "days"}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3 text-sm">
        <p className="text-xs text-zinc-500">
          {ad.format}
          {ad.placements.length > 0 && ` · ${ad.placements.join(", ")}`}
          {ad.start && ` · since ${ad.start}`}
          {!ad.active && " · stopped"}
        </p>
        {ad.title && <p className="font-medium text-zinc-900">{ad.title}</p>}
        {ad.text && <p className="line-clamp-4 whitespace-pre-line text-zinc-700">{ad.text}</p>}
        {ad.cta && <p className="text-xs text-zinc-500">Button: {ad.cta}</p>}
        <div className="mt-auto flex flex-wrap gap-3 pt-2 text-xs">
          {ad.url && (
            <a href={ad.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-green-700 hover:underline">
              View in library <ExternalLink size={12} aria-hidden />
            </a>
          )}
          {ad.link && (
            <a href={ad.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-zinc-600 hover:underline">
              Landing page <ExternalLink size={12} aria-hidden />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

type Found = { id: string; name: string; detail: string };
type Advertiser = { domain: string; name: string; count: number; phrases: string[]; title: string };

// Suggest competitors: the client's searches (its Google Ads search terms, or
// Claude's from its website), then who advertises on them on Google.
function Suggest({
  configured,
  onPick,
  onAddMany,
}: {
  configured: boolean;
  onPick: (a: Advertiser) => void;
  onAddMany: (list: Advertiser[]) => Promise<void>;
}) {
  // Suggestions ticked to add together (by website).
  const [ticked, setTicked] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const toggle = (d: string) => setTicked((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : cur.length >= 10 ? cur : [...cur, d]));
  async function addTicked(list: Advertiser[]) {
    setAdding(true);
    setError(null);
    try {
      await onAddMany(list.filter((a) => ticked.includes(a.domain)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add them.");
      setAdding(false);
    }
  }
  const [open, setOpen] = useState(false);
  const [phrases, setPhrases] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [area, setArea] = useState("");
  const [found, setFound] = useState<Advertiser[] | null>(null);
  // The suggestion last used (its row says so), and whether every area chip shows.
  const [used, setUsed] = useState<string | null>(null);
  const [allAreas, setAllAreas] = useState(false);
  const [searched, setSearched] = useState(0);
  const [busy, setBusy] = useState<"phrases" | "find" | "areas" | null>(null);
  // The places the client's campaigns target (null until asked).
  const [areas, setAreas] = useState<{ name: string; campaigns: number }[] | null>(null);
  const [areasNote, setAreasNote] = useState<string | null>(null);

  async function loadAreas() {
    setBusy("areas");
    setError(null);
    try {
      const d = await fetch(api("/api/competitors/areas")).then(readJson);
      setAreas(d.areas ?? []);
      setAreasNote(d.note ?? null);
      if (d.areas?.length && !area.trim()) setArea(d.areas[0].name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read the campaigns' areas.");
    } finally {
      setBusy(null);
    }
  }
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setOpen(true);
    setBusy("phrases");
    setError(null);
    try {
      const d = await fetch(api("/api/competitors/suggest")).then(readJson);
      setPhrases((d.phrases ?? []).join("\n"));
      setSource(
        d.source === "ads"
          ? "From this client's top Google Ads searches (last 30 days)."
          : d.source === "ai"
            ? "VizionIQ's guess from the client's website. Edit them to match what customers search."
            : (d.note ?? "Type the searches customers use, one per line.")
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't suggest searches.");
    } finally {
      setBusy(null);
    }
  }

  async function find() {
    setBusy("find");
    setError(null);
    try {
      const d = await fetch(api("/api/competitors/suggest"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phrases: phrases.split("\n"), area }),
      }).then(readJson);
      setFound(d.advertisers ?? []);
      setSearched(d.searched ?? 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The search failed.");
    } finally {
      setBusy(null);
    }
  }

  if (!open) {
    return (
      <button type="button" className={btn} onClick={start} disabled={!configured}>
        <Sparkles size={14} aria-hidden /> Suggest competitors
      </button>
    );
  }
  const count = phrases.split("\n").filter((p) => p.trim()).length;
  return (
    <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-medium text-zinc-800">Suggest competitors</span>
        <button type="button" aria-label="Close suggestions" onClick={() => setOpen(false)} className="text-zinc-500 hover:text-zinc-800">
          <X size={14} aria-hidden />
        </button>
      </div>
      {busy === "phrases" ? (
        <p className="flex items-center gap-2 text-zinc-500"><Loader2 size={14} className="animate-spin" aria-hidden /> Finding the searches to check…</p>
      ) : (
        <>
          <label className="block">
            <span className="text-zinc-700">Searches to check (one per line, up to 5)</span>
            <textarea value={phrases} onChange={(e) => setPhrases(e.target.value)} rows={5} maxLength={500} className={`${input} mt-1 font-mono`} />
          </label>
          {source && <p className="text-xs text-zinc-500">{source}</p>}
          <label className="block">
            <span className="text-zinc-700">Area (optional)</span>
            <input value={area} onChange={(e) => setArea(e.target.value)} maxLength={80} placeholder="e.g. Providence, Rhode Island" className={`${input} mt-1`} />
          </label>
          {areas === null ? (
            <button type="button" onClick={loadAreas} disabled={busy !== null} className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700 hover:underline disabled:opacity-50">
              {busy === "areas" && <Loader2 size={14} className="animate-spin" aria-hidden />}
              Use areas from my campaigns
            </button>
          ) : areas.length === 0 ? (
            <p className="text-xs text-zinc-500">{areasNote ?? "No areas found in the campaigns."}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(allAreas ? areas : areas.slice(0, 12)).map((a) => (
                <button
                  key={a.name}
                  type="button"
                  onClick={() => setArea(a.name)}
                  title={`${a.campaigns} ${a.campaigns === 1 ? "campaign" : "campaigns"}`}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${area === a.name ? "border-green-600 bg-green-50 text-green-800" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"}`}
                >
                  {a.name.replace(/,United States$/, "").replace(/,/g, ", ")}
                </button>
              ))}
              {areas.length > 12 && (
                <button type="button" onClick={() => setAllAreas((v) => !v)} className="px-1 text-xs font-medium text-green-700 hover:underline">
                  {allAreas ? "Show fewer" : `Show all ${areas.length}`}
                </button>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button type="button" className={primary} disabled={busy !== null || count === 0} onClick={find}>
              {busy === "find" ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Search size={14} aria-hidden />}
              {busy === "find" ? "Searching Google…" : "Find who advertises"}
            </button>
          </div>
        </>
      )}
      {error && <p className="text-rose-700">{error}</p>}
      {found && (
        found.length === 0 ? (
          <p className="text-zinc-500">No ads showed on those searches. Try broader searches or another area.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200 bg-white">
            {found.map((a) => (
              <li key={a.domain} className="flex items-center gap-3 px-3 py-2">
                <input
                  type="checkbox"
                  checked={ticked.includes(a.domain)}
                  onChange={() => toggle(a.domain)}
                  disabled={!ticked.includes(a.domain) && ticked.length >= 10}
                  aria-label={`Select ${a.name}`}
                  className="h-4 w-4 accent-green-600"
                />
                <div className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-zinc-900">{a.name}</span>
                  <span className="block truncate text-xs text-zinc-500" title={a.phrases.join(", ")}>
                    {a.domain} · ads on {a.count} of {searched} searches
                  </span>
                </div>
                <button
                  type="button"
                  className={used === a.domain ? `${btn} border-green-600 text-green-700` : btn}
                  onClick={() => {
                    setUsed(a.domain);
                    onPick(a);
                  }}
                >
                  {used === a.domain ? "Added below" : "Use"}
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {found && found.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primary} disabled={ticked.length === 0 || adding} onClick={() => addTicked(found)}>
            {adding ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Plus size={14} aria-hidden />}
            {adding ? "Adding…" : ticked.length ? `Add ${ticked.length} selected` : "Add selected"}
          </button>
          <button
            type="button"
            className="text-sm font-medium text-green-700 hover:underline"
            onClick={() => setTicked(ticked.length ? [] : found.slice(0, 10).map((a) => a.domain))}
          >
            {ticked.length ? "Clear" : "Select all"}
          </button>
          <span className="text-xs text-zinc-500">Added by website (Google ads); add a Facebook page with Use.</span>
        </div>
      )}
    </div>
  );
}

function AddCompetitor({
  configured,
  onClose,
  onAdd,
  onAddMany,
}: {
  configured: boolean;
  onClose: () => void;
  onAdd: (payload: Record<string, unknown>) => Promise<void>;
  onAddMany: (items: { name: string; googleDomain: string }[]) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [meta, setMeta] = useState<Found | null>(null);
  const [google, setGoogle] = useState<Found | null>(null);
  const [domain, setDomain] = useState("");
  const [flash, setFlash] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onAdd({
        name: name.trim() || meta?.name || google?.name || domain,
        metaPageId: meta?.id ?? null,
        metaPageName: meta?.name ?? null,
        googleAdvertiserId: google?.id ?? null,
        googleDomain: google ? null : domain.trim() || null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add it.");
      setSaving(false);
    }
  }

  return (
    <Card title="Add a competitor">
      <div className="space-y-4">
        <Suggest
          configured={configured}
          onAddMany={(list) => onAddMany(list.map((a) => ({ name: a.name, googleDomain: a.domain })))}
          onPick={(a) => {
            setName(a.name);
            setGoogle(null);
            setMeta(null);
            setDomain(a.domain);
            setFlash(true);
            // The form is below the list: bring it into view and point at it.
            requestAnimationFrame(() => {
              nameRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
              nameRef.current?.focus({ preventScroll: true });
            });
            window.setTimeout(() => setFlash(false), 2000);
          }}
        />
        <label className="block text-sm">
          <span className="font-medium text-zinc-700">Name</span>
          <input
            ref={nameRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder="e.g. Acme Outdoor"
            className={`${input} mt-1 transition-shadow ${flash ? "ring-2 ring-green-500" : ""}`}
          />
        </label>
        <Finder
          kind="meta"
          label="Facebook page (Meta Ad Library)"
          configured={configured}
          seed={name}
          picked={meta}
          onPick={setMeta}
        />
        <Finder
          kind="google"
          label="Google advertiser (Ads Transparency Center)"
          configured={configured}
          seed={name}
          picked={google}
          onPick={setGoogle}
          onDomain={(d) => {
            setGoogle(null);
            setDomain(d);
          }}
        />
        {!google && (
          <label className="block text-sm">
            <span className="font-medium text-zinc-700">Or their website, for Google</span>
            <input value={domain} onChange={(e) => setDomain(e.target.value)} maxLength={253} placeholder="example.com" className={`${input} mt-1`} />
          </label>
        )}
        {error && <p className="text-sm text-rose-700">{error}</p>}
        <div className="flex items-center gap-2">
          <button type="button" className={primary} disabled={saving || (!meta && !google && !domain.trim())} onClick={save}>
            {saving ? "Adding…" : "Add competitor"}
          </button>
          <button type="button" className={btn} onClick={onClose} disabled={saving}>Cancel</button>
        </div>
      </div>
    </Card>
  );
}

function Finder({
  kind,
  label,
  configured,
  seed,
  picked,
  onPick,
  onDomain,
}: {
  kind: "meta" | "google";
  label: string;
  configured: boolean;
  seed: string;
  picked: Found | null;
  onPick: (f: Found | null) => void;
  onDomain?: (d: string) => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Found[] | null>(null);
  const [domains, setDomains] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    const term = (q || seed).trim();
    if (term.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const d = await fetch(api(`/api/competitors/search?kind=${kind}&q=${encodeURIComponent(term)}`)).then(readJson);
      setResults(d.results ?? []);
      setDomains(d.domains ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-sm">
      <span className="font-medium text-zinc-700">{label}</span>
      {picked ? (
        <div className="mt-1 flex items-center gap-2 rounded-md border border-green-200 bg-green-50 px-3 py-2">
          <span className="flex-1 text-green-900">{picked.name}</span>
          <button type="button" aria-label="Clear" onClick={() => onPick(null)} className="text-green-800 hover:text-green-950">
            <X size={14} aria-hidden />
          </button>
        </div>
      ) : (
        <>
          <form
            className="mt-1 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} placeholder={seed || "Search by name"} className={input} disabled={!configured} />
            <button type="submit" className={btn} disabled={busy || !configured || (q || seed).trim().length < 2}>
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Search size={14} aria-hidden />} Search
            </button>
          </form>
          {error && <p className="mt-1 text-rose-700">{error}</p>}
          {results && (
            <ul className="mt-2 max-h-60 divide-y divide-zinc-100 overflow-y-auto rounded-md border border-zinc-200">
              {results.length === 0 && domains.length === 0 && <li className="px-3 py-2 text-zinc-500">Nothing found.</li>}
              {results.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => onPick(r)} className="block w-full px-3 py-2 text-left hover:bg-zinc-50">
                    <span className="block text-zinc-900">{r.name}</span>
                    {r.detail && <span className="block text-xs text-zinc-500">{r.detail}</span>}
                  </button>
                </li>
              ))}
              {onDomain &&
                domains.map((d) => (
                  <li key={d}>
                    <button type="button" onClick={() => onDomain(d)} className="block w-full px-3 py-2 text-left hover:bg-zinc-50">
                      <span className="block text-zinc-900">{d}</span>
                      <span className="block text-xs text-zinc-500">Website: every advertiser&apos;s ads for it</span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
