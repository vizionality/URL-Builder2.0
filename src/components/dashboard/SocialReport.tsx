"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis, type DotProps } from "recharts";
import { ArrowDown, ChevronLeft, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { DashboardTabs } from "@/components/dashboard/DashboardTabs";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { Notice } from "@/components/dashboard/GoogleAdsReport";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { daysBetween, localToday } from "@/lib/dates";
import { bucketLabel, bucketStart, compact, presetRange, TIME_GRAINS, type TimeGrain } from "@/lib/report";
import { getCached, setCached } from "@/lib/response-cache";
import { postDay } from "@/lib/social-posts";
import { hasRole, useMe } from "@/lib/use-me";
import {
  NETWORKS,
  TREND_METRICS,
  countDelta,
  dayPosted,
  networkName,
  networksIn,
  postTitle,
  postsBetween,
  rateDelta,
  share,
  socialPostsCsv,
  sortPosts,
  trendRows,
  type Delta,
  type NetworkId,
  type NetworkRow,
  type PostSortKey,
  type PostTotals,
  type SocialDay,
  type SocialPage,
  type SocialPost,
  type SocialReportResponse,
  type SocialTotals,
  type TrendMetric,
} from "@/lib/social-report";

const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";
// The post marker: the app's dark text ink, so it reads apart from every network.
const MARKER = "#3f3f46";

const ints = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const fmtInt = (n: number) => ints.format(n);
const fmtPct = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
const colorOf = (id: NetworkId) => NETWORKS.find((n) => n.id === id)?.color ?? NETWORKS[NETWORKS.length - 1].color;

// Long ranges start grouped so the bars stay readable; picking a grain overrides it.
const autoGrain = (days: number): TimeGrain => (days <= 92 ? "day" : days <= 731 ? "week" : "month");

// The Dashboard's Social Media tab: traffic from social networks (GA4) and the
// posts that went out (Content and the Bulk Builder's Social posts) with what
// each brought in.
export function SocialReport() {
  const me = useMe();
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: false, custom: presetRange("last28", today)! }));
  const [metric, setMetric] = useState<TrendMetric>("sessions");
  const [grainPick, setGrainPick] = useState<TimeGrain | null>(null);
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  const url = api(`/api/social/report?startDate=${range.startDate}&endDate=${endDate}`);
  const [state, setState] = useState<{ url: string; data: SocialReportResponse | null; error: string | null } | null>(null);

  useEffect(() => {
    const cached = getCached<SocialReportResponse>(url);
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
          setState({ url, data: null, error: d.error ?? "Couldn't load the social report." });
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
  // Each post on this browser's calendar.
  const posts = useMemo(() => (d ? postsBetween(d.posts, d.startDate, d.endDate, postDay) : []), [d]);
  const previousPosts = useMemo(() => (d ? postsBetween(d.posts, d.previous.startDate, d.previous.endDate, postDay).length : 0), [d]);
  const grain = grainPick ?? autoGrain(d ? daysBetween(d.startDate, d.endDate) + 1 : 0);

  function exportCsv() {
    if (!d) return;
    downloadCsv(`social-media_${d.startDate}_${d.endDate}.csv`, socialPostsCsv(posts, d.results, postDay));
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
  } else {
    body = (
      <Report
        data={d}
        posts={posts}
        previousPosts={previousPosts}
        metric={metric}
        grain={grain}
        onMetric={setMetric}
        onGrain={setGrainPick}
        loading={loading}
        isAdmin={hasRole(me, "admin")}
        canBuild={hasRole(me, "analyst")}
      />
    );
  }

  return (
    <>
      <Header title="Dashboard" subtitle="Social media traffic and posts" onExport={posts.length ? exportCsv : undefined} />
      <DashboardTabs />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-end gap-2">
          {loading && d && <Loader2 size={16} className="animate-spin text-zinc-400" />}
          <DateRangePicker value={dates} today={today} onChange={setDates} />
        </div>
        {body}
      </main>
    </>
  );
}

function Report({
  data,
  posts,
  previousPosts,
  metric,
  grain,
  onMetric,
  onGrain,
  loading,
  isAdmin,
  canBuild,
}: {
  data: SocialReportResponse;
  posts: SocialPost[];
  previousPosts: number;
  metric: TrendMetric;
  grain: TimeGrain;
  onMetric: (m: TrendMetric) => void;
  onGrain: (g: TimeGrain) => void;
  loading: boolean;
  isAdmin: boolean;
  canBuild: boolean;
}) {
  const to = useClientPath();
  const totals = data.ga4.state === "ok" ? data.totals : null;
  const ga4Note =
    data.ga4.state === "not_connected"
      ? "Connect Google Analytics to see the traffic social networks send."
      : data.ga4.state === "no_property"
        ? "Pick a GA4 property for this client to see the traffic social networks send."
        : `Social traffic couldn't load: ${data.ga4.message ?? "the GA4 report failed."}`;
  return (
    <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      {data.ga4.state !== "ok" && (
        <Notice>
          {ga4Note}{" "}
          {data.ga4.state !== "error" && isAdmin && (
            <Link href={to("/integrations/google-analytics")} className="font-medium underline">
              Google Analytics setup
            </Link>
          )}
        </Notice>
      )}
      {data.content === "setup" && <Notice>Posts from Content aren&apos;t included: Content isn&apos;t set up in the database yet.</Notice>}
      {data.content === "error" && <Notice>Posts from Content couldn&apos;t load, so only Social posts rows show. Try again later.</Notice>}

      {totals && (
        <>
          <Scorecards totals={totals} previous={data.previousTotals} posts={posts.length} previousPosts={previousPosts} data={data} />
          <Card
            title="Social traffic over time"
            description="Sessions GA4 files under Organic Social and Paid Social, by network, with the client's bot filter. A diamond marks when posts went out."
          >
            <div className="mb-3 flex flex-wrap justify-end gap-2">
              <select
                value={metric}
                onChange={(e) => onMetric(TREND_METRICS.find((m) => m.id === e.target.value)?.id ?? metric)}
                className={selectClass}
                aria-label="Metric"
              >
                {TREND_METRICS.map((m) => (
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
            <TrafficChart days={data.days} posts={posts} metric={metric} grain={grain} />
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card
              title="Networks"
              description="Grouped by GA4 session source. GA4 may count YouTube visits as Organic Video, which isn't included here."
            >
              <NetworkTable rows={data.networks} />
            </Card>
            <Card title="Top landing pages from social" description="Where visits from social networks started.">
              <PageTable rows={data.pages} />
            </Card>
          </div>
        </>
      )}

      <Card title="Posts" description={postsDescription(posts.length, data.ga4.state === "ok")}>
        <PostTable posts={posts} results={data.results} showResults={data.ga4.state === "ok"} canBuild={canBuild} />
      </Card>
    </div>
  );
}

function postsDescription(count: number, results: boolean): string {
  const from = "Content (drafts marked as posted) and the Bulk Builder's Social posts";
  return [
    count ? `${count === 1 ? "1 post" : `${fmtInt(count)} posts`} went out in these dates, from ${from}.` : `From ${from}.`,
    results
      ? "Results are GA4 sessions from each post's tagged link (its utm_content), from the day before it went out to today, with the client's bot filter."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function Scorecards({
  totals,
  previous,
  posts,
  previousPosts,
  data,
}: {
  totals: SocialTotals;
  previous: SocialTotals | null;
  posts: number;
  previousPosts: number;
  data: SocialReportResponse;
}) {
  const engagement = (t: SocialTotals | null) => (t ? share(t.engagedSessions, t.sessions) : null);
  const ofAll = (t: SocialTotals | null) => (t ? share(t.sessions, t.allSessions) : null);
  const cards: { label: string; value: string; delta: Delta; hint?: string }[] = [
    {
      label: "Social sessions",
      value: fmtInt(totals.sessions),
      delta: countDelta(totals.sessions, previous?.sessions ?? null),
      hint: "Sessions GA4 files under Organic Social and Paid Social.",
    },
    { label: "Engagement rate", value: fmtPct(engagement(totals)), delta: rateDelta(engagement(totals), engagement(previous)) },
    { label: "Key events", value: fmtInt(totals.keyEvents), delta: countDelta(totals.keyEvents, previous?.keyEvents ?? null) },
    { label: "New users", value: fmtInt(totals.newUsers), delta: countDelta(totals.newUsers, previous?.newUsers ?? null) },
    {
      label: "Share of all sessions",
      value: fmtPct(ofAll(totals)),
      delta: rateDelta(ofAll(totals), ofAll(previous)),
      hint: "Social sessions out of every session on the site.",
    },
    {
      label: "Posts published",
      value: fmtInt(posts),
      delta: countDelta(posts, previousPosts),
      hint: "Drafts marked as posted in Content and Social posts rows with a Posted date in these dates.",
    },
  ];
  const compared = `Compared with ${formatDay(data.previous.startDate)} to ${formatDay(data.previous.endDate)}`;
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
      {cards.map((c) => (
        <Score key={c.label} {...c} compared={compared} />
      ))}
    </div>
  );
}

function Score({ label, value, delta, hint, compared }: { label: string; value: string; delta: Delta; hint?: string; compared: string }) {
  const color = delta === null || delta.value === 0 ? "text-zinc-400" : delta.value > 0 ? "text-green-600" : "text-red-600";
  const arrow = delta === null || delta.value === 0 ? "" : delta.value > 0 ? "▲ " : "▼ ";
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm" title={hint}>
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900">{value}</p>
      <p className={`mt-1 text-xs ${color}`} title={compared}>
        {delta === null
          ? "No prior data"
          : `${arrow}${Math.abs(delta.value).toFixed(1)}${delta.unit === "%" ? "%" : " pts"} vs previous period`}
      </p>
    </div>
  );
}

type ChartRow = Record<string, number | string>;

function TrafficChart({ days, posts, metric, grain }: { days: SocialDay[]; posts: SocialPost[]; metric: TrendMetric; grain: TimeGrain }) {
  const ids = useMemo(() => networksIn(days, metric), [days, metric]);
  const rows = useMemo(() => {
    const postDays = posts.map((p) => dayPosted(p, postDay));
    return trendRows(days, metric, grain, postDays).map((r): ChartRow => ({ ...r, total: ids.reduce((s, id) => s + (Number(r[id]) || 0), 0) }));
  }, [days, posts, metric, grain, ids]);
  // The posts in each bucket, for the tooltip.
  const byBucket = useMemo(() => {
    const out = new Map<string, SocialPost[]>();
    for (const p of posts) {
      const key = bucketStart(dayPosted(p, postDay), grain);
      out.set(key, [...(out.get(key) ?? []), p]);
    }
    return out;
  }, [posts, grain]);
  const shapes = useMemo(() => new Map(ids.map((id) => [id, segment(ids, id)])), [ids]);
  const label = TREND_METRICS.find((m) => m.id === metric)?.label ?? "";

  if (!ids.length) {
    return <p className="py-16 text-center text-sm text-zinc-400">No {label.toLowerCase()} from social networks in these dates.</p>;
  }
  return (
    <>
      <ul className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600" aria-label="Legend">
        {ids.map((id) => (
          <li key={id} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colorOf(id) }} aria-hidden />
            {networkName(id)}
          </li>
        ))}
        {posts.length > 0 && (
          <li className="flex items-center gap-1.5">
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <path d="M5,0 L10,5 L5,10 L0,5 Z" fill={MARKER} />
            </svg>
            Post published
          </li>
        )}
      </ul>
      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 20, right: 8, bottom: 4, left: 0 }} barCategoryGap="15%">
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
              width={44}
              allowDecimals={false}
              tickFormatter={(v) => compact(Number(v))}
            />
            <Tooltip
              cursor={{ fill: "#f4f4f5" }}
              isAnimationActive={false}
              content={(p) => <ChartTooltip active={p.active} row={p.payload?.[0]?.payload} ids={ids} grain={grain} label={label} posts={byBucket} />}
            />
            {ids.map((id) => (
              <Bar key={id} dataKey={id} name={networkName(id)} stackId="social" fill={colorOf(id)} isAnimationActive={false} shape={shapes.get(id)} />
            ))}
            {rows
              .filter((r) => Number(r.posts) > 0)
              .map((r) => (
                <ReferenceDot key={String(r.date)} x={String(r.date)} y={Number(r.total)} r={5} shape={PostMarker} />
              ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

// One network's part of a stacked bar: a 2px gap from the part below it, and
// rounded top corners on the top part.
function segment(ids: NetworkId[], id: NetworkId) {
  const at = ids.indexOf(id);
  return function Segment(props: unknown) {
    const { x, y, width, height, fill, payload } = props as { x: number; y: number; width: number; height: number; fill: string; payload: ChartRow };
    if (!(width > 0) || !(height > 0)) return <g />;
    const below = ids.slice(0, at).some((k) => Number(payload?.[k]) > 0);
    const above = ids.slice(at + 1).some((k) => Number(payload?.[k]) > 0);
    const h = below ? height - 2 : height;
    if (h <= 0) return <g />;
    const r = above ? 0 : Math.min(4, width / 2, h);
    const d =
      r > 0
        ? `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + h}Z`
        : `M${x},${y}H${x + width}V${y + h}H${x}Z`;
    return <path d={d} fill={fill} />;
  };
}

// A diamond just above a bar whose dates had a post.
function PostMarker(props: DotProps) {
  const { cx, cy } = props;
  if (cx == null || cy == null) return <g />;
  const y = cy - 10;
  return <path d={`M${cx},${y - 5}L${cx + 5},${y}L${cx},${y + 5}L${cx - 5},${y}Z`} fill={MARKER} stroke="#fff" strokeWidth={2} />;
}

function ChartTooltip({
  active,
  row,
  ids,
  grain,
  label,
  posts,
}: {
  active?: boolean;
  row?: ChartRow;
  ids: NetworkId[];
  grain: TimeGrain;
  label: string;
  posts: Map<string, SocialPost[]>;
}) {
  if (!active || !row) return null;
  const date = String(row.date);
  const shown = ids.filter((id) => Number(row[id]) > 0);
  const list = posts.get(date) ?? [];
  return (
    <div className="max-w-[280px] rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1.5 font-medium text-zinc-700">{bucketLabel(date, grain)}</p>
      {shown.length ? (
        <ul className="space-y-1">
          {shown.map((id) => (
            <li key={id} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colorOf(id) }} aria-hidden />
              <span className="text-zinc-500">{networkName(id)}</span>
              <span className="ml-auto pl-4 font-semibold tabular-nums text-zinc-900">{fmtInt(Number(row[id]))}</span>
            </li>
          ))}
          {shown.length > 1 && (
            <li className="flex items-center gap-2 border-t border-zinc-100 pt-1">
              <span className="text-zinc-500">Total {label.toLowerCase()}</span>
              <span className="ml-auto pl-4 font-semibold tabular-nums text-zinc-900">{fmtInt(Number(row.total) || 0)}</span>
            </li>
          )}
        </ul>
      ) : (
        <p className="text-zinc-400">No {label.toLowerCase()} from social</p>
      )}
      {list.length > 0 && (
        <div className="mt-2 border-t border-zinc-100 pt-1.5">
          <p className="font-medium text-zinc-700">{list.length === 1 ? "1 post went out" : `${list.length} posts went out`}</p>
          <ul className="mt-0.5 space-y-0.5 text-zinc-500">
            {list.slice(0, 3).map((p) => (
              <li key={p.id} className="truncate">
                {networkName(p.network)}: {postTitle(p)}
              </li>
            ))}
            {list.length > 3 && <li>and {list.length - 3} more</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function Swatch({ id }: { id: NetworkId }) {
  return <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colorOf(id) }} aria-hidden />;
}

function NetworkTable({ rows }: { rows: NetworkRow[] }) {
  if (!rows.length) return <p className="py-10 text-center text-sm text-zinc-400">No sessions from social networks in these dates.</p>;
  const total = rows.reduce((s, r) => s + r.sessions, 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              Network
            </th>
            <th scope="col" className={`${th} text-right`}>
              Sessions
            </th>
            <th scope="col" className={`${th} text-right`} title="Share of social sessions">
              Share
            </th>
            <th scope="col" className={`${th} text-right`} title="Engaged sessions out of sessions">
              Eng. rate
            </th>
            <th scope="col" className={`${th} text-right`}>
              Key events
            </th>
            <th scope="col" className={`${th} text-right`} title="Sessions GA4 files under Paid Social">
              Paid
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const sources = r.sources.map((s) => s.source).join(", ");
            return (
              <tr key={r.id} className="border-b border-zinc-100 align-top">
                <td className="max-w-[240px] py-2 pr-3 text-sm text-zinc-700">
                  <div className="flex items-center gap-1.5">
                    <Swatch id={r.id} />
                    {networkName(r.id)}
                  </div>
                  {sources && (
                    <p className="truncate pl-4 text-xs text-zinc-400" title={sources}>
                      {sources}
                    </p>
                  )}
                </td>
                <td className={td}>{fmtInt(r.sessions)}</td>
                <td className={td}>{fmtPct(share(r.sessions, total))}</td>
                <td className={td}>{fmtPct(share(r.engagedSessions, r.sessions))}</td>
                <td className={td}>{fmtInt(r.keyEvents)}</td>
                <td className={td}>{fmtPct(share(r.paidSessions, r.sessions))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const PAGES_SHOWN = 10;

function PageTable({ rows }: { rows: SocialPage[] }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="py-10 text-center text-sm text-zinc-400">No landing pages from social in these dates.</p>;
  const shown = all ? rows : rows.slice(0, PAGES_SHOWN);
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              Landing page
            </th>
            <th scope="col" className={`${th} text-right`}>
              Sessions
            </th>
            <th scope="col" className={`${th} text-right`} title="Engaged sessions out of sessions">
              Eng. rate
            </th>
            <th scope="col" className={`${th} text-right`}>
              Key events
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={`${r.page}:${i}`} className="border-b border-zinc-100">
              <td className="max-w-[260px] py-2 pr-3 text-sm text-zinc-700">
                <span className="block truncate" title={r.page}>
                  {r.page || "(not set)"}
                </span>
              </td>
              <td className={td}>{fmtInt(r.sessions)}</td>
              <td className={td}>{fmtPct(share(r.engagedSessions, r.sessions))}</td>
              <td className={td}>{fmtInt(r.keyEvents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > PAGES_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-medium text-green-700 hover:underline">
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

const PER_PAGE = 20;

const SORTS: { id: PostSortKey; label: string }[] = [
  { id: "posted", label: "Newest first" },
  { id: "sessions", label: "Most sessions" },
  { id: "keyEvents", label: "Most key events" },
];

function PostTable({
  posts,
  results,
  showResults,
  canBuild,
}: {
  posts: SocialPost[];
  results: Record<string, PostTotals>;
  showResults: boolean;
  canBuild: boolean;
}) {
  const to = useClientPath();
  const [sort, setSort] = useState<PostSortKey>("posted");
  const sorted = useMemo(() => sortPosts(posts, results, showResults ? sort : "posted"), [posts, results, sort, showResults]);
  const [pageFor, setPageFor] = useState<{ rows: SocialPost[] | null; page: number }>({ rows: null, page: 0 });
  if (!posts.length) {
    return (
      <p className="py-10 text-center text-sm text-zinc-400">
        No posts went out in these dates. Posts show here once they&apos;re marked as posted in Content or added to the Bulk
        Builder&apos;s Social posts with a Posted date.
      </p>
    );
  }
  const count = Math.ceil(sorted.length / PER_PAGE);
  const page = pageFor.rows === sorted ? Math.min(pageFor.page, count - 1) : 0;
  const start = page * PER_PAGE;
  const shown = sorted.slice(start, start + PER_PAGE);

  const result = (p: SocialPost, key: keyof PostTotals) => {
    const r = results[p.id];
    if (!p.link || !p.utmContent) {
      return (
        <span className="text-zinc-300" title="No tagged link, so GA4 can't tell this post's visits apart.">
          -
        </span>
      );
    }
    if (!r) {
      return (
        <span className="text-zinc-300" title="Results load for the newest 250 posts with a tagged link.">
          -
        </span>
      );
    }
    return fmtInt(r[key]);
  };

  return (
    <div>
      {showResults && (
        <div className="mb-3 flex justify-end">
          <select value={sort} onChange={(e) => setSort(e.target.value as PostSortKey)} className={selectClass} aria-label="Sort posts">
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {/* relative: the hidden Links label stays inside the scroll box instead of widening the page. */}
      <div className="relative overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-200">
              <th scope="col" className={`${th} text-left`}>
                <span className="inline-flex items-center gap-0.5">
                  Posted
                  {showResults && sort === "posted" && <ArrowDown size={12} aria-hidden />}
                </span>
              </th>
              <th scope="col" className={`${th} text-left`}>
                Network
              </th>
              <th scope="col" className={`${th} text-left`}>
                Post
              </th>
              {showResults && (
                <>
                  <th scope="col" className={`${th} text-right`} title="GA4 sessions from the post's tagged link since it went out">
                    <span className="inline-flex items-center gap-0.5">
                      Sessions
                      {sort === "sessions" && <ArrowDown size={12} aria-hidden />}
                    </span>
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Engaged
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    <span className="inline-flex items-center gap-0.5">
                      Key events
                      {sort === "keyEvents" && <ArrowDown size={12} aria-hidden />}
                    </span>
                  </th>
                </>
              )}
              <th scope="col" className={`${th} text-left`}>
                <span className="sr-only">Links</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const tags = [p.campaign, p.utmContent].filter(Boolean).join(" · ");
              return (
                <tr key={p.id} className="border-b border-zinc-100 align-top">
                  <td className="whitespace-nowrap py-2 pr-3 text-sm text-zinc-700">{formatDay(dayPosted(p, postDay))}</td>
                  <td className="whitespace-nowrap py-2 pr-3 text-sm text-zinc-700">
                    <span className="flex items-center gap-1.5">
                      <Swatch id={p.network} />
                      {networkName(p.network)}
                    </span>
                  </td>
                  <td className="max-w-[320px] py-2 pr-3 text-sm text-zinc-700">
                    <span className="block truncate" title={postTitle(p)}>
                      {postTitle(p)}
                    </span>
                    {tags && (
                      <span className="block truncate text-xs text-zinc-400" title={`utm_campaign and utm_content: ${tags}`}>
                        {tags}
                      </span>
                    )}
                  </td>
                  {showResults && (
                    <>
                      <td className={td}>{result(p, "sessions")}</td>
                      <td className={td}>{result(p, "engagedSessions")}</td>
                      <td className={td}>{result(p, "keyEvents")}</td>
                    </>
                  )}
                  <td className="whitespace-nowrap py-2 text-sm">
                    <span className="flex flex-col items-start gap-0.5 text-xs">
                      {p.postUrl && (
                        <a
                          href={p.postUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-green-700 hover:underline"
                        >
                          View post <ExternalLink size={11} aria-hidden />
                        </a>
                      )}
                      {p.from === "content" && p.draftId ? (
                        <Link href={to(`/content?draft=${encodeURIComponent(p.draftId)}`)} className="text-zinc-500 hover:text-zinc-800 hover:underline">
                          Open in Content
                        </Link>
                      ) : p.from === "bulk" && canBuild ? (
                        <Link href={to("/bulk?project=social-posts")} className="text-zinc-500 hover:text-zinc-800 hover:underline">
                          Open in Social posts
                        </Link>
                      ) : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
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
