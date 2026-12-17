"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDown, ArrowUp, Clock, Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { PlatformTabs, SEARCH_TERMS_TABS } from "@/components/PlatformTabs";
import { DateRangePicker, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { MetaAccountSelect, metaAccountName, type MetaAccount, type MetaScope } from "@/components/dashboard/MetaAdsReport";
import { Notice } from "@/components/dashboard/GoogleAdsReport";
import { MetaIcon } from "@/components/integrations/IntegrationIcons";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatMoney } from "@/lib/google-ads-report";
import { KIND_TITLES, sortSegments, whereWhoCsv, type Segment, type SegmentSortKey, type WhereWho, type WhereWhoKind } from "@/lib/meta-where-who";
import { presetRange } from "@/lib/report";
import { getCached, setCached } from "@/lib/response-cache";
import { formatWhen, localToday } from "@/lib/dates";

type Data =
  | { state: "setup"; accounts: MetaAccount[] }
  | { state: "no_accounts"; accounts: MetaAccount[] }
  | { state: "waiting"; accounts: MetaAccount[]; scope: MetaScope }
  | ({ state: "ok"; accounts: MetaAccount[]; scope: MetaScope; startDate: string; endDate: string; updatedAt: string | null } & WhereWho);

const linkButton = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700";

const KIND_HINTS: Record<WhereWhoKind, string> = {
  placement: "Where the ads showed: Facebook, Instagram, Messenger and Audience Network, and where on each.",
  age_gender: "Who saw them, by age and gender.",
  region: "Where the people who saw them were, by state or region.",
};

// The Search Terms page's Meta tab. Meta has no search terms, so it shows where
// the ads ran and who they reached, and the segments spending without results.
// Read-only: nothing here changes anything in Meta.
export function MetaWhereWho() {
  const to = useClientPath();
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: false, custom: presetRange("last28", today)! }));
  const [filter, setFilter] = useState("");
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  const scopeParam = filter.startsWith("cur:") ? `&currency=${encodeURIComponent(filter.slice(4))}` : filter ? `&account=${encodeURIComponent(filter)}` : "";
  const url = api(`/api/meta/where-who?startDate=${range.startDate}&endDate=${endDate}${scopeParam}`);
  const [state, setState] = useState<{ url: string; data: Data | null; error: string | null } | null>(null);

  useEffect(() => {
    const cached = getCached<Data>(url);
    if (cached) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- serve a cached report synchronously
      setState({ url, data: cached, error: null });
      return;
    }
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) {
          setState({ url, data: null, error: d.error ?? "Couldn't load Meta data." });
          return;
        }
        setCached(url, d);
        setState({ url, data: d, error: null });
      })
      .catch((e) => {
        if (!ac.signal.aborted) setState({ url, data: null, error: e instanceof Error && e.message ? e.message : "Couldn't load." });
      });
    return () => ac.abort();
  }, [url]);

  const loading = !state || state.url !== url;
  const d = state?.data ?? null;
  const ok = d?.state === "ok" ? d : null;
  const currency = ok?.scope.currency || null;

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
      <Card title="Not set up yet" description="The Meta tables are missing in the database.">
        <p className="text-sm text-zinc-600">An admin needs to run the Meta migrations in Supabase, up to 20261229_meta_ads_breakdowns.sql.</p>
      </Card>
    );
  } else if (d.state === "no_accounts") {
    body = (
      <Card>
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <MetaIcon className="h-10 w-10 shrink-0" />
          <div className="flex-1">
            <h2 className="text-base font-semibold text-zinc-900">Connect Meta Ads</h2>
            <p className="mt-1 text-sm text-zinc-500">Link this client&apos;s Meta ad accounts to see where their ads ran and who they reached.</p>
          </div>
          <Link href={to("/integrations/meta-ads")} className={linkButton}>
            Set up Meta Ads
          </Link>
        </div>
      </Card>
    );
  } else if (d.state === "waiting") {
    body = (
      <Card title="Waiting for the first sync">
        <p className="text-sm text-zinc-600">
          Results for {d.accounts.filter((a) => d.scope.ids.includes(a.id)).map(metaAccountName).join(", ")} show here after the first sync,
          which runs overnight.
        </p>
      </Card>
    );
  } else {
    const flagged = (["placement", "age_gender", "region"] as WhereWhoKind[]).flatMap((k) => d.segments[k].filter((s) => s.flag));
    const resultWord = d.result === "purchases" ? "purchase" : "lead";
    const money = (v: number | null) => (v === null ? "n/a" : formatMoney(v, currency, "text"));
    body = (
      <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
        {d.segments.placement.length === 0 && d.segments.age_gender.length === 0 && d.segments.region.length === 0 ? (
          <Card>
            <p className="py-6 text-center text-sm text-zinc-500">
              No results in this range yet. Placements, ages and regions are read at each nightly sync, so they show after the next one.
            </p>
          </Card>
        ) : (
          <>
            <Card>
              <p className="text-sm text-zinc-700">
                {money(d.totals.spend)} spent for {d.totals.results.toLocaleString("en-US", { maximumFractionDigits: 1 })} {resultWord}
                {d.totals.results === 1 ? "" : "s"}
                {d.totals.costPerResult !== null ? `, ${money(d.totals.costPerResult)} per ${resultWord} on average` : ""}.{" "}
                {d.totals.costPerResult === null
                  ? `With no ${resultWord}s in this range, nothing is flagged.`
                  : flagged.length
                    ? `${flagged.length} segment${flagged.length === 1 ? "" : "s"} spent at least that much without a ${resultWord}, or at twice the usual cost.`
                    : "No segment stands out as spending without results."}
              </p>
              {flagged.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm">
                  {flagged.slice(0, 8).map((s) => (
                    <li key={`${s.kind}:${s.key}`} className="flex items-start gap-2 text-amber-800">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
                      <span>
                        <strong>{s.label}</strong> ({KIND_TITLES[s.kind].toLowerCase()}): {money(s.spend)}
                        {s.flag === "no_results" ? ` and no ${resultWord}s` : ` at ${money(s.costPerResult)} per ${resultWord}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-zinc-500">
                To act on one, change the ad set&apos;s placements or audience in Meta Ads Manager. This page only reads results.
              </p>
            </Card>
            {(["placement", "age_gender", "region"] as WhereWhoKind[]).map((k) => (
              <Card key={k} title={KIND_TITLES[k]} description={KIND_HINTS[k]}>
                <SegmentTable rows={d.segments[k]} currency={currency} resultWord={resultWord} />
              </Card>
            ))}
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <Header
        title="Search Terms"
        subtitle="Where Meta ads ran and who they reached, and what's spending without results"
        onExport={ok ? () => downloadCsv(`meta-where-who_${ok.startDate}_${ok.endDate}.csv`, whereWhoCsv(ok, currency)) : undefined}
      />
      <PlatformTabs tabs={SEARCH_TERMS_TABS} />
      <main className="flex-1 px-4 py-6 sm:px-6">
        {d?.state !== "setup" && d?.state !== "no_accounts" && (
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {d && d.accounts.length > 1 && <MetaAccountSelect accounts={d.accounts} scope={d.scope} value={filter} onChange={setFilter} />}
            {ok?.updatedAt && (
              <span className="inline-flex items-center gap-1 text-xs text-zinc-500" title="Meta results are synced every night.">
                <Clock size={12} aria-hidden /> Updated {formatWhen(ok.updatedAt)}
              </span>
            )}
            <div className="ml-auto flex items-center gap-2">
              {loading && d && <Loader2 size={16} className="animate-spin text-zinc-400" />}
              <DateRangePicker value={dates} today={today} onChange={setDates} />
            </div>
          </div>
        )}
        {d?.state === "ok" && d.accounts.some((a) => d.scope.ids.includes(a.id) && !a.syncedAt) && (
          <Notice>Some ad accounts are waiting for their first sync and aren&apos;t included yet.</Notice>
        )}
        {body}
      </main>
    </>
  );
}

const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";
const PER_KIND = 15;

function SegmentTable({ rows, currency, resultWord }: { rows: Segment[]; currency: string | null; resultWord: string }) {
  const [sort, setSort] = useState<{ key: SegmentSortKey; dir: "asc" | "desc" }>({ key: "spend", dir: "desc" });
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => sortSegments(rows, sort.key, sort.dir), [rows, sort]);
  if (!rows.length) return <p className="py-6 text-center text-sm text-zinc-400">No results in this range.</p>;
  const shown = all ? sorted : sorted.slice(0, PER_KIND);
  const onSort = (key: SegmentSortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "label" ? "asc" : "desc" }));
  const cols: { key: SegmentSortKey; label: string; right?: boolean }[] = [
    { key: "label", label: "Segment" },
    { key: "spend", label: "Spend", right: true },
    { key: "share", label: "Share", right: true },
    { key: "linkClicks", label: "Link clicks", right: true },
    { key: "results", label: `${resultWord.charAt(0).toUpperCase()}${resultWord.slice(1)}s`, right: true },
    { key: "costPerResult", label: `Cost / ${resultWord}`, right: true },
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            {cols.map((c) => {
              const active = sort.key === c.key;
              return (
                <th key={c.key} scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`${th} ${c.right ? "text-right" : "text-left"}`}>
                  <button type="button" onClick={() => onSort(c.key)} className={`inline-flex items-center gap-0.5 hover:text-zinc-800 ${active ? "text-zinc-800" : ""}`}>
                    {c.label}
                    {active && (sort.dir === "asc" ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((s) => (
            <tr key={s.key} className="border-b border-zinc-100">
              <td className="min-w-[160px] py-2 pr-3 text-sm text-zinc-700">
                {s.label}
                {s.flag && (
                  <span className="ml-2 inline-block whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                    {s.flag === "no_results" ? `No ${resultWord}s` : "2x the usual cost"}
                  </span>
                )}
              </td>
              <td className={td}>{formatMoney(s.spend, currency)}</td>
              <td className={td}>{(s.share * 100).toFixed(1)}%</td>
              <td className={td}>{Math.round(s.linkClicks).toLocaleString("en-US")}</td>
              <td className={td}>{s.results.toLocaleString("en-US", { maximumFractionDigits: 1 })}</td>
              <td className={td}>{s.costPerResult === null ? "n/a" : formatMoney(s.costPerResult, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > PER_KIND && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-sm font-medium text-green-700 hover:underline">
          {all ? "Show fewer" : `Show all ${sorted.length}`}
        </button>
      )}
    </div>
  );
}
