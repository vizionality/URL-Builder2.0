"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Clock, Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { DashboardTabs } from "@/components/dashboard/DashboardTabs";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { GoogleAdsIcon } from "@/components/integrations/IntegrationIcons";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatCustomerId } from "@/lib/google-ads-core";
import {
  ADS_METRICS,
  ADS_SCORECARDS,
  campaignCsvRows,
  channelLabel,
  currencyGroups,
  deltaTone,
  deriveMetrics,
  formatMetric,
  metricDeltas,
  metricInfo,
  parseAdsMetric,
  sortCampaigns,
  statusLabel,
  trendPoints,
  type AdsCampaign,
  type AdsDay,
  type AdsMetricId,
  type AdsReport,
  type AdsScope,
  type CampaignSortKey,
} from "@/lib/google-ads-report";
import { bucketLabel, presetRange, TIME_GRAINS, type TimeGrain } from "@/lib/report";
import { getCached, setCached } from "@/lib/response-cache";

type Account = {
  customerId: string;
  name: string | null;
  currencyCode: string | null;
  timeZone: string | null;
  status: string;
  pending: boolean;
  lastSyncedAt: string | null;
};

type Data =
  | { state: "setup"; accounts: Account[] }
  | { state: "no_accounts"; accounts: Account[] }
  | { state: "waiting"; accounts: Account[]; scope: AdsScope }
  | ({
      state: "ok";
      accounts: Account[];
      scope: AdsScope;
      startDate: string;
      endDate: string;
      dataStart: string | null;
      updatedAt: string | null;
    } & AdsReport);

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const linkButton = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700";

export const accountName = (a: Pick<Account, "customerId" | "name">) => a.name || formatCustomerId(a.customerId);
const names = (list: Account[]) => list.map(accountName).join(", ");

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// A link can open the tab on one account (?account=<customer ID>), e.g. from
// an anomaly alert. Read once on the client.
function initialAccount(): string {
  if (typeof window === "undefined") return "";
  const id = new URLSearchParams(window.location.search).get("account") ?? "";
  return /^\d{10}$/.test(id) ? id : "";
}

// Google Ads tab: spend, clicks, conversions and ROAS from the campaign data
// the nightly sync stores (read from the database, never live from Google Ads).
export function GoogleAdsReport() {
  const to = useClientPath();
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: false, custom: presetRange("last28", today)! }));
  // "" (the server's default: the currency most accounts use), "cur:<code>" or one customer ID.
  const [filter, setFilter] = useState(initialAccount);
  const [metric, setMetric] = useState<AdsMetricId>("spend");
  const [grain, setGrain] = useState<TimeGrain>("day");
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  const scopeParam = filter.startsWith("cur:")
    ? `&currency=${encodeURIComponent(filter.slice(4))}`
    : filter
      ? `&account=${encodeURIComponent(filter)}`
      : "";
  const url = api(`/api/google-ads/report?startDate=${range.startDate}&endDate=${endDate}${scopeParam}`);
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
          setState({ url, data: null, error: d.error ?? "Couldn't load Google Ads data." });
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
    const byId = new Map(ok.accounts.map((a) => [a.customerId, accountName(a)]));
    downloadCsv(
      `google-ads-campaigns_${ok.startDate}_${ok.endDate}.csv`,
      campaignCsvRows(ok.campaigns, (id) => byId.get(id) ?? formatCustomerId(id), currency)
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
      <Card title="Google Ads isn't set up yet" description="The Google Ads tables are missing in the database.">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/20261005_google_ads.sql in Supabase.</p>
      </Card>
    );
  } else if (d.state === "no_accounts") {
    body = (
      <Card>
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <GoogleAdsIcon className="h-10 w-10 shrink-0" />
          <div className="flex-1">
            <h2 className="text-base font-semibold text-zinc-900">Connect Google Ads</h2>
            <p className="mt-1 text-sm text-zinc-500">
              Link this client&apos;s Google Ads accounts to see spend, clicks, conversions and ROAS here. The app only reads
              reports and never changes anything in Google Ads.
            </p>
          </div>
          <Link href={to("/integrations/google-ads")} className={linkButton}>
            Set up Google Ads
          </Link>
        </div>
      </Card>
    );
  } else {
    const inView = d.accounts.filter((a) => d.scope.customerIds.includes(a.customerId));
    const problems = inView.filter((a) => a.status !== "ok");
    const waitingFor = inView.filter((a) => a.pending && a.status === "ok");
    body = (
      <>
        {problems.length > 0 && (
          <Notice>
            {problems.length === 1 ? `${accountName(problems[0])} couldn't update` : `${problems.length} accounts couldn't update`} at the last
            sync, so recent days may be missing.{" "}
            <Link href={to("/integrations/google-ads")} className="font-medium underline">
              See why
            </Link>
          </Notice>
        )}
        {d.state === "waiting" ? (
          <Card title="Waiting for the first sync">
            <p className="mb-3 text-sm text-zinc-600">
              Data for {names(inView)} shows here after the first sync. An admin can start it with Sync now on the Google Ads setup
              page; otherwise it runs overnight.
            </p>
            <Link href={to("/integrations/google-ads")} className={linkButton}>
              Open Google Ads setup
            </Link>
          </Card>
        ) : (
          <Report
            data={d}
            currency={currency}
            waitingFor={waitingFor}
            metric={metric}
            grain={grain}
            onMetric={setMetric}
            onGrain={setGrain}
            loading={loading}
          />
        )}
      </>
    );
  }

  return (
    <>
      <Header
        title="Dashboard"
        subtitle="Google Ads spend, clicks and conversions"
        onExport={ok && ok.campaigns.length ? exportCsv : undefined}
      />
      <DashboardTabs />
      <main className="flex-1 px-4 py-6 sm:px-6">
        {/* No filters before any account is linked. */}
        {d?.state !== "setup" && d?.state !== "no_accounts" && (
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {d && d.accounts.length > 1 && <AccountSelect accounts={d.accounts} scope={d.scope} value={filter} onChange={setFilter} />}
            {ok?.updatedAt && (
              <span className="inline-flex items-center gap-1 text-xs text-zinc-500" title="Google Ads data is synced every night.">
                <Clock size={12} aria-hidden /> Updated {formatUpdated(ok.updatedAt)}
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

export function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-4 flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

type AccountOption = Pick<Account, "customerId" | "name" | "currencyCode">;

// One account, or all accounts in one currency (totals never add up
// different currencies). Also on the Campaigns page.
export function AccountSelect({
  accounts,
  scope,
  value,
  onChange,
}: {
  accounts: AccountOption[];
  scope: AdsScope;
  value: string;
  onChange: (v: string) => void;
}) {
  const groups = currencyGroups(accounts);
  const multi = groups.length > 1;
  const valid = value.startsWith("cur:")
    ? groups.some((g) => `cur:${g.currency}` === value)
    : accounts.some((a) => a.customerId === value);
  const shown = valid ? value : (scope.account ?? (multi ? `cur:${scope.currency}` : ""));
  const options = (list: AccountOption[]) =>
    list.map((a) => (
      <option key={a.customerId} value={a.customerId}>
        {accountName(a)}
      </option>
    ));
  return (
    <select
      value={shown}
      onChange={(e) => onChange(e.target.value)}
      className={selectClass}
      aria-label="Google Ads account"
      title={multi ? "Accounts in different currencies are shown one currency at a time." : undefined}
    >
      {multi ? (
        groups.map((g) => (
          <optgroup key={g.currency} label={g.currency || "No currency"}>
            <option value={`cur:${g.currency}`}>All {g.currency} accounts</option>
            {options(accounts.filter((a) => (a.currencyCode ?? "") === g.currency))}
          </optgroup>
        ))
      ) : (
        <>
          <option value="">All accounts</option>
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
  metric: AdsMetricId;
  grain: TimeGrain;
  onMetric: (m: AdsMetricId) => void;
  onGrain: (g: TimeGrain) => void;
  loading: boolean;
}) {
  const cur = deriveMetrics(data.totals);
  const deltas = metricDeltas(data.totals, data.previous);
  const accountNames =
    data.scope.customerIds.length > 1 ? new Map(data.accounts.map((a) => [a.customerId, accountName(a)])) : null;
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
          Synced data starts {formatDay(data.dataStart)} (the first sync goes back 90 days), so{" "}
          {partial ? "earlier days in this range are empty and there's no comparison." : "the previous period can't be compared."}
        </p>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {ADS_SCORECARDS.map((id) => (
          <Score
            key={id}
            label={metricInfo(id).label}
            value={formatMetric(id, cur[id], currency, "card")}
            delta={deltas[id]}
            tone={deltaTone(id, deltas[id])}
            compared={data.previous !== null}
          />
        ))}
      </div>
      <Card
        title="Performance over time"
        description="Days follow each account's time zone. Recent days can still gain conversions as Google Ads credits them to the click date."
      >
        <div className="mb-3 flex flex-wrap justify-end gap-2">
          <select
            value={metric}
            onChange={(e) => onMetric(parseAdsMetric(e.target.value, metric))}
            className={selectClass}
            aria-label="Metric"
          >
            {ADS_METRICS.map((m) => (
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
        description={
          data.campaigns.length
            ? `${data.campaigns.length} campaign${data.campaigns.length === 1 ? "" : "s"} with activity in this range.`
            : undefined
        }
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
}: {
  label: string;
  value: string;
  delta: number | null;
  tone: "good" | "bad" | "neutral";
  compared: boolean;
}) {
  const color = !compared || delta === null || delta === 0 ? "text-zinc-400" : tone === "good" ? "text-green-600" : tone === "bad" ? "text-red-600" : "text-zinc-500";
  const arrow = delta === null || delta === 0 ? "" : delta > 0 ? "▲ " : "▼ ";
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900" title={value}>
        {value}
      </p>
      <p className={`mt-1 text-xs ${color}`}>
        {!compared ? "No comparison" : delta === null ? "No prior data" : `${arrow}${Math.abs(delta).toFixed(1)}% vs previous period`}
      </p>
    </div>
  );
}

function Trend({ days, grain, metric, currency }: { days: AdsDay[]; grain: TimeGrain; metric: AdsMetricId; currency: string | null }) {
  const points = useMemo(() => trendPoints(days, grain, metric), [days, grain, metric]);
  const label = metricInfo(metric).label;
  if (!points.length) return <p className="py-16 text-center text-sm text-zinc-400">No synced days in this range yet.</p>;
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
          <CartesianGrid stroke="#f1f5f4" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(v: string) => bucketLabel(v, grain)} minTickGap={24} />
          <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v) => formatMetric(metric, Number(v), currency, "axis")} />
          <Tooltip
            labelFormatter={(l) => bucketLabel(String(l), grain)}
            formatter={(v) => [formatMetric(metric, v == null ? null : Number(v), currency), label]}
          />
          <Line
            type="monotone"
            dataKey="value"
            name={label}
            stroke="#12b795"
            strokeWidth={2}
            dot={points.length <= 31 ? { r: 2 } : false}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const PER_PAGE = 10;
const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";

const METRIC_COLUMNS: { key: AdsMetricId; label: string }[] = [
  { key: "spend", label: "Spend" },
  { key: "impressions", label: "Impr." },
  { key: "clicks", label: "Clicks" },
  { key: "ctr", label: "CTR" },
  { key: "cpc", label: "Avg. CPC" },
  { key: "conversions", label: "Conv." },
  { key: "costPerConversion", label: "Cost / conv." },
  { key: "conversionsValue", label: "Conv. value" },
  { key: "roas", label: "ROAS" },
];

type Sort = { key: CampaignSortKey; dir: "asc" | "desc" };

function SortHeader({ col, label, sort, onSort, right }: { col: CampaignSortKey; label: string; sort: Sort; onSort: (k: CampaignSortKey) => void; right?: boolean }) {
  const active = sort.key === col;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      className={`${th} ${right ? "text-right" : "text-left"}`}
    >
      <button type="button" onClick={() => onSort(col)} className={`inline-flex items-center gap-0.5 hover:text-zinc-800 ${active ? "text-zinc-800" : ""}`}>
        {label}
        {active && (sort.dir === "asc" ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
      </button>
    </th>
  );
}

// Sortable (click a header), paginated campaigns table.
function CampaignTable({
  rows,
  currency,
  accountNames,
}: {
  rows: AdsCampaign[];
  currency: string | null;
  // Set when several accounts are in view: each campaign shows its account.
  accountNames: Map<string, string> | null;
}) {
  const [sort, setSort] = useState<Sort>({ key: "spend", dir: "desc" });
  const sorted = useMemo(() => sortCampaigns(rows, sort.key, sort.dir), [rows, sort]);
  const [pageFor, setPageFor] = useState<{ rows: AdsCampaign[] | null; page: number }>({ rows: null, page: 0 });
  if (!rows.length) return <p className="py-10 text-center text-sm text-zinc-400">No campaign activity in this range.</p>;
  const count = Math.ceil(sorted.length / PER_PAGE);
  const page = pageFor.rows === sorted ? Math.min(pageFor.page, count - 1) : 0;
  const start = page * PER_PAGE;
  const shown = sorted.slice(start, start + PER_PAGE);
  const onSort = (key: CampaignSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" || key === "channel" ? "asc" : "desc" }));

  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <SortHeader col="name" label="Campaign" sort={sort} onSort={onSort} />
            <SortHeader col="channel" label="Type" sort={sort} onSort={onSort} />
            {METRIC_COLUMNS.map((c) => (
              <SortHeader key={c.key} col={c.key} label={c.label} sort={sort} onSort={onSort} right />
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((c, i) => {
            const m = deriveMetrics(c);
            const badge = statusLabel(c.status);
            return (
              <tr key={`${c.customerId}:${c.campaignId}`} className="border-b border-zinc-100 align-top">
                <td className="max-w-[300px] py-2 pr-3 text-sm text-zinc-700">
                  <div className="flex items-center gap-1.5">
                    <span className="text-zinc-400">{start + i + 1}.</span>
                    <span className="truncate" title={c.name}>
                      {c.name}
                    </span>
                    {badge && <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">{badge}</span>}
                  </div>
                  {accountNames && (
                    <p className="truncate text-xs text-zinc-400">{accountNames.get(c.customerId) ?? formatCustomerId(c.customerId)}</p>
                  )}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-sm text-zinc-500">{channelLabel(c.channelType)}</td>
                {METRIC_COLUMNS.map((col) => (
                  <td key={col.key} className={td}>
                    {formatMetric(col.key, m[col.key], currency)}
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
