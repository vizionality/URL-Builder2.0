"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Star } from "lucide-react";
import { Card } from "@/components/Card";
import { api, useClientSlug } from "@/lib/client-scope";
import { formatWhen } from "@/lib/dates";
import { hasRole, useMe } from "@/lib/use-me";
import { useInBrowser } from "@/lib/use-in-browser";
import { useClientList } from "@/lib/use-client-list";
import type { LocalRanking, LocalSummary } from "@/lib/local-rankings";

type Data =
  | { state: "off" }
  | { state: "setup"; error: string }
  | { state: "ok"; configured: boolean; area: string | null; fetchedAt: string | null; error: string | null; rankings: LocalRanking[]; summary: LocalSummary };

const btn = "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const input = "w-full rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none sm:w-72";
export const areaLabel = (a: string) => a.replace(/,United States$/, "").replace(/,/g, ", ");

export function Stars({ rating, reviews }: { rating: number | null; reviews: number | null }) {
  if (rating == null) return <span className="text-zinc-400">No rating</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <Star size={12} aria-hidden className="fill-amber-400 text-amber-400" />
      {rating.toFixed(1)}
      {reviews != null && <span className="text-zinc-500">({reviews.toLocaleString("en-US")})</span>}
    </span>
  );
}

// SEO tab, Home services clients: the client's place on Google Maps for its
// top searches in an area, against the businesses around it (SearchApi, read
// on Refresh and kept until the next; the latest also shows in Reports).
export function LocalRankings() {
  const slug = useClientSlug();
  const list = useClientList();
  const me = useMe();
  const inBrowser = useInBrowser();
  const client = list && "clients" in list ? list.clients.find((c) => c.slug === slug) : undefined;
  const on = client?.homeServices === true;
  const [data, setData] = useState<Data | null>(null);
  const [area, setArea] = useState("");
  const [areas, setAreas] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<"refresh" | "areas" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch(api("/api/seo/local"))
      .then((r) => r.json())
      .then((d: Data) => {
        setData(d);
        if (d.state === "ok" && d.area) setArea((cur) => cur || d.area || "");
      })
      .catch(() => setError("Couldn't load Maps rankings."));
  }, []);
  useEffect(() => {
    if (on) load();
  }, [on, load]);

  if (!on || !data || data.state === "off") return null;

  async function refresh() {
    setBusy("refresh");
    setError(null);
    try {
      const r = await fetch(api("/api/seo/local"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ area }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setError(d.error ?? "Refresh failed.");
      load();
    } catch {
      setError("Refresh failed.");
    } finally {
      setBusy(null);
    }
  }

  async function campaignAreas() {
    setBusy("areas");
    try {
      const d = await fetch(api("/api/competitors/areas")).then((r) => r.json());
      const names: string[] = (d.areas ?? []).map((a: { name: string }) => a.name).slice(0, 8);
      setAreas(names);
      if (names[0] && !area.trim()) setArea(names[0]);
    } catch {
      setAreas([]);
    } finally {
      setBusy(null);
    }
  }

  const canEdit = hasRole(me, "analyst");
  const s = data.state === "ok" ? data.summary : null;
  return (
    <div className="px-4 pb-6 sm:px-6">
      <Card title="Your place on Google Maps" description="Where this client shows on Google Maps for its top 5 searches in an area, next to the businesses around it.">
        {data.state === "setup" ? (
          <p className="text-sm text-zinc-600">{data.error}</p>
        ) : (
          <div className="space-y-4">
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <input value={area} onChange={(e) => setArea(e.target.value)} maxLength={80} placeholder="Area, e.g. Worcester, Massachusetts" className={input} />
                <button type="button" className={btn} disabled={busy !== null || !data.configured || !area.trim()} onClick={refresh}>
                  <RefreshCw size={14} aria-hidden className={busy === "refresh" ? "animate-spin" : ""} />
                  {busy === "refresh" ? "Searching Maps…" : "Refresh"}
                </button>
                {areas === null && (
                  <button type="button" onClick={campaignAreas} disabled={busy !== null} className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline">
                    {busy === "areas" && <Loader2 size={14} className="animate-spin" aria-hidden />} Use areas from my campaigns
                  </button>
                )}
                <span className="text-xs text-zinc-400">{data.fetchedAt ? `Read ${inBrowser ? formatWhen(data.fetchedAt) : ""}${data.area ? ` for ${areaLabel(data.area)}` : ""}` : "Not read yet"}</span>
              </div>
            )}
            {areas && areas.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {areas.map((a) => (
                  <button key={a} type="button" onClick={() => setArea(a)} className={`rounded-full border px-2.5 py-0.5 text-xs ${area === a ? "border-green-600 bg-green-50 text-green-800" : "border-zinc-200 bg-white text-zinc-700"}`}>
                    {areaLabel(a)}
                  </button>
                ))}
              </div>
            )}
            {!data.configured && <p className="text-sm text-amber-800">This needs SEARCHAPI_API_KEY in Vercel.</p>}
            {(error || data.error) && <p className="text-sm text-rose-700">{error || data.error}</p>}
            {s && s.searches > 0 && (
              <p className="text-sm text-zinc-700">
                Found on {s.found} of {s.searches} searches
                {s.bestPosition ? `, best spot ${s.bestPosition}` : ""}
                {s.rating != null && (
                  <>
                    {" · "}
                    <Stars rating={s.rating} reviews={s.reviews} />
                  </>
                )}
              </p>
            )}
            {data.rankings.length > 0 && (
              <div className="grid gap-3 lg:grid-cols-2">
                {data.rankings.map((q) => (
                  <div key={q.query} className="rounded-lg border border-zinc-200 p-3">
                    <p className="font-medium text-zinc-900">{q.query}</p>
                    <p className="mb-2 text-xs text-zinc-500">{q.yourPosition ? `You: spot ${q.yourPosition}` : "You: not in the first 20"}</p>
                    <ol className="space-y-1 text-sm">
                      {q.top.map((p) => (
                        <li key={`${p.position}-${p.title}`} className={`flex flex-wrap items-center justify-between gap-2 ${p.mine ? "font-medium text-green-700" : "text-zinc-700"}`}>
                          <span className="min-w-0 truncate">{p.position}. {p.title}</span>
                          <Stars rating={p.rating} reviews={p.reviews} />
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
