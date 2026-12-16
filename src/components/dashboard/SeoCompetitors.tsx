"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Card } from "@/components/Card";
import { api, useClientSlug } from "@/lib/client-scope";
import { formatWhen } from "@/lib/dates";
import { hasRole, useMe } from "@/lib/use-me";
import { useInBrowser } from "@/lib/use-in-browser";
import { useClientList } from "@/lib/use-client-list";
import type { QueryRanking, Rival } from "@/lib/seo-competitors";

type Data =
  | { state: "off" }
  | { state: "setup"; error: string }
  | {
      state: "ok";
      configured: boolean;
      hasSite: boolean;
      area: string | null;
      fetchedAt: string | null;
      error: string | null;
      rankings: QueryRanking[];
      rivals: Rival[];
    };

const btn = "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const input = "w-full rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none sm:w-72";
const th = "py-2 pr-3 text-left text-xs font-semibold text-zinc-500";
const td = "py-2 pr-3 text-sm text-zinc-700";

// SEO tab, Home services clients: who ranks on Google for the client's top
// Search Console queries (SearchApi, read on Refresh and kept until the next).
export function SeoCompetitors() {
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
    fetch(api("/api/seo/competitors"))
      .then((r) => r.json())
      .then((d: Data) => {
        setData(d);
        if (d.state === "ok" && d.area) setArea((cur) => cur || d.area || "");
      })
      .catch(() => setError("Couldn't load competitors."));
  }, []);
  useEffect(() => {
    if (on) load();
  }, [on, load]);

  if (!on || !data || data.state === "off") return null;

  async function refresh() {
    setBusy("refresh");
    setError(null);
    try {
      const r = await fetch(api("/api/seo/competitors"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area }),
      });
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
  return (
    <div className="px-4 pb-6 sm:px-6">
      <Card title="Who ranks for your searches" description="Google's first page for this client's top 5 Search Console searches (last 28 days, not its own name).">
        {data.state === "setup" ? (
          <p className="text-sm text-zinc-600">{data.error}</p>
        ) : (
          <div className="space-y-4">
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <input value={area} onChange={(e) => setArea(e.target.value)} maxLength={80} placeholder="Area (optional), e.g. Worcester, Massachusetts" className={input} />
                <button type="button" className={btn} disabled={busy !== null || !data.configured || !data.hasSite} onClick={refresh}>
                  <RefreshCw size={14} aria-hidden className={busy === "refresh" ? "animate-spin" : ""} />
                  {busy === "refresh" ? "Searching Google…" : "Refresh"}
                </button>
                {areas === null && (
                  <button type="button" onClick={campaignAreas} disabled={busy !== null} className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline">
                    {busy === "areas" && <Loader2 size={14} className="animate-spin" aria-hidden />} Use areas from my campaigns
                  </button>
                )}
                <span className="text-xs text-zinc-400">{data.fetchedAt ? `Read ${inBrowser ? formatWhen(data.fetchedAt) : ""}${data.area ? ` for ${data.area.replace(/,United States$/, "").replace(/,/g, ", ")}` : ""}` : "Not read yet"}</span>
              </div>
            )}
            {areas && areas.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {areas.map((a) => (
                  <button key={a} type="button" onClick={() => setArea(a)} className={`rounded-full border px-2.5 py-0.5 text-xs ${area === a ? "border-green-600 bg-green-50 text-green-800" : "border-zinc-200 bg-white text-zinc-700"}`}>
                    {a.replace(/,United States$/, "").replace(/,/g, ", ")}
                  </button>
                ))}
              </div>
            )}
            {!data.hasSite && <p className="text-sm text-amber-800">Pick this client&apos;s Search Console site on Integrations first.</p>}
            {!data.configured && <p className="text-sm text-amber-800">This needs SEARCHAPI_API_KEY in Vercel.</p>}
            {(error || data.error) && <p className="text-sm text-rose-700">{error || data.error}</p>}

            {data.rivals.length > 0 && (
              <div>
                <p className="mb-1 text-sm font-medium text-zinc-800">Sites that show most</p>
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-zinc-200">
                      <th className={th}>Site</th>
                      <th className={`${th} text-right`}>Searches</th>
                      <th className={`${th} text-right`}>Best spot</th>
                      <th className={`${th} text-right`}>Average spot</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rivals.map((r) => (
                      <tr key={r.domain} className="border-b border-zinc-100">
                        <td className={td}>{r.domain}</td>
                        <td className={`${td} text-right tabular-nums`}>{r.queries} of {data.rankings.length}</td>
                        <td className={`${td} text-right tabular-nums`}>{r.bestPosition}</td>
                        <td className={`${td} text-right tabular-nums`}>{r.averagePosition}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {data.rankings.length > 0 && (
              <div className="grid gap-3 lg:grid-cols-2">
                {data.rankings.map((q) => (
                  <div key={q.query} className="rounded-lg border border-zinc-200 p-3">
                    <p className="font-medium text-zinc-900">{q.query}</p>
                    <p className="mb-2 text-xs text-zinc-500">
                      {q.yourPosition ? `You: spot ${q.yourPosition} here` : "You: not on the first page here"}
                      {q.gscPosition ? ` · Search Console average ${q.gscPosition.toFixed(1)}` : ""}
                    </p>
                    <ol className="space-y-0.5 text-sm">
                      {q.results.slice(0, 5).map((r) => (
                        <li key={`${r.position}-${r.domain}`} className={q.yourPosition === r.position ? "font-medium text-green-700" : "text-zinc-700"}>
                          {r.position}. {r.link ? <a href={r.link} target="_blank" rel="noopener noreferrer" className="hover:underline">{r.domain}</a> : r.domain}
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            )}
            {data.fetchedAt && data.rankings.length === 0 && <p className="text-sm text-zinc-500">No results saved yet.</p>}
          </div>
        )}
      </Card>
    </div>
  );
}
