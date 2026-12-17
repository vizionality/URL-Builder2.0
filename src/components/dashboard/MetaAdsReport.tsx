"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Clock, Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { DashboardTabs } from "@/components/dashboard/DashboardTabs";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { Notice } from "@/components/dashboard/GoogleAdsReport";
import { MetaIcon } from "@/components/integrations/IntegrationIcons";
import { AskButton, MetaAskAi, type MetaAsk } from "@/components/dashboard/MetaAskAi";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { currencyGroups } from "@/lib/google-ads-report";
import {
  META_METRICS,
  deriveMeta,
  formatMeta,
  metaCsvRows,
  metaDeltaTone,
  metaDeltas,
  metaMetricInfo,
  metaScorecards,
  metaTrend,
  objectiveLabel,
  sortMetaCampaigns,
  type MetaCampaign,
  type MetaDay,
  type MetaMetricId,
  type MetaReport,
  type MetaSortKey,
} from "@/lib/meta-report";
import { bucketLabel, presetRange, TIME_GRAINS, type TimeGrain } from "@/lib/report";
import { getCached, setCached } from "@/lib/response-cache";
import { formatWhen, localToday } from "@/lib/dates";

export type MetaAccount = { id: string; name: string | null; currency: string | null; timeZone: string | null; status: string; syncedAt: string | null };
type Account = MetaAccount;
export type MetaScope = { account: string | null; currency: string; ids: string[] };
type Scope = MetaScope;

type Data =
  | { state: "setup"; accounts: Account[] }
  | { state: "no_accounts"; accounts: Account[] }
  | { state: "waiting"; accounts: Account[]; scope: Scope }
  | ({
      state: "ok";
      accounts: Account[];
      scope: Scope;
      startDate: string;
      endDate: string;
      dataStart: string | null;
      updatedAt: string | null;
    } & MetaReport);

const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const linkButton = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700";

export const metaAccountName = (a: Pick<Account, "id" | "name">) => a.name || `Ad account ${a.id}`;
const accountName = metaAccountName;
const names = (list: Account[]) => list.map(accountName).join(", ");

// Meta Ads tab: spend, link clicks, leads, purchases and ROAS from the campaign
// results the nightly sync stores (read from the database, never live from Meta).
export function MetaAdsReport() {
  const to = useClientPath();
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: false, custom: presetRange("last28", today)! }));
  // "" (the currency most accounts use), "cur:<code>" or one ad account ID.
  const [filter, setFilter] = useState("");
  const [metric, setMetric] = useState<MetaMetricId>("spend");
  const [grain, setGrain] = useState<TimeGrain>("day");
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  const scopeParam = filter.startsWith("cur:")
    ? `&currency=${encodeURIComponent(filter.slice(4))}`
    : filter
      ? `&account=${encodeURIComponent(filter)}`
      : "";
  const url = api(`/api/meta/report?startDate=${range.startDate}&endDate=${endDate}${scopeParam}`);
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

  function exportCsv() {
    if (!ok) return;
    const byId = new Map(ok.accounts.map((a) => [a.id, accountName(a)]));
    downloadCsv(`meta-ads-campaigns_${ok.startDate}_${ok.endDate}.csv`, metaCsvRows(ok.campaigns, (id) => byId.get(id) ?? id, currency));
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
      <Card title="Meta Ads isn't set up yet" description="The Meta tables are missing in the database.">
        <p className="text-sm text-zinc-600">
          An admin needs to run supabase/migrations/20261227_meta_ads.sql and 20261228_meta_ads_sync.sql in Supabase.
        </p>
      </Card>
    );
  } else if (d.state === "no_accounts") {
    body = (
      <Card>
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <MetaIcon className="h-10 w-10 shrink-0" />
          <div className="flex-1">
            <h2 className="text-base font-semibold text-zinc-900">Connect Meta Ads</h2>
            <p className="mt-1 text-sm text-zinc-500">
              Link this client&apos;s Meta ad accounts to see Facebook and Instagram spend, clicks, leads and purchases here. The app
              only reads results and never changes anything in Meta.
            </p>
          </div>
          <Link href={to("/integrations/meta-ads")} className={linkButton}>
            Set up Meta Ads
          </Link>
        </div>
      </Card>
    );
  } else {
    const inView = d.accounts.filter((a) => d.scope.ids.includes(a.id));
    const problems = inView.filter((a) => a.status !== "ok" && a.status !== "pending");
    const waitingFor = inView.filter((a) => !a.syncedAt);
    body = (
      <>
        {problems.length > 0 && (
          <Notice>
            {problems.length === 1 ? `${accountName(problems[0])} couldn't update` : `${problems.length} ad accounts couldn't update`} at the
            last sync, so recent days may be missing.{" "}
            <Link href={to("/integrations/meta-ads")} className="font-medium underline">
              See why
            </Link>
          </Notice>
        )}
        {d.state === "waiting" ? (
          <Card title="Waiting for the first sync">
            <p className="mb-3 text-sm text-zinc-600">
              Results for {names(inView)} show here after the first sync, which runs overnight (or right after an admin links an
              account).
            </p>
            <Link href={to("/integrations/meta-ads")} className={linkButton}>
              Open Meta Ads setup
            </Link>
          </Card>
        ) : (
          <Report data={d} currency={currency} waitingFor={waitingFor} metric={metric} grain={grain} onMetric={setMetric} onGrain={setGrain} loading={loading} />
        )}
      </>
    );
  }

  return (
    <>
      <Header title="Dashboard" subtitle="Meta (Facebook and Instagram) ad spend and results" onExport={ok && ok.campaigns.length ? exportCsv : undefined} />
      <DashboardTabs />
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
        {body}
      </main>
    </>
  );
}

export function MetaAccountSelect({ accounts, scope, value, onChange }: { accounts: MetaAccount[]; scope: MetaScope; value: string; onChange: (v: string) => void }) {
  const groups = currencyGroups(accounts.map((a) => ({ customerId: a.id, currencyCode: a.currency })));
  const multi = groups.length > 1;
  const valid = value.startsWith("cur:") ? groups.some((g) => `cur:${g.currency}` === value) : accounts.some((a) => a.id === value);
  const shown = valid ? value : (scope.account ?? (multi ? `cur:${scope.currency}` : ""));
  const options = (list: Account[]) =>
    list.map((a) => (
      <option key={a.id} value={a.id}>
        {accountName(a)}
      </option>
    ));
  return (
    <select value={shown} onChange={(e) => onChange(e.target.value)} className={selectClass} aria-label="Meta ad account">
      {multi ? (
        groups.map((g) => (
          <optgroup key={g.currency} label={g.currency || "No currency"}>
            <option value={`cur:${g.currency}`}>All {g.currency} ad accounts</option>
            {options(accounts.filter((a) => (a.currency ?? "") === g.currency))}
          </optgroup>
        ))
      ) : (
        <>
          <option value="">All ad accounts</option>
          {options(accounts)}
        </>
      )}
    </select>
  );
}

function Report({
  data,
  currency,
  waitingFor,
  metric,
  grain,
  onMetric,
  onGrain,
  loading,
}: {
  data: Extract<Data, { state: "ok" }>;
  currency: string | null;
  waitingFor: Account[];
  metric: MetaMetricId;
  grain: TimeGrain;
  onMetric: (m: MetaMetricId) => void;
  onGrain: (g: TimeGrain) => void;
  loading: boolean;
}) {
  const cur = deriveMeta(data.totals);
  const deltas = metaDeltas(data.totals, data.previous);
  const me = useMe();
  const [asking, setAsking] = useState<MetaAsk | null>(null);
  const askAbout = (m: MetaMetricId) => setAsking({ metric: m, start: data.startDate, end: data.endDate, account: data.scope.account, currency: data.scope.currency });
  const accountNames = data.scope.ids.length > 1 ? new Map(data.accounts.map((a) => [a.id, accountName(a)])) : null;
  const partial = data.dataStart !== null && data.dataStart > data.startDate;
  return (
    <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      {waitingFor.length > 0 && (
        <Notice>
          {names(waitingFor)} {waitingFor.length === 1 ? "is" : "are"} waiting for the first sync and not included yet.
        </Notice>
      )}
      {data.dataStart && (partial || !data.previous) && (
        <p className="text-sm text-zinc-500">
          Synced results start {formatDay(data.dataStart)} (the first sync goes back 90 days), so{" "}
          {partial ? "earlier days in this range are empty and there's no comparison." : "the previous period can't be compared."}
        </p>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {metaScorecards(data.totals, data.previous).map((id) => (
          <Score
            key={id}
            label={metaMetricInfo(id).label}
            value={formatMeta(id, cur[id], currency, "card")}
            delta={deltas[id]}
            tone={metaDeltaTone(id, deltas[id])}
            compared={data.previous !== null}
            onAsk={() => askAbout(id)}
          />
        ))}
      </div>
      {asking && <MetaAskAi ask={asking} isAdmin={me ? atLeast(me.role, "admin") : false} onClose={() => setAsking(null)} />}
      <Card
        title="Performance over time"
        description="Days follow each ad account's time zone. Recent days can still gain leads and purchases as Meta credits them to the day of the ad."
      >
        <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
          <AskButton label={metaMetricInfo(metric).label} onClick={() => askAbout(metric)} />
          <select
            value={metric}
            onChange={(e) => onMetric(META_METRICS.some((m) => m.id === e.target.value) ? (e.target.value as MetaMetricId) : metric)}
            className={selectClass}
            aria-label="Metric"
          >
            {META_METRICS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <select value={grain} onChange={(e) => onGrain(e.target.value as TimeGrain)} className={selectClass} aria-label="Group by">
            {TIME_GRAINS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </div>
        <Trend days={data.daily} grain={grain} metric={metric} currency={currency} />
      </Card>
      <Card
        title="Campaigns"
        description={data.campaigns.length ? `${data.campaigns.length} campaign${data.campaigns.length === 1 ? "" : "s"} with activity in this range.` : undefined}
      >
        <CampaignTable rows={data.campaigns} currency={currency} accountNames={accountNames} />
      </Card>
    </div>
  );
}

function Score({
  label,
  value,
  delta,
  tone,
  compared,
  onAsk,
}: {
  label: string;
  value: string;
  delta: number | null;
  tone: "good" | "bad" | "neutral";
  compared: boolean;
  onAsk: () => void;
}) {
  const color = !compared || delta === null || delta === 0 ? "text-zinc-400" : tone === "good" ? "text-green-600" : tone === "bad" ? "text-red-600" : "text-zinc-500";
  const arrow = delta === null || delta === 0 ? "" : delta > 0 ? "▲ " : "▼ ";
  return (
    <div className="relative rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="absolute bottom-2 right-2">
        <AskButton label={label} onClick={onAsk} />
      </div>
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900" title={value}>
        {value}
      </p>
      <p className={`mt-1 pr-6 text-xs ${color}`}>
        {!compared ? "No comparison" : delta === null ? "No prior data" : `${arrow}${Math.abs(delta).toFixed(1)}% vs previous period`}
      </p>
    </div>
  );
}

function Trend({ days, grain, metric, currency }: { days: MetaDay[]; grain: TimeGrain; metric: MetaMetricId; currency: string | null }) {
  const points = useMemo(() => metaTrend(days, grain, metric), [days, grain, metric]);
  const label = metaMetricInfo(metric).label;
  if (!points.length) return <p className="py-16 text-center text-sm text-zinc-400">No synced days in this range yet.</p>;
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
          <CartesianGrid stroke="#f1f5f4" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(v: string) => bucketLabel(v, grain)} minTickGap={24} />
          <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v) => formatMeta(metric, Number(v), currency, "axis")} />
          <Tooltip
            labelFormatter={(l) => bucketLabel(String(l), grain)}
            formatter={(v) => [formatMeta(metric, v == null ? null : Number(v), currency), label]}
          />
          <Line type="monotone" dataKey="value" name={label} stroke="#12b795" strokeWidth={2} dot={points.length <= 31 ? { r: 2 } : false} connectNulls={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const PER_PAGE = 10;
const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";

const COLUMNS: { key: MetaMetricId; label: string }[] = [
  { key: "spend", label: "Spend" },
  { key: "impressions", label: "Impr." },
  { key: "linkClicks", label: "Link clicks" },
  { key: "ctr", label: "Link CTR" },
  { key: "cpc", label: "CPC" },
  { key: "leads", label: "Leads" },
  { key: "costPerLead", label: "Cost / lead" },
  { key: "purchases", label: "Purch." },
  { key: "purchaseValue", label: "Purch. value" },
  { key: "roas", label: "ROAS" },
];

type Sort = { key: MetaSortKey; dir: "asc" | "desc" };

function SortHeader({ col, label, sort, onSort, right }: { col: MetaSortKey; label: string; sort: Sort; onSort: (k: MetaSortKey) => void; right?: boolean }) {
  const active = sort.key === col;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`${th} ${right ? "text-right" : "text-left"}`}>
      <button type="button" onClick={() => onSort(col)} className={`inline-flex items-center gap-0.5 hover:text-zinc-800 ${active ? "text-zinc-800" : ""}`}>
        {label}
        {active && (sort.dir === "asc" ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
      </button>
    </th>
  );
}

function CampaignTable({ rows, currency, accountNames }: { rows: MetaCampaign[]; currency: string | null; accountNames: Map<string, string> | null }) {
  const [sort, setSort] = useState<Sort>({ key: "spend", dir: "desc" });
  const sorted = useMemo(() => sortMetaCampaigns(rows, sort.key, sort.dir), [rows, sort]);
  const [pageFor, setPageFor] = useState<{ rows: MetaCampaign[] | null; page: number }>({ rows: null, page: 0 });
  if (!rows.length) return <p className="py-10 text-center text-sm text-zinc-400">No campaign activity in this range.</p>;
  const count = Math.ceil(sorted.length / PER_PAGE);
  const page = pageFor.rows === sorted ? Math.min(pageFor.page, count - 1) : 0;
  const start = page * PER_PAGE;
  const shown = sorted.slice(start, start + PER_PAGE);
  const onSort = (key: MetaSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" || key === "objective" ? "asc" : "desc" }));
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <SortHeader col="name" label="Campaign" sort={sort} onSort={onSort} />
            <SortHeader col="objective" label="Objective" sort={sort} onSort={onSort} />
            {COLUMNS.map((c) => (
              <SortHeader key={c.key} col={c.key} label={c.label} sort={sort} onSort={onSort} right />
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((c, i) => {
            const m = deriveMeta(c);
            return (
              <tr key={`${c.adAccountId}:${c.campaignId}`} className="border-b border-zinc-100 align-top">
                <td className="max-w-[300px] py-2 pr-3 text-sm text-zinc-700">
                  <div className="flex items-center gap-1.5">
                    <span className="text-zinc-400">{start + i + 1}.</span>
                    <span className="truncate" title={c.name}>
                      {c.name}
                    </span>
                  </div>
                  {accountNames && <p className="truncate text-xs text-zinc-400">{accountNames.get(c.adAccountId) ?? c.adAccountId}</p>}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-sm text-zinc-500">{objectiveLabel(c.objective)}</td>
                {COLUMNS.map((col) => (
                  <td key={col.key} className={td}>
                    {formatMeta(col.key, m[col.key], currency)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mt-2 flex items-center justify-between text-xs text-zinc-500">
        <span>
          {start + 1}-{start + shown.length} of {sorted.length}
        </span>
        {count > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous page"
              disabled={page === 0}
              onClick={() => setPageFor({ rows: sorted, page: page - 1 })}
              className="rounded p-1 hover:bg-zinc-100 disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="tabular-nums">
              Page {page + 1} of {count}
            </span>
            <button
              type="button"
              aria-label="Next page"
              disabled={page >= count - 1}
              onClick={() => setPageFor({ rows: sorted, page: page + 1 })}
              className="rounded p-1 hover:bg-zinc-100 disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
