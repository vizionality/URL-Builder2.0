"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { KEY_EVENT_WORDS, type ResultWords } from "@/lib/main-result";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { CopyButton, Sheet } from "@/components/content/ui";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { Notice } from "@/components/dashboard/GoogleAdsReport";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { daysBetween, formatWhen, localToday } from "@/lib/dates";
import { channelLabel, formatMoney, statusLabel } from "@/lib/google-ads-report";
import { autoGrain, bucketLabel, compact, presetRange, TIME_GRAINS, type TimeGrain } from "@/lib/report";
import { getCached, setCached } from "@/lib/response-cache";
import { useBulkProjects, useUtmOptions } from "@/lib/storage";
import { useContentLinks } from "@/lib/use-content-links";
import { hasRole, useMe } from "@/lib/use-me";
import {
  CAMPAIGN_VIEWS,
  TREND_METRICS,
  adsComplete,
  adsCoverage,
  builtCampaigns,
  campaignLinks,
  contentPerformance,
  costPerKeyEvent,
  defaultDir,
  inView,
  matchesSearch,
  minus,
  performanceCsv,
  performanceRows,
  rate,
  sortRows,
  spendOf,
  summarize,
  trendPoints,
  type AdsCoverage,
  type BuiltLink,
  type CampaignDetailResponse,
  type CampaignMetrics,
  type CampaignPerformanceResponse,
  type CampaignView,
  type ContentPerformance,
  type PerformanceRow,
  type PerformanceSortKey,
  type TrendMetric,
} from "@/lib/campaign-performance";

const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";
const h3 = "text-sm font-semibold text-zinc-900";
// The app's green, for single-series charts (as on the Google Ads tab).
const BAR = "#12b795";

const ints = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const fmtInt = (n: number) => ints.format(n);
const fmtPct = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);

type Sort = { key: PerformanceSortKey; dir: "asc" | "desc" };

// A GET report kept per URL (the response cache serves a repeat at once).
// While a new URL loads, `last` is the previous answer, so the page can stay
// on screen, dimmed, instead of flashing empty.
// A GET report for a URL, kept in the browser's report cache (shared with the Audiences page).
export function useReport<T>(url: string, failure: string) {
  const [state, setState] = useState<{ url: string; data: T | null; error: string | null } | null>(null);
  useEffect(() => {
    const cached = getCached<T>(url);
    if (cached) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- serve a cached report synchronously
      setState({ url, data: cached, error: null });
      return;
    }
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          setState({ url, data: null, error: typeof d.error === "string" ? d.error : failure });
          return;
        }
        setCached(url, d);
        setState({ url, data: d as T, error: null });
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setState({ url, data: null, error: e instanceof Error && e.message ? e.message : failure });
      });
    return () => ac.abort();
  }, [url, failure]);
  const current = state?.url === url ? state : null;
  return { data: current?.data ?? null, last: state?.data ?? null, error: current?.error ?? null, loading: !current };
}

// What the client's main result is called (Onboarding page), for every part of the page.
const Words = createContext<ResultWords>(KEY_EVENT_WORDS);

// Campaign Performance: each campaign's GA4 results with the Google Ads spend
// of the campaigns with its name, next to the campaigns built here.
export function CampaignPerformance() {
  const me = useMe();
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: false, custom: presetRange("last28", today)! }));
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  const report = useReport<CampaignPerformanceResponse>(
    api(`/api/campaigns/performance?startDate=${range.startDate}&endDate=${endDate}`),
    "Couldn't load campaign performance."
  );
  const d = report.last;

  const [bulk] = useBulkProjects();
  const [options] = useUtmOptions();
  const content = useContentLinks();
  const posts = content.links?.posts;
  const built = useMemo(() => builtCampaigns(bulk, options, posts ?? []), [bulk, options, posts]);
  const ga4Ok = d?.ga4.state === "ok";
  const rows = useMemo(() => (d ? performanceRows(d.ga4.state === "ok" ? d.campaigns : [], built, d.adsCampaigns) : []), [d, built]);
  const complete = d ? adsComplete(d.ads, d.startDate, d.endDate) : false;
  const showAds = d?.ads.state === "ok" && rows.some((r) => r.ads);

  const [view, setView] = useState<CampaignView>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "sessions", dir: "desc" });
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = openKey ? (rows.find((r) => r.key === openKey) ?? null) : null;
  // A view that isn't offered (no Google Ads data, no GA4) shows everything.
  const shownView: CampaignView = (view === "ads" && !showAds) || (view === "other" && !ga4Ok) ? "all" : view;
  const visible = useMemo(
    () => sortRows(rows.filter((r) => inView(r, shownView) && matchesSearch(r, query)), sort.key, sort.dir, complete),
    [rows, shownView, query, sort, complete]
  );

  function exportCsv() {
    if (!d) return;
    downloadCsv(
      `campaign-performance_${d.startDate}_${d.endDate}.csv`,
      performanceCsv(visible, {
        withGa4: d.ga4.state === "ok",
        revenueCurrency: d.currency,
        adsCurrency: d.ads.state === "ok" ? d.ads.currency : null,
        withAds: Boolean(showAds),
        complete,
        words: d.words,
      })
    );
  }

  let body: React.ReactNode;
  if (report.error && !d) {
    body = <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{report.error}</p>;
  } else if (!d) {
    body = (
      <div className="flex items-center gap-2 py-16 text-zinc-400">
        <Loader2 size={18} className="animate-spin" />
        <span className="text-sm">Loading…</span>
      </div>
    );
  } else {
    body = (
      <div className={`space-y-4 transition-opacity ${report.loading ? "opacity-60" : ""}`}>
        <Notices data={d} isAdmin={hasRole(me, "admin")} contentFailed={Boolean(content.error)} />
        <Tiles data={d} rows={rows} />
        <Card
          dataTour="campaigns-table"
          title="Campaigns"
          description={
            ga4Ok
              ? "GA4 sessions, engagement and key events for each campaign, with the client's bot filter. Select a campaign to see its links, sources and pages."
              : "The campaigns built here and the Google Ads spend of each. Connect GA4 to see their sessions."
          }
        >
          <CampaignTable
            rows={rows}
            visible={visible}
            view={shownView}
            onView={setView}
            query={query}
            onQuery={setQuery}
            sort={sort}
            onSort={(key) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: defaultDir(key) }))}
            ga4Ok={ga4Ok}
            showRevenue={rows.some((r) => r.revenue > 0)}
            showAds={Boolean(showAds)}
            complete={complete}
            currency={d.currency}
            adsCurrency={d.ads.state === "ok" ? d.ads.currency : null}
            onOpen={setOpenKey}
          />
        </Card>
      </div>
    );
  }

  return (
    <Words.Provider value={d?.words ?? KEY_EVENT_WORDS}>
      <Header
        title="Campaign Performance"
        subtitle="GA4 results and Google Ads spend for each campaign"
        onExport={d && visible.length ? exportCsv : undefined}
      />
      <main className="flex-1 px-4 py-6 sm:px-6" inert={open !== null}>
        <div className="mb-6 flex flex-wrap items-center justify-end gap-2">
          {report.loading && d && <Loader2 size={16} className="animate-spin text-zinc-400" />}
          <DateRangePicker value={dates} today={today} onChange={setDates} />
        </div>
        {body}
      </main>
      {open && d && <CampaignSheet row={open} data={d} complete={complete} canBuild={hasRole(me, "analyst")} onClose={() => setOpenKey(null)} />}
    </Words.Provider>
  );
}

function Notices({ data, isAdmin, contentFailed }: { data: CampaignPerformanceResponse; isAdmin: boolean; contentFailed: boolean }) {
  const to = useClientPath();
  const ads = data.ads;
  const cover = adsCoverage(ads, data.startDate, data.endDate);
  return (
    <>
      {data.ga4.state !== "ok" && (
        <Notice>
          {data.ga4.state === "not_connected"
            ? "Connect Google Analytics to see each campaign's sessions, engagement and key events."
            : data.ga4.state === "no_property"
              ? "Pick a GA4 property for this client to see each campaign's sessions, engagement and key events."
              : `GA4 results couldn't load: ${data.ga4.message ?? "the report failed."}`}{" "}
          {data.ga4.state !== "error" && isAdmin && (
            <Link href={to("/integrations/google-analytics")} className="font-medium underline">
              Google Analytics setup
            </Link>
          )}
        </Notice>
      )}
      {data.truncated && (
        <Notice>
          GA4 has more than 10,000 campaigns in these dates. The table lists the 10,000 with the most sessions; the totals above
          count them all.
        </Notice>
      )}
      {ads.state === "waiting" && (
        <Notice>The client&apos;s Google Ads accounts haven&apos;t finished their first sync, so spend isn&apos;t shown yet.</Notice>
      )}
      {ads.state === "error" && <Notice>Google Ads spend isn&apos;t shown: {ads.message}</Notice>}
      {ads.state === "setup" && isAdmin && (
        <Notice>Google Ads spend isn&apos;t shown: the Google Ads tables aren&apos;t set up in the database yet.</Notice>
      )}
      {cover && <Notice>{coverageText(cover, data.startDate, data.endDate, (data.words ?? KEY_EVENT_WORDS).one)}</Notice>}
      {ads.state === "ok" && ads.waiting > 0 && (
        <Notice>
          {ads.waiting === 1 ? "1 Google Ads account is" : `${ads.waiting} Google Ads accounts are`}{" "}
          still waiting for the first sync; their spend isn&apos;t included yet.
        </Notice>
      )}
      {ads.state === "ok" && ads.otherCurrency > 0 && (
        <Notice>
          Spend is from the Google Ads accounts in {ads.currency ?? "one currency"}.{" "}
          {ads.otherCurrency === 1 ? "1 account in another currency isn't" : `${ads.otherCurrency} accounts in other currencies aren't`}{" "}
          included; the{" "}
          <Link href={to("/dashboard/ads")} className="font-medium underline">
            Google Ads tab
          </Link>{" "}
          shows them.
        </Notice>
      )}
      {contentFailed && <Notice>Posts from Content couldn&apos;t load, so their campaigns may not show as built here.</Notice>}
    </>
  );
}

// Why spend doesn't cover every day of the dates, and so cost per key event
// isn't shown.
function coverageText(c: AdsCoverage, startDate: string, endDate: string, one: string): string {
  if (c.startsLate && c.from > endDate) return `The synced Google Ads data starts ${formatDay(c.from)}, after these dates, so there's no spend to show.`;
  if (c.endsEarly && c.to < startDate) {
    return `The synced Google Ads data is complete through ${formatDay(c.to)}, before these dates (each night's sync fills in the day before), so spend for them may be partial or missing and cost per ${one} isn't shown.`;
  }
  if (c.startsLate && c.endsEarly) {
    return `The synced Google Ads data covers ${formatDay(c.from)} to ${formatDay(c.to)} of these dates, so spend for the other days is missing or partial and cost per ${one} isn't shown.`;
  }
  if (c.startsLate) {
    return `The synced Google Ads data starts ${formatDay(c.from)}, so spend covers ${formatDay(c.from)} to ${formatDay(endDate)} and cost per ${one} isn't shown. Pick dates from then on to see it.`;
  }
  return `The synced Google Ads data is complete through ${formatDay(c.to)} (each night's sync fills in the day before), so spend after then may be partial or missing and cost per ${one} isn't shown. Pick dates through ${formatDay(c.to)} to see it.`;
}

// The spend tile's note when the synced data doesn't cover every day.
function coverageNote(c: AdsCoverage): string {
  if (c.startsLate && c.endsEarly) return `${formatDay(c.from)} to ${formatDay(c.to)}`;
  return c.endsEarly ? `Complete through ${formatDay(c.to)}` : `From ${formatDay(c.from)}`;
}

// Tile rows: a class per tile count, so a short row doesn't leave gaps.
const TILE_GRID: Record<number, string> = {
  1: "sm:grid-cols-2",
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
  5: "sm:grid-cols-3 xl:grid-cols-5",
  6: "sm:grid-cols-3 xl:grid-cols-6",
};

function Tiles({ data, rows }: { data: CampaignPerformanceResponse; rows: PerformanceRow[] }) {
  const words = useContext(Words);
  const ga4Ok = data.ga4.state === "ok";
  const cover = adsCoverage(data.ads, data.startDate, data.endDate);
  const s = summarize(rows, data.ads.state === "ok");
  // GA4's grand totals less its (direct), (organic), ... rows: every campaign,
  // the ones past the table's 10,000 too.
  const campaigns: CampaignMetrics | null = ga4Ok && data.all && data.notCampaign ? minus(data.all, data.notCampaign) : null;
  const tiles: { label: string; value: string; note: string; hint?: string }[] = [];
  if (campaigns && data.all) {
    tiles.push({
      label: "Campaign sessions",
      value: fmtInt(campaigns.sessions),
      note: `${fmtPct(rate(campaigns.sessions, data.all.sessions))} of all sessions`,
      hint: "Sessions GA4 credits to a campaign (a utm_campaign or a Google Ads campaign), with the client's bot filter.",
    });
    tiles.push({
      label: "Engagement rate",
      value: fmtPct(rate(campaigns.engagedSessions, campaigns.sessions)),
      note: `${fmtInt(campaigns.engagedSessions)} engaged sessions`,
    });
    tiles.push({
      label: words.label,
      value: fmtInt(campaigns.keyEvents),
      note: `${fmtPct(rate(campaigns.keyEvents, campaigns.sessions))} per session`,
    });
    if (campaigns.revenue > 0) {
      tiles.push({ label: "Revenue", value: formatMoney(campaigns.revenue, data.currency, "card"), note: "From campaign sessions" });
    }
  }
  tiles.push({
    label: "Campaigns built here",
    value: ga4Ok ? `${fmtInt(s.builtWithSessions)} of ${fmtInt(s.built)}` : fmtInt(s.built),
    note: ga4Ok ? "with sessions in these dates" : "Bulk Builder, UTM Options, Content",
    hint: "Campaigns in the Bulk Builder, UTM Options or posts marked as posted in Content.",
  });
  if (data.ads.state === "ok" && s.spend !== null) {
    tiles.push({
      label: "Google Ads spend",
      value: formatMoney(s.spend, data.ads.currency, "card"),
      note: cover ? coverageNote(cover) : s.adsCampaigns === 1 ? "1 campaign" : `${fmtInt(s.adsCampaigns)} campaigns`,
      hint: data.ads.updatedAt ? `Synced from Google Ads, updated ${formatWhen(data.ads.updatedAt)}.` : "Synced from Google Ads.",
    });
  }
  return (
    <div className={`grid grid-cols-2 gap-4 ${TILE_GRID[tiles.length] ?? TILE_GRID[6]}`}>
      {tiles.map((t) => (
        <div key={t.label} className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm" title={t.hint}>
          <p className="text-xs text-zinc-500">{t.label}</p>
          <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900">{t.value}</p>
          <p className="mt-1 text-xs text-zinc-500">{t.note}</p>
        </div>
      ))}
    </div>
  );
}

const PER_PAGE = 25;

function CampaignTable({
  rows,
  visible,
  view,
  onView,
  query,
  onQuery,
  sort,
  onSort,
  ga4Ok,
  showRevenue,
  showAds,
  complete,
  currency,
  adsCurrency,
  onOpen,
}: {
  rows: PerformanceRow[];
  visible: PerformanceRow[];
  view: CampaignView;
  onView: (v: CampaignView) => void;
  query: string;
  onQuery: (q: string) => void;
  sort: Sort;
  onSort: (key: PerformanceSortKey) => void;
  ga4Ok: boolean;
  showRevenue: boolean;
  showAds: boolean;
  complete: boolean;
  currency: string | null;
  adsCurrency: string | null;
  onOpen: (key: string) => void;
}) {
  const words = useContext(Words);
  const [pageFor, setPageFor] = useState<{ rows: PerformanceRow[] | null; page: number }>({ rows: null, page: 0 });
  const views = CAMPAIGN_VIEWS.filter((v) => (v.id === "ads" ? showAds : v.id === "other" ? ga4Ok : true));
  const hint = CAMPAIGN_VIEWS.find((v) => v.id === view)?.hint ?? "";

  if (!rows.length) {
    return (
      <p className="py-10 text-center text-sm text-zinc-400">
        No campaigns in these dates. Build tagged links in the Bulk Builder, or connect GA4 to see the campaigns it records.
      </p>
    );
  }
  const count = Math.max(1, Math.ceil(visible.length / PER_PAGE));
  const page = pageFor.rows === visible ? Math.min(pageFor.page, count - 1) : 0;
  const start = page * PER_PAGE;
  const shown = visible.slice(start, start + PER_PAGE);
  const header = (id: PerformanceSortKey, label: string, title?: string, left = false) => (
    <SortHeader key={id} id={id} label={label} title={title} sort={sort} onSort={onSort} left={left} />
  );

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Campaigns to show" className="inline-flex flex-wrap gap-0.5 rounded-md border border-zinc-200 bg-zinc-50 p-0.5">
          {views.map((v) => {
            const n = rows.filter((r) => inView(r, v.id)).length;
            const on = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                aria-pressed={on}
                title={v.hint}
                onClick={() => onView(v.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium ${on ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-800"}`}
              >
                {v.label} <span className="tabular-nums text-zinc-400">{fmtInt(n)}</span>
              </button>
            );
          })}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search campaigns"
          aria-label="Search campaigns"
          className="w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none sm:w-56"
        />
      </div>
      <p className="mb-3 text-xs text-zinc-500">{hint}</p>

      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-zinc-400">{query.trim() ? `No campaigns match "${query.trim()}".` : "No campaigns in this view."}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200">
                  {header("name", "Campaign", undefined, true)}
                  {ga4Ok && (
                    <>
                      {header("sessions", "Sessions")}
                      {header("engagementRate", "Eng. rate", "Engaged sessions out of sessions")}
                      {header("keyEvents", words.label)}
                      {header("keyEventRate", words.short, `${words.label} per session`)}
                      {showRevenue && header("revenue", "Revenue", "GA4 revenue from the campaign's sessions")}
                    </>
                  )}
                  {showAds && (
                    <>
                      {header("spend", "Spend", "Google Ads spend, synced from the client's accounts")}
                      {ga4Ok &&
                        header(
                          "costPerKeyEvent",
                          `Cost / ${words.one}`,
                          complete
                            ? `Google Ads spend per GA4 ${words.one}`
                            : "Shown when the synced Google Ads data covers every day of these dates"
                        )}
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const cpk = costPerKeyEvent(r, complete);
                  const spend = spendOf(r);
                  return (
                    <tr key={r.key} className="border-b border-zinc-100 align-top">
                      <td className="max-w-[340px] py-2 pr-3">
                        <button
                          type="button"
                          onClick={() => onOpen(r.key)}
                          className="block max-w-full truncate text-left font-mono text-xs font-medium text-zinc-800 hover:text-green-700 hover:underline"
                          title={r.name}
                        >
                          {r.name}
                        </button>
                        <Badges row={r} ga4Ok={ga4Ok} />
                      </td>
                      {ga4Ok && (
                        <>
                          <td className={td}>{fmtInt(r.sessions)}</td>
                          <td className={td}>{fmtPct(rate(r.engagedSessions, r.sessions))}</td>
                          <td className={td}>{fmtInt(r.keyEvents)}</td>
                          <td className={td}>{fmtPct(rate(r.keyEvents, r.sessions))}</td>
                          {showRevenue && <td className={td}>{r.revenue > 0 ? formatMoney(r.revenue, currency) : "-"}</td>}
                        </>
                      )}
                      {showAds && (
                        <>
                          <td className={td}>{spend === null ? "-" : formatMoney(spend, adsCurrency)}</td>
                          {ga4Ok && <td className={td}>{cpk === null ? "-" : formatMoney(cpk, adsCurrency)}</td>}
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-zinc-500">
            <span>
              {start + 1}-{start + shown.length} of {visible.length}
            </span>
            {count > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={page === 0}
                  onClick={() => setPageFor({ rows: visible, page: page - 1 })}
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
                  onClick={() => setPageFor({ rows: visible, page: page + 1 })}
                  className="rounded p-1 hover:bg-zinc-100 disabled:opacity-30"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SortHeader({
  id,
  label,
  title,
  sort,
  onSort,
  left,
}: {
  id: PerformanceSortKey;
  label: string;
  title?: string;
  sort: Sort;
  onSort: (key: PerformanceSortKey) => void;
  left: boolean;
}) {
  const on = sort.key === id;
  return (
    <th scope="col" aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined} className={`${th} ${left ? "text-left" : "text-right"}`}>
      <button type="button" onClick={() => onSort(id)} title={title} className="inline-flex items-center gap-0.5 hover:text-zinc-800">
        {label}
        {on && (sort.dir === "asc" ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
      </button>
    </th>
  );
}

const badge = "rounded px-1.5 py-0.5 text-[11px] font-medium";

function Badges({ row, ga4Ok }: { row: PerformanceRow; ga4Ok: boolean }) {
  const items: { text: string; className: string; title: string }[] = [];
  if (row.built) items.push({ text: "Built here", className: "bg-green-50 text-green-700", title: "In the Bulk Builder, UTM Options or a posted Content draft" });
  if (row.ads) {
    items.push({
      text: "Google Ads",
      className: "bg-sky-50 text-sky-700",
      title: row.ads.campaigns === 1 ? "A Google Ads campaign with this name ran in these dates" : `${row.ads.campaigns} Google Ads campaigns with this name ran in these dates`,
    });
  }
  if (ga4Ok && row.sessions === 0 && row.built) {
    items.push({ text: "No sessions yet", className: "bg-amber-50 text-amber-800", title: "GA4 has no sessions for this campaign in these dates" });
  } else if (ga4Ok && row.sessions === 0 && row.ads && row.ads.costMicros > 0) {
    items.push({
      text: "No GA4 sessions",
      className: "bg-amber-50 text-amber-800",
      title: "Google Ads spent on it, but GA4 has no sessions under this name: check auto-tagging and the GA4 link to Google Ads",
    });
  }
  if (row.spellings.length > 1) {
    items.push({
      text: `${row.spellings.length} spellings`,
      className: "bg-zinc-100 text-zinc-600",
      title: `GA4 has it as ${row.spellings.join(", ")}`,
    });
  }
  if (!items.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {items.map((b) => (
        <span key={b.text} className={`${badge} ${b.className}`} title={b.title}>
          {b.text}
        </span>
      ))}
    </span>
  );
}

// ---------- One campaign ----------

function CampaignSheet({
  row,
  data,
  complete,
  canBuild,
  onClose,
}: {
  row: PerformanceRow;
  data: CampaignPerformanceResponse;
  complete: boolean;
  canBuild: boolean;
  onClose: () => void;
}) {
  const words = useContext(Words);
  const to = useClientPath();
  // Every spelling GA4 has, the one built here and Google's: the route matches
  // them ignoring case.
  const names = [...new Set([...row.spellings, row.name, ...(row.ads ? [row.ads.name] : [])])].slice(0, 20);
  const url = api(
    `/api/campaigns/performance?startDate=${data.startDate}&endDate=${data.endDate}&${names.map((n) => `campaign=${encodeURIComponent(n)}`).join("&")}`
  );
  const detail = useReport<CampaignDetailResponse>(url, "Couldn't load this campaign.");
  const det = detail.data;
  const [bulk] = useBulkProjects();
  const content = useContentLinks();
  const posts = content.links?.posts;
  const links = useMemo(() => campaignLinks(row.key, bulk, posts ?? []), [row.key, bulk, posts]);
  const ga4Ok = data.ga4.state === "ok" && det?.ga4.state !== "error";
  const contents = useMemo(() => contentPerformance(det?.ga4.state === "ok" ? det.contents : [], links), [det, links]);
  const adsCurrency = data.ads.state === "ok" ? data.ads.currency : null;
  const spend = spendOf(row);
  const cpk = costPerKeyEvent(row, complete);

  const stats: { label: string; value: string }[] = [];
  if (data.ga4.state === "ok") {
    stats.push(
      { label: "Sessions", value: fmtInt(row.sessions) },
      { label: "Engagement rate", value: fmtPct(rate(row.engagedSessions, row.sessions)) },
      { label: words.label, value: fmtInt(row.keyEvents) },
      { label: `${words.label} per session`, value: fmtPct(rate(row.keyEvents, row.sessions)) }
    );
    if (row.revenue > 0) stats.push({ label: "Revenue", value: formatMoney(row.revenue, data.currency, "card") });
  }
  if (row.ads && spend !== null) {
    stats.push({ label: "Google Ads spend", value: formatMoney(spend, adsCurrency, "card") });
    if (data.ga4.state === "ok") stats.push({ label: `Cost per ${words.one}`, value: cpk === null ? "-" : formatMoney(cpk, adsCurrency, "card") });
    stats.push({ label: "Clicks (Google Ads)", value: fmtInt(row.ads.clicks) });
  }

  return (
    <Sheet
      titleId="campaign-sheet-title"
      title={<span className="font-mono">{row.name}</span>}
      subtitle={
        <>
          <span>
            {formatDay(data.startDate)} to {formatDay(data.endDate)}
          </span>
          <Badges row={row} ga4Ok={data.ga4.state === "ok"} />
        </>
      }
      onClose={onClose}
    >
      <div className="space-y-6">
        {stats.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="rounded-lg border border-zinc-200 px-3 py-2">
                <p className="text-xs text-zinc-500">{s.label}</p>
                <p className="mt-0.5 truncate text-lg font-semibold tabular-nums text-zinc-900">{s.value}</p>
              </div>
            ))}
          </div>
        )}
        {row.spellings.length > 1 && (
          <p className="rounded-md bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
            GA4 has this campaign under {row.spellings.length} spellings ({row.spellings.join(", ")}). They&apos;re added up here, but
            GA4&apos;s own reports keep them apart: tag every link with one spelling.
          </p>
        )}

        {detail.error && !det ? (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{detail.error}</p>
        ) : !det ? (
          <div className="flex items-center gap-2 py-10 text-zinc-400">
            <Loader2 size={18} className="animate-spin" />
            <span className="text-sm">Loading…</span>
          </div>
        ) : (
          <>
            {det.ga4.state === "error" && <Notice>GA4 results couldn&apos;t load: {det.ga4.message ?? "the report failed."}</Notice>}
            {(ga4Ok || det.adsDays.length > 0) && <Trend detail={det} ga4={ga4Ok} currency={adsCurrency} />}
            <section>
              <h3 className={h3}>UTM Content and links</h3>
              <p className="mt-0.5 text-xs text-zinc-500">
                Sessions by utm_content, with the links built here for this campaign. A link without a utm_content can&apos;t be told
                apart from the others.
              </p>
              <ContentTable rows={contents} ga4={ga4Ok} canBuild={canBuild} />
            </section>
            {ga4Ok && (
              <section>
                <h3 className={h3}>Source / medium</h3>
                <MetricsTable
                  label="Source / medium"
                  rows={det.sourceMedium.map((r) => ({ name: `${r.source} / ${r.medium}`, ...r }))}
                  empty="No sessions in these dates."
                />
              </section>
            )}
            {ga4Ok && (
              <section>
                <h3 className={h3}>Landing pages</h3>
                <MetricsTable label="Landing page" rows={det.pages.map((r) => ({ name: r.page || "(not set)", ...r }))} empty="No sessions in these dates." />
              </section>
            )}
            {det.adsCampaigns.length > 0 && data.ads.state === "ok" && (
              <section>
                <h3 className={h3}>Google Ads campaigns</h3>
                <div className="relative mt-2 overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-zinc-200">
                        <th scope="col" className={`${th} text-left`}>
                          Campaign
                        </th>
                        <th scope="col" className={`${th} text-right`}>
                          Spend
                        </th>
                        <th scope="col" className={`${th} text-right`}>
                          Clicks
                        </th>
                        <th scope="col" className={`${th} text-right`} title="Conversions as Google Ads counts them">
                          Conversions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {det.adsCampaigns.map((c) => {
                        const account = data.ads.state === "ok" ? data.ads.accounts.find((a) => a.customerId === c.customerId)?.name : null;
                        const status = statusLabel(c.status);
                        return (
                          <tr key={`${c.customerId}:${c.campaignId}`} className="border-b border-zinc-100 align-top">
                            <td className="max-w-[280px] py-2 pr-3 text-sm text-zinc-700">
                              <span className="block truncate" title={c.name}>
                                {c.name}
                              </span>
                              <span className="block truncate text-xs text-zinc-400">
                                {[account, channelLabel(c.channelType), status].filter(Boolean).join(" · ")}
                              </span>
                              <Link
                                href={to(`/dashboard/ads?account=${encodeURIComponent(c.customerId)}`)}
                                className="text-xs text-zinc-500 hover:text-zinc-800 hover:underline"
                              >
                                Open in the Google Ads tab
                              </Link>
                            </td>
                            <td className={td}>{formatMoney(c.costMicros / 1_000_000, adsCurrency)}</td>
                            <td className={td}>{fmtInt(c.clicks)}</td>
                            <td className={td}>{c.conversions.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

function Trend({ detail, ga4, currency }: { detail: CampaignDetailResponse; ga4: boolean; currency: string | null }) {
  const words = useContext(Words);
  const metrics = TREND_METRICS.filter((m) => (m.id === "spend" ? detail.adsDays.length > 0 : ga4)).map((m) =>
    m.id === "keyEvents" ? { ...m, label: words.label } : m
  );
  const [picked, setPicked] = useState<TrendMetric | null>(null);
  const [grainPick, setGrainPick] = useState<TimeGrain | null>(null);
  const metric = picked && metrics.some((m) => m.id === picked) ? picked : (metrics[0]?.id ?? "sessions");
  const grain = grainPick ?? autoGrain(daysBetween(detail.startDate, detail.endDate) + 1);
  const points = trendPoints(detail.days, detail.adsDays, metric, grain);
  const label = metrics.find((m) => m.id === metric)?.label ?? "";
  const money = metric === "spend";
  const show = (v: number, style: "table" | "axis") => (money ? formatMoney(v, currency, style) : style === "axis" ? compact(v) : fmtInt(v));

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={h3}>Over time</h3>
        <div className="flex flex-wrap gap-2">
          <select value={metric} onChange={(e) => setPicked(e.target.value as TrendMetric)} className={selectClass} aria-label="Metric">
            {metrics.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <select value={grain} onChange={(e) => setGrainPick(e.target.value as TimeGrain)} className={selectClass} aria-label="Group by">
            {TIME_GRAINS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {points.some((p) => p.value > 0) ? (
        <div className="mt-2 h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 8, right: 8, bottom: 4, left: 0 }} barCategoryGap="15%">
              <CartesianGrid stroke="#f1f5f4" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 11, fill: "#71717a" }}
                tickLine={false}
                axisLine={{ stroke: "#e4e4e7" }}
                tickFormatter={(v: string) => bucketLabel(v, grain)}
                minTickGap={24}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "#71717a" }}
                tickLine={false}
                axisLine={false}
                width={52}
                allowDecimals={money}
                tickFormatter={(v) => show(Number(v), "axis")}
              />
              <Tooltip
                cursor={{ fill: "#f4f4f5" }}
                isAnimationActive={false}
                content={(p) => {
                  const point = p.payload?.[0]?.payload as { date: string; value: number } | undefined;
                  if (!p.active || !point) return null;
                  return (
                    <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs shadow-md">
                      <p className="font-medium text-zinc-700">{bucketLabel(point.date, grain)}</p>
                      <p className="mt-0.5 text-zinc-500">
                        {label}: <span className="font-semibold tabular-nums text-zinc-900">{show(point.value, "table")}</span>
                      </p>
                    </div>
                  );
                }}
              />
              <Bar dataKey="value" name={label} fill={BAR} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-zinc-400">No {label.toLowerCase()} in these dates.</p>
      )}
    </section>
  );
}

const LINKS_SHOWN = 5;

function ContentTable({ rows, ga4, canBuild }: { rows: ContentPerformance[]; ga4: boolean; canBuild: boolean }) {
  const words = useContext(Words);
  if (!rows.length) {
    return <p className="py-8 text-center text-sm text-zinc-400">No UTM Content in these dates, and no links built here for this campaign.</p>;
  }
  return (
    <div className="relative mt-2 overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              UTM Content
            </th>
            {ga4 && (
              <>
                <th scope="col" className={`${th} text-right`}>
                  Sessions
                </th>
                <th scope="col" className={`${th} text-right`} title="Engaged sessions out of sessions">
                  Eng. rate
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {words.label}
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.key || "(none)"} className="border-b border-zinc-100 align-top">
              <td className="max-w-[360px] py-2 pr-3 text-sm">
                <span className={`block truncate font-mono text-xs ${c.key ? "text-zinc-800" : "text-zinc-500"}`} title={c.content || undefined}>
                  {c.key ? c.content : "No UTM Content"}
                </span>
                {ga4 && c.key && !c.inGa4 && <span className={`${badge} mt-1 inline-block bg-amber-50 text-amber-800`}>No sessions yet</span>}
                {c.links.slice(0, LINKS_SHOWN).map((l, i) => (
                  <LinkLine key={`${l.link}:${i}`} link={l} canBuild={canBuild} />
                ))}
                {c.links.length > LINKS_SHOWN && <p className="mt-1 text-xs text-zinc-400">and {c.links.length - LINKS_SHOWN} more links</p>}
              </td>
              {ga4 && (
                <>
                  <td className={td}>{fmtInt(c.sessions)}</td>
                  <td className={td}>{fmtPct(rate(c.engagedSessions, c.sessions))}</td>
                  <td className={td}>{fmtInt(c.keyEvents)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LinkLine({ link, canBuild }: { link: BuiltLink; canBuild: boolean }) {
  const to = useClientPath();
  const where = link.kind === "content" ? `Content: ${link.where}` : link.kind === "social" ? "Bulk Builder: Social posts" : `Bulk Builder: ${link.where}`;
  const open =
    link.kind === "content" && link.draftId
      ? { href: `/content?draft=${encodeURIComponent(link.draftId)}`, text: "Open in Content" }
      : link.kind !== "content" && link.projectId && canBuild
        ? { href: `/bulk?project=${encodeURIComponent(link.projectId)}`, text: "Open in Bulk Builder" }
        : null;
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
      <span className="min-w-0 max-w-full truncate" title={link.link}>
        {where}
      </span>
      <CopyButton text={link.link} label={`Copy the link from ${where}`} />
      {open && (
        <Link href={to(open.href)} className="hover:text-zinc-800 hover:underline">
          {open.text}
        </Link>
      )}
    </div>
  );
}

const ROWS_SHOWN = 10;

function MetricsTable({ label, rows, empty }: { label: string; rows: (CampaignMetrics & { name: string })[]; empty: string }) {
  const words = useContext(Words);
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="py-8 text-center text-sm text-zinc-400">{empty}</p>;
  const shown = all ? rows : rows.slice(0, ROWS_SHOWN);
  return (
    <div className="relative mt-2 overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              {label}
            </th>
            <th scope="col" className={`${th} text-right`}>
              Sessions
            </th>
            <th scope="col" className={`${th} text-right`} title="Engaged sessions out of sessions">
              Eng. rate
            </th>
            <th scope="col" className={`${th} text-right`}>
              {words.label}
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={`${r.name}:${i}`} className="border-b border-zinc-100">
              <td className="max-w-[300px] py-2 pr-3 text-sm text-zinc-700">
                <span className="block truncate" title={r.name}>
                  {r.name}
                </span>
              </td>
              <td className={td}>{fmtInt(r.sessions)}</td>
              <td className={td}>{fmtPct(rate(r.engagedSessions, r.sessions))}</td>
              <td className={td}>{fmtInt(r.keyEvents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > ROWS_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-medium text-green-700 hover:underline">
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}
