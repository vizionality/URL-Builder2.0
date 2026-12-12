"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Equal, FlaskConical, Hourglass, Info, Loader2, Scale, Trash2, Trophy, X } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { Notice, accountName } from "@/components/dashboard/GoogleAdsReport";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { Picture, StatusChip } from "@/components/media/MediaLibrary";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { addDaysIso, isIsoDate } from "@/lib/google-ads-core";
import { formatMoney } from "@/lib/google-ads-report";
import { presetRange } from "@/lib/report";
import { getCached, setCached } from "@/lib/response-cache";
import { atLeast } from "@/lib/roles";
import { useStoredState } from "@/lib/storage";
import { useMe } from "@/lib/use-me";
import { CHANNEL_LABEL, PLACEMENT_LABEL, type MediaStatus, type Placement } from "@/lib/media-library";
import {
  MAX_SAVED_TESTS,
  MAX_TEST_NAME,
  MIN_DAYS,
  SESSION_METRICS,
  TEST_LETTERS,
  adDays,
  adMetrics,
  cleanSavedTests,
  cumulativeSeries,
  googleWarnings,
  listText,
  metricVerdict,
  parseTestItems,
  placementsOf,
  runImpactTest,
  suggestTestName,
  summarize,
  testKindOf,
  testQuery,
  uploadWarnings,
  type ArmStat,
  type MetricResult,
  type MetricStatus,
  type SavedTest,
  type TestData,
  type TestResult,
  type Verdict,
  type Words,
} from "@/lib/impact-test";

// Series colors in the order the images were picked, so an image keeps its
// color when others drop out. Checked for color-blind separation; four are
// light on white, so every mark also carries its letter and its value.
const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];

const primaryButton =
  "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
const secondaryButton =
  "inline-flex items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const inputClass =
  "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const labelClass = "mb-1 block text-xs font-medium text-zinc-600";

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const count = (n: number) => Math.round(n).toLocaleString("en-US");
const decimals = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 2 : 1)}%`;
const axisPct = (v: number) => {
  const p = v * 100;
  return `${Number(p.toFixed(p < 1 ? 2 : p < 10 ? 1 : 0))}%`;
};
const shortDay = (iso: string) => formatDay(iso).replace(/, \d{4}$/, "");
// Whole currency units, for estimates in sentences ("about $19,283 more spend").
function wholeMoney(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
  } catch {
    return count(n);
  }
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const nameOfIndex = (index: number) => `Image ${TEST_LETTERS[index]}`;

// "Oct 1, 2026 to Oct 31, 2026", or "From Oct 1, 2026, keeps updating".
function datesText(t: { start: string; end: string | null }): string {
  return t.end ? `${formatDay(t.start)} to ${formatDay(t.end)}` : `From ${formatDay(t.start)}, keeps updating`;
}

const NO_TESTS: unknown = [];

// Saved tests, per client and shared with the team (client_data "impactTests").
function useSavedTests() {
  const [raw, setRaw] = useStoredState<unknown>("impactTests", NO_TESTS);
  const tests = useMemo(() => cleanSavedTests(raw), [raw]);
  const update = useCallback(
    (change: (list: SavedTest[]) => SavedTest[]) => setRaw((prev: unknown) => change(cleanSavedTests(prev))),
    [setRaw]
  );
  return [tests, update] as const;
}

function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm font-medium text-zinc-600 hover:text-zinc-900">
      <ArrowLeft size={14} aria-hidden /> {children}
    </Link>
  );
}

// Impact tests: the saved tests, or one test (2 to 6 images, from the URL).
export function ImpactTest({ items, start, end, test }: { items: string | null; start: string | null; end: string | null; test: string | null }) {
  return items ? <TestView items={items} start={start} end={end} test={test} /> : <TestList />;
}

// ---------- Saved tests ----------

function TestList() {
  const to = useClientPath();
  const me = useMe();
  const canEdit = me ? atLeast(me.role, "analyst") : false;
  const [tests, update] = useSavedTests();

  function remove(t: SavedTest) {
    if (!window.confirm(`Delete the test "${t.name}"? The images and their results stay as they are.`)) return;
    update((list) => list.filter((x) => x.id !== t.id));
  }

  return (
    <>
      <Header title="Impact tests" subtitle="Compare images that ran over the same dates" />
      <main className="flex-1 space-y-4 px-4 py-6 sm:px-6">
        <BackLink href={to("/media")}>Media Library</BackLink>
        {tests.length === 0 ? (
          <Card>
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <FlaskConical size={32} className="text-zinc-300" aria-hidden />
              <div>
                <h2 className="text-base font-semibold text-zinc-900">No saved tests yet</h2>
                <p className="mt-1 max-w-md text-sm text-zinc-500">
                  In the Media Library, choose Select to compare, pick 2 to 6 images that ran over the same dates, and click Compare.
                  {canEdit ? " Save a test to come back to it as results come in." : ""}
                </p>
              </div>
              <Link href={to("/media")} className={primaryButton}>
                Go to the Media Library
              </Link>
            </div>
          </Card>
        ) : (
          <Card title="Saved tests" description="Each test shows its latest results when you open it. Everyone on the team with access to this client sees them.">
            <ul className="divide-y divide-zinc-100">
              {tests.map((t) => {
                const kind = testKindOf(t.items[0]) === "google" ? "Google Ads images" : "uploads";
                const labels = t.labels.map((l, i) => l || nameOfIndex(i));
                return (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                    <div className="min-w-0 flex-1 basis-64">
                      <Link
                        href={`${to("/media/test")}?${testQuery({ items: t.items, start: t.start, end: t.end, test: t.id })}`}
                        className="font-medium text-zinc-900 hover:text-green-700 hover:underline"
                      >
                        {t.name}
                      </Link>
                      <p className="mt-0.5 truncate text-xs text-zinc-500" title={listText(labels)}>
                        {t.items.length} {kind}: {listText(labels)}
                      </p>
                    </div>
                    <span className="text-xs text-zinc-500">{datesText(t)}</span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => remove(t)}
                        aria-label={`Delete ${t.name}`}
                        className="rounded p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 size={16} aria-hidden />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </main>
    </>
  );
}

// ---------- One test ----------

type GoogleData = Extract<TestData, { kind: "google" }>;
type UploadData = Extract<TestData, { kind: "upload" }>;
type OkData = GoogleData | UploadData;

// One image of the test, as the page shows it.
type ArmView = {
  key: string;
  // Its place in the test: its letter and color.
  index: number;
  found: boolean;
  name: string;
  thumb: string | null;
  google: boolean;
  status: MediaStatus | null;
  where: string;
  // Impressions or sessions on the compared days (the whole range when there are none).
  volume: number;
};

type Analysis = {
  arms: ArmView[];
  result: TestResult;
  currency: string | null;
  // What decides whether an image ran, for messages.
  volumeWord: string;
  // Placements 2+ images ran in, and the one picked ("" = all).
  placements: Placement[];
  placement: Placement | "";
  warnings: string[];
  // Each compared image's metric from the first compared day to each day.
  trend: (metricId: string) => { keys: string[]; rows: { date: string; values: (number | null)[] }[] };
};

function analyzeGoogle(data: GoogleData, want: Placement | ""): Analysis {
  const { startDate: start, endDate: end } = data;
  const found = data.arms.filter((a) => a.found);
  const placesOf = new Map(found.map((a) => [a.key, placementsOf(a.rows, start, end)]));
  const placements = placementsOf(
    found.flatMap((a) => a.rows),
    start,
    end
  ).filter((p) => found.filter((a) => placesOf.get(a.key)!.includes(p)).length >= 2);
  const placement = want && placements.includes(want) ? want : "";
  // Cost per conversion only when every image's account uses one currency.
  const currencies = new Set(found.map((a) => a.account?.currencyCode ?? ""));
  const currency = currencies.size === 1 ? [...currencies][0] || null : null;
  const metrics = adMetrics(currencies.size <= 1);
  const series = found.map((a) => ({ key: a.key, days: adDays(a.rows, placement) }));
  const result = runImpactTest(series, metrics, { start, end, volume: (d) => d.impressions });
  const compared = new Set(result.compared);
  const w = result.window ?? { start, end };
  const arms = data.arms.map((a, index): ArmView => {
    const days = series.find((s) => s.key === a.key)?.days ?? [];
    const main = placesOf.get(a.key)?.[0];
    return {
      key: a.key,
      index,
      found: a.found,
      name: a.name,
      thumb: a.url,
      google: true,
      status: a.found ? a.status : null,
      where: [a.account ? accountName(a.account) : null, a.role === "logo" ? "Logo" : null, main ? `Mostly ${PLACEMENT_LABEL[main]}` : null]
        .filter(Boolean)
        .join(" · "),
      volume: sum(days.filter((d) => d.date >= w.start && d.date <= w.end).map((d) => d.impressions)),
    };
  });
  const warnings = googleWarnings(
    found
      .filter((a) => compared.has(a.key))
      .map((a) => ({ placements: placement ? [placement] : placesOf.get(a.key)!, role: a.role, currency: a.account?.currencyCode ?? null }))
  );
  const shown = series.filter((s) => compared.has(s.key));
  return {
    arms,
    result,
    currency,
    volumeWord: placement ? `impressions in ${PLACEMENT_LABEL[placement]}` : "impressions",
    placements,
    placement,
    warnings,
    trend: (id) => {
      const m = metrics.find((x) => x.id === id);
      return { keys: shown.map((s) => s.key), rows: m && result.window ? cumulativeSeries(shown, m, result.window) : [] };
    },
  };
}

function analyzeUploads(data: UploadData): Analysis {
  const { startDate: start, endDate: end } = data;
  const found = data.arms.filter((a) => a.found);
  const series = found.map((a) => ({ key: a.key, days: a.days }));
  const result = runImpactTest(series, SESSION_METRICS, { start, end, volume: (d) => d.sessions });
  const compared = new Set(result.compared);
  const w = result.window ?? { start, end };
  const arms = data.arms.map(
    (a, index): ArmView => ({
      key: a.key,
      index,
      found: a.found,
      name: a.name,
      thumb: a.thumbUrl,
      google: false,
      status: a.status,
      where: a.channel ? [CHANNEL_LABEL[a.channel], a.utmContent ? `utm_content ${a.utmContent}` : null].filter(Boolean).join(" · ") : "",
      volume: sum(a.days.filter((d) => d.date >= w.start && d.date <= w.end).map((d) => d.sessions)),
    })
  );
  const warnings = uploadWarnings(found.filter((a) => compared.has(a.key) && a.channel).map((a) => ({ channel: a.channel! })));
  const shown = series.filter((s) => compared.has(s.key));
  return {
    arms,
    result,
    currency: null,
    volumeWord: "GA4 sessions",
    placements: [],
    placement: "",
    warnings,
    trend: (id) => {
      const m = SESSION_METRICS.find((x) => x.id === id);
      return { keys: shown.map((s) => s.key), rows: m && result.window ? cumulativeSeries(shown, m, result.window) : [] };
    },
  };
}

function initialRange(start: string | null, end: string | null, today: string): { start: string; end: string | null } {
  if (isIsoDate(start)) {
    const last = isIsoDate(end) && end >= start ? (end > today ? today : end) : null;
    return { start, end: last };
  }
  const r = presetRange("last30", today)!;
  return { start: r.startDate, end: r.endDate };
}

function TestView({ items, start, end, test }: { items: string; start: string | null; end: string | null; test: string | null }) {
  const to = useClientPath();
  const me = useMe();
  const [today] = useState(localToday);
  const parsed = useMemo(() => parseTestItems(items), [items]);
  const keys = "error" in parsed ? null : parsed.keys;
  // end null: up to the latest full day, so a saved test keeps updating.
  const [range, setRange] = useState(() => initialRange(start, end, today));
  const latest = addDaysIso(today, -1);
  const endDate = range.end ?? (range.start > latest ? range.start : latest);
  const url = keys ? api(`/api/media/test?items=${keys.join(",")}&startDate=${range.start}&endDate=${endDate}`) : null;
  const [state, setState] = useState<{ url: string; data: TestData | null; error: string | null } | null>(null);
  const [placement, setPlacement] = useState<Placement | "">("");
  const [chartId, setChartId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testId, setTestId] = useState(test);
  const [tests, updateTests] = useSavedTests();

  useEffect(() => {
    if (!url) return;
    const cached = getCached<TestData>(url);
    if (cached) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- serve a cached test synchronously
      setState({ url, data: cached, error: null });
      return;
    }
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          setState({ url, data: null, error: typeof d.error === "string" ? d.error : "Couldn't load this test." });
          return;
        }
        setCached(url, d);
        setState({ url, data: d as TestData, error: null });
      })
      .catch((e) => {
        if (!ac.signal.aborted) setState({ url, data: null, error: e instanceof Error && e.message ? e.message : "Couldn't load this test." });
      });
    return () => ac.abort();
  }, [url]);

  const loading = Boolean(url) && (!state || state.url !== url);
  const d = state?.data ?? null;
  const ok: OkData | null = d?.state === "ok" ? d : null;
  const analysis = useMemo(() => (ok ? (ok.kind === "google" ? analyzeGoogle(ok, placement) : analyzeUploads(ok)) : null), [ok, placement]);
  const ga4Blocked = ok?.kind === "upload" && ok.ga4.state !== "ok";
  const sameTest = (t: SavedTest) =>
    keys !== null && t.items.length === keys.length && t.items.every((k, i) => k === keys[i]) && t.start === range.start && t.end === range.end;
  const saved = tests.find((t) => t.id === testId && sameTest(t)) ?? tests.find(sameTest) ?? null;

  const currency = analysis?.currency ?? null;
  const money = (n: number) => formatMoney(n, currency);
  const format = (m: MetricResult, v: number) => (m.exposure === "spend" ? money(v) : pct(v));
  const words: Words | null = analysis
    ? {
        nameOf: (key) => nameOfIndex(analysis.arms.find((a) => a.key === key)?.index ?? 0),
        volume: analysis.volumeWord,
        money: currency ? (n) => wholeMoney(n, currency) : undefined,
      }
    : null;

  function replaceUrl(next: { start: string; end: string | null }, id: string | null) {
    if (!keys) return;
    const q = testQuery({ items: keys, start: next.start, end: next.end, test: id ?? undefined });
    window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
  }

  function changeDates(v: DateValue) {
    const r = resolveRange(v, today);
    const next = { start: r.startDate, end: r.endDate > today ? today : r.endDate };
    setRange(next);
    replaceUrl(next, null);
  }

  function save(name: string, updating: boolean) {
    if (!keys || !analysis) return;
    const t: SavedTest = {
      id: crypto.randomUUID(),
      name: name.slice(0, MAX_TEST_NAME),
      items: keys,
      labels: keys.map((k) => analysis.arms.find((a) => a.key === k)?.name ?? ""),
      start: range.start,
      end: updating ? null : endDate,
      createdAt: new Date().toISOString(),
    };
    updateTests((list) => [t, ...list].slice(0, MAX_SAVED_TESTS));
    const next = { start: t.start, end: t.end };
    setRange(next);
    setTestId(t.id);
    replaceUrl(next, t.id);
    setSaving(false);
  }

  function exportCsv() {
    if (!analysis) return;
    const r = analysis.result;
    const rows: Record<string, string>[] = [];
    for (const m of r.metrics) {
      for (const a of m.arms) {
        const arm = analysis.arms.find((x) => x.key === a.key)!;
        rows.push({
          Image: TEST_LETTERS[arm.index],
          Name: arm.name,
          Metric: m.label,
          Value: a.value === null ? "" : format(m, a.value),
          "95% low": a.low === null ? "" : format(m, a.low),
          "95% high": a.high === null ? "" : format(m, a.high),
          Results: countsText(m, a, money),
          Verdict: armVerdict(m, a.key),
          From: r.window?.start ?? "",
          To: r.window?.end ?? "",
        });
      }
    }
    downloadCsv(`impact-test_${r.window?.start ?? range.start}_${r.window?.end ?? endDate}.csv`, rows);
  }

  let body: React.ReactNode;
  if (!keys) {
    body = (
      <Card title="This test link isn't complete" description={"error" in parsed ? parsed.error : undefined}>
        <Link href={to("/media")} className={primaryButton}>
          Go to the Media Library
        </Link>
      </Card>
    );
  } else if (state?.error && !d) {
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
      <Card title="The Media Library isn't set up yet" description="The database is missing the Media Library tables.">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/{d.migration} in Supabase.</p>
      </Card>
    );
  } else if (analysis && words && ok) {
    body = (
      <Results
        data={ok}
        analysis={analysis}
        words={words}
        format={format}
        money={money}
        chartId={chartId}
        onChart={setChartId}
        loading={loading}
        ga4Blocked={ga4Blocked}
        ga4Href={me && atLeast(me.role, "admin") ? to("/integrations/google-analytics") : null}
      />
    );
  }

  const canExport = Boolean(analysis && analysis.result.state === "ok" && !ga4Blocked);
  return (
    <>
      <Header
        title={saved?.name ?? "Impact test"}
        subtitle={saved ? `Saved test · ${datesText(saved)}` : "Compare images that ran over the same dates"}
        onExport={canExport ? exportCsv : undefined}
        actions={
          ok?.canEdit && analysis ? (
            saved ? (
              <span className="inline-flex items-center gap-1 px-2 text-sm font-medium text-green-700">
                <Check size={16} aria-hidden /> Saved
              </span>
            ) : (
              <button type="button" onClick={() => setSaving(true)} className={primaryButton}>
                <FlaskConical size={16} aria-hidden /> Save test
              </button>
            )
          ) : undefined
        }
      />
      <main className="flex-1 px-4 py-6 sm:px-6" inert={saving}>
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <BackLink href={to("/media/test")}>Impact tests</BackLink>
          {analysis && analysis.placements.length > 0 && (
            <select
              value={analysis.placement}
              onChange={(e) => setPlacement(e.target.value as Placement | "")}
              className={`${selectClass} sm:ml-3`}
              aria-label="Placement"
            >
              <option value="">All placements</option>
              {analysis.placements.map((p) => (
                <option key={p} value={p}>
                  {PLACEMENT_LABEL[p]} only
                </option>
              ))}
            </select>
          )}
          <div className="ml-auto flex items-center gap-2">
            {loading && d && <Loader2 size={16} className="animate-spin text-zinc-400" />}
            <DateRangePicker
              value={{ preset: "custom", includeToday: false, custom: { startDate: range.start, endDate } }}
              today={today}
              onChange={changeDates}
            />
          </div>
        </div>
        {body}
      </main>
      {saving && analysis && (
        <SaveDialog
          names={analysis.arms.map((a) => a.name)}
          start={range.start}
          end={endDate}
          full={tests.length >= MAX_SAVED_TESTS}
          onClose={() => setSaving(false)}
          onSave={save}
        />
      )}
    </>
  );
}

// ---------- Results ----------

const STATUS_INFO: Record<MetricStatus, { label: string; tone: string; Icon: typeof Trophy }> = {
  winner: { label: "Winner", tone: "bg-green-50 text-green-800 ring-green-200", Icon: Trophy },
  keep_testing: { label: "Keep testing", tone: "bg-amber-50 text-amber-800 ring-amber-200", Icon: Hourglass },
  not_enough: { label: "Not enough data", tone: "bg-amber-50 text-amber-800 ring-amber-200", Icon: Hourglass },
  too_close: { label: "Too close to call", tone: "bg-zinc-100 text-zinc-700 ring-zinc-200", Icon: Equal },
  no_data: { label: "No data", tone: "bg-zinc-100 text-zinc-600 ring-zinc-200", Icon: Info },
};

const VERDICT_STYLE: Record<Verdict["tone"], { box: string; icon: string; Icon: typeof Trophy }> = {
  win: { box: "border-green-200 bg-green-50", icon: "text-green-700", Icon: Trophy },
  mixed: { box: "border-sky-200 bg-sky-50", icon: "text-sky-700", Icon: Scale },
  wait: { box: "border-amber-200 bg-amber-50", icon: "text-amber-700", Icon: Hourglass },
  even: { box: "border-zinc-200 bg-zinc-50", icon: "text-zinc-600", Icon: Equal },
  none: { box: "border-zinc-200 bg-white", icon: "text-zinc-500", Icon: Info },
};

// One image's standing on one metric, for the table rows and the export.
function armVerdict(m: MetricResult, key: string): string {
  if (m.status === "winner") return key === m.leader ? "Winner" : "Behind the winner";
  if (key === m.leader && m.status === "keep_testing") return "Ahead, not clear yet";
  if (m.behind.includes(key)) return "Clearly behind";
  return STATUS_INFO[m.status].label;
}

// "200 clicks / 10,000 impressions", "$1,000.00 spend / 50 conversions".
function countsText(m: MetricResult, a: ArmStat, money: (n: number) => string): string {
  if (m.exposure === "spend") return `${money(a.den)} spend / ${decimals(a.num)} ${m.events}`;
  return `${decimals(a.num)} ${m.events} / ${count(a.den)} ${m.exposure}`;
}

function Results({
  data,
  analysis,
  words,
  format,
  money,
  chartId,
  onChart,
  loading,
  ga4Blocked,
  ga4Href,
}: {
  data: OkData;
  analysis: Analysis;
  words: Words;
  format: (m: MetricResult, v: number) => string;
  money: (n: number) => string;
  chartId: string | null;
  onChart: (id: string) => void;
  loading: boolean;
  ga4Blocked: boolean;
  ga4Href: string | null;
}) {
  const { result } = analysis;
  const verdict = summarize(result, words);
  const missing = analysis.arms.filter((a) => !a.found);
  const idle = result.state === "ok" ? result.idle : [];
  const winners = result.metrics.filter((m) => m.status === "winner");
  const winner = winners.length && new Set(winners.map((m) => m.leader)).size === 1 ? winners[0].leader : null;
  const w = result.window;
  let note: string | null = null;
  if (w) {
    const all = result.compared.length === 2 ? "both images" : `all ${result.compared.length} images`;
    note = `Compares ${formatDay(w.start)} to ${formatDay(w.end)} (${w.days} ${w.days === 1 ? "day" : "days"}), the days ${all} ran.`;
    if (idle.length) {
      note += ` ${listText(idle.map(words.nameOf))} had no ${analysis.volumeWord} in these dates, so ${idle.length === 1 ? "it's" : "they're"} left out.`;
    }
  }
  const missingNames = listText(missing.map((a) => nameOfIndex(a.index)));
  const late = data.kind === "google" && data.dataStart && data.dataStart > data.startDate ? data.dataStart : null;

  return (
    <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      {missing.length > 0 && (
        <Notice>
          {data.kind === "google"
            ? `${missingNames} ${missing.length === 1 ? "isn't" : "aren't"} in this client's Google Ads accounts any more (removed from Google Ads, or the account was unlinked), so ${missing.length === 1 ? "it's" : "they're"} left out.`
            : `${missingNames} ${missing.length === 1 ? "was" : "were"} deleted from the Media Library, so ${missing.length === 1 ? "it's" : "they're"} left out.`}
        </Notice>
      )}
      {data.kind === "upload" && data.ga4.state !== "ok" && (
        <Notice>
          {data.ga4.state === "not_connected"
            ? "Connect Google Analytics to compare uploaded images."
            : data.ga4.state === "no_property"
              ? "Pick a GA4 property for this client to compare uploaded images."
              : `GA4 results couldn't load: ${data.ga4.message ?? "the report failed."}`}{" "}
          {data.ga4.state !== "error" && ga4Href && (
            <Link href={ga4Href} className="font-medium underline">
              Google Analytics setup
            </Link>
          )}
        </Notice>
      )}
      {!ga4Blocked && <VerdictBanner verdict={verdict} note={note} />}
      {!ga4Blocked && analysis.warnings.length > 0 && (
        <ul className="space-y-1 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {analysis.warnings.map((text) => (
            <li key={text} className="flex items-start gap-2">
              <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      )}
      {late && (
        <p className="text-sm text-zinc-500">
          Google Ads image results start {formatDay(late)}: the first image sync goes back 90 days and the app keeps 120 days.
        </p>
      )}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Images in this test">
        {analysis.arms.map((a) => (
          <ImageTile key={a.key} arm={a} winner={a.key === winner} compared={result.compared.includes(a.key)} windowed={Boolean(w)} volumeWord={analysis.volumeWord} />
        ))}
      </ul>

      {!ga4Blocked && result.state === "ok" && (
        <>
          {/* Two or three cards side by side when there's room for them. */}
          <div className="grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(340px,1fr))]">
            {result.metrics.map((m) => (
              <MetricCard key={m.id} m={m} arms={analysis.arms} words={words} format={format} money={money} />
            ))}
          </div>
          {w && w.days >= 2 && <TrendCard analysis={analysis} metrics={result.metrics} chartId={chartId} onChart={onChart} format={format} currency={analysis.currency} />}
        </>
      )}

      <HowItWorks google={data.kind === "google"} />
    </div>
  );
}

function VerdictBanner({ verdict, note }: { verdict: Verdict; note: string | null }) {
  const s = VERDICT_STYLE[verdict.tone];
  return (
    <section className={`rounded-xl border p-5 ${s.box}`} aria-live="polite">
      <div className="flex items-start gap-3">
        <s.Icon size={22} className={`mt-0.5 shrink-0 ${s.icon}`} aria-hidden />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-zinc-900">{verdict.title}</h2>
          <p className="mt-1 text-sm text-zinc-700">{verdict.detail}</p>
          {note && <p className="mt-2 text-xs text-zinc-500">{note}</p>}
        </div>
      </div>
    </section>
  );
}

// An image's letter: a dot in its series color and the letter in text ink.
function LetterTag({ index }: { index: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-zinc-800">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: SERIES[index] }} aria-hidden />
      {TEST_LETTERS[index]}
    </span>
  );
}

function ImageTile({
  arm,
  winner,
  compared,
  windowed,
  volumeWord,
}: {
  arm: ArmView;
  winner: boolean;
  compared: boolean;
  windowed: boolean;
  volumeWord: string;
}) {
  const line = !arm.found
    ? "Not found, left out"
    : compared
      ? `${count(arm.volume)} ${volumeWord} ${windowed ? "on the compared days" : "in these dates"}`
      : `No ${volumeWord} in these dates`;
  return (
    <li
      className={`flex gap-3 rounded-xl border bg-white p-3 shadow-sm ${winner ? "border-green-300 ring-1 ring-green-200" : "border-zinc-200"} ${arm.found ? "" : "opacity-60"}`}
    >
      <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-zinc-50 ring-1 ring-zinc-200">
        <Picture src={arm.thumb} alt={arm.name} sizes="64px" google={arm.google} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <LetterTag index={arm.index} />
          {winner && (
            <span className="inline-flex items-center gap-1 rounded bg-green-50 px-1.5 py-0.5 text-[11px] font-medium text-green-800">
              <Trophy size={12} aria-hidden /> Winner
            </span>
          )}
          {arm.status && <StatusChip status={arm.status} />}
        </div>
        <p className="mt-1 truncate text-sm font-medium text-zinc-900" title={arm.name}>
          {arm.name}
        </p>
        {arm.where && (
          <p className="truncate text-xs text-zinc-500" title={arm.where}>
            {arm.where}
          </p>
        )}
        <p className="mt-0.5 text-xs tabular-nums text-zinc-600">{line}</p>
      </div>
    </li>
  );
}

// A shared scale for one metric's ranges, padded a little.
function scaleOf(arms: ArmStat[]): { lo: number; hi: number } | null {
  const vs = arms.flatMap((a) => [a.low, a.high, a.value]).filter((v): v is number => v !== null && Number.isFinite(v));
  if (!vs.length) return null;
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.1 || 1;
  return { lo: Math.max(0, lo - pad), hi: hi + pad };
}

function rangeText(a: ArmStat, fmt: (v: number) => string): string {
  if (a.low === null && a.high === null) return "No range yet";
  if (a.high === null) return `95% range: ${fmt(a.low!)} or more`;
  if (a.low === null) return `95% range: up to ${fmt(a.high)}`;
  return `95% range: ${fmt(a.low)} to ${fmt(a.high)}`;
}

function MetricCard({
  m,
  arms,
  words,
  format,
  money,
}: {
  m: MetricResult;
  arms: ArmView[];
  words: Words;
  format: (m: MetricResult, v: number) => string;
  money: (n: number) => string;
}) {
  const info = STATUS_INFO[m.status];
  const scale = scaleOf(m.arms);
  const fmt = (v: number) => format(m, v);
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm" aria-labelledby={`metric-${m.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`metric-${m.id}`} className="text-sm font-semibold text-zinc-900">
          {m.label}
          {m.inverse && <span className="font-normal text-zinc-500"> (lower is better)</span>}
        </h3>
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${info.tone}`}>
          <info.Icon size={12} aria-hidden /> {info.label}
        </span>
      </div>
      <p className="mt-2 text-sm text-zinc-600">{metricVerdict(m, words)}</p>
      <ul className="mt-4 space-y-3">
        {m.arms.map((a) => {
          const arm = arms.find((x) => x.key === a.key)!;
          const tag =
            a.key === m.leader && m.status === "winner"
              ? { text: "Winner", tone: "bg-green-50 text-green-800" }
              : a.key === m.leader && m.status === "keep_testing"
                ? { text: "Ahead", tone: "bg-zinc-100 text-zinc-700" }
                : m.status !== "winner" && m.behind.includes(a.key)
                  ? { text: "Clearly behind", tone: "bg-zinc-100 text-zinc-600" }
                  : null;
          return (
            <li key={a.key}>
              <div className="flex items-center gap-2">
                <LetterTag index={arm.index} />
                <span className="min-w-0 flex-1 truncate text-xs text-zinc-500" title={arm.name}>
                  {arm.name}
                </span>
                {tag && <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${tag.tone}`}>{tag.text}</span>}
                <span className="shrink-0 text-sm font-semibold tabular-nums text-zinc-900">{a.value === null ? "-" : fmt(a.value)}</span>
              </div>
              <IntervalBar a={a} index={arm.index} scale={scale} />
              <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-[11px] tabular-nums text-zinc-500">
                <span>{rangeText(a, fmt)}</span>
                <span>{countsText(m, a, money)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      {m.dispersion >= 1.5 && (
        <p className="mt-3 text-xs text-zinc-500">
          Results swing more from day to day than chance alone explains, so the ranges are wider and a verdict takes longer.
        </p>
      )}
    </section>
  );
}

// The 95% range as a thin line in the image's color, with the value as a dot.
function IntervalBar({ a, index, scale }: { a: ArmStat; index: number; scale: { lo: number; hi: number } | null }) {
  if (!scale) return <div className="mt-1.5 h-3" />;
  const x = (v: number) => Math.min(100, Math.max(0, ((v - scale.lo) / (scale.hi - scale.lo)) * 100));
  const color = SERIES[index];
  const from = a.low !== null ? x(a.low) : null;
  // No upper bound (no conversions yet): the range runs off the edge.
  const until = a.high !== null ? x(a.high) : from !== null ? 100 : null;
  return (
    <div className="relative mt-1.5 h-3" aria-hidden>
      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-zinc-100" />
      {from !== null && until !== null && (
        <div
          className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full"
          style={{ left: `${from}%`, width: `${Math.max(until - from, 0.5)}%`, background: color }}
        />
      )}
      {a.value !== null && (
        <div
          className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white"
          style={{ left: `${x(a.value)}%`, background: color }}
        />
      )}
    </div>
  );
}

// ---------- Trend ----------

const CHART_HEIGHT = 260;
const CHART_TOP = 16;
// The plot area: the chart less its top margin and the 30px date axis.
const PLOT_HEIGHT = CHART_HEIGHT - CHART_TOP - 30;
const LABEL_GAP = 13;

// Pixel offsets that keep the end labels at least LABEL_GAP apart when lines
// end close together, and the lowest one inside the chart.
function labelOffsets(values: (number | null)[], domain: [number, number]): number[] {
  const span = domain[1] - domain[0] || 1;
  const order = values
    .flatMap((v, i) => (v === null ? [] : [{ i, y: (1 - (v - domain[0]) / span) * PLOT_HEIGHT }]))
    .sort((a, b) => a.y - b.y);
  const placed = order.map((o) => o.y);
  for (let k = 1; k < placed.length; k++) placed[k] = Math.max(placed[k], placed[k - 1] + LABEL_GAP);
  const bottom = PLOT_HEIGHT + 4;
  if (placed.length && placed[placed.length - 1] > bottom) {
    placed[placed.length - 1] = bottom;
    for (let k = placed.length - 2; k >= 0; k--) placed[k] = Math.min(placed[k], placed[k + 1] - LABEL_GAP);
  }
  const out = values.map(() => 0);
  order.forEach((o, k) => (out[o.i] = placed[k] - o.y));
  return out;
}

function TrendCard({
  analysis,
  metrics,
  chartId,
  onChart,
  format,
  currency,
}: {
  analysis: Analysis;
  metrics: MetricResult[];
  chartId: string | null;
  onChart: (id: string) => void;
  format: (m: MetricResult, v: number) => string;
  currency: string | null;
}) {
  const metric = metrics.find((m) => m.id === chartId) ?? metrics.find((m) => m.status !== "no_data") ?? metrics[0];
  const { keys, rows } = useMemo(() => analysis.trend(metric.id), [analysis, metric.id]);
  const series = keys.map((key) => ({ key, index: analysis.arms.find((a) => a.key === key)?.index ?? 0 }));
  const fmt = (v: number) => format(metric, v);
  const axis = (v: number) => (metric.exposure === "spend" ? formatMoney(v, currency, "axis") : axisPct(v));
  const values = rows.flatMap((r) => r.values).filter((v): v is number => v !== null && Number.isFinite(v));
  const labels = series.length <= 4;

  let chart: React.ReactNode;
  if (!values.length) {
    chart = <p className="py-12 text-center text-sm text-zinc-400">No {metric.events} yet to chart.</p>;
  } else {
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 0.01;
    const domain: [number, number] = [Math.max(0, lo - pad), hi + pad];
    const data = rows.map((r) => {
      const row: Record<string, string | number | null> = { date: r.date };
      series.forEach((s, i) => (row[`s${s.index}`] = r.values[i]));
      return row;
    });
    // Each line's last value, for its end label.
    const ends = series.map((_, i) => {
      for (let j = rows.length - 1; j >= 0; j--) {
        const v = rows[j].values[i];
        if (v !== null && Number.isFinite(v)) return { at: j, v };
      }
      return null;
    });
    const offsets = labelOffsets(
      ends.map((e) => e?.v ?? null),
      domain
    );
    chart = (
      <div className="h-[260px] w-full">
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <LineChart data={data} margin={{ top: CHART_TOP, right: labels ? 24 : 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#f1f5f4" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={(v) => shortDay(String(v))}
              tick={{ fontSize: 11, fill: "#71717a" }}
              tickLine={false}
              axisLine={{ stroke: "#e4e4e7" }}
              minTickGap={24}
            />
            <YAxis domain={domain} tickFormatter={axis} tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={false} width={56} />
            <Tooltip
              cursor={{ stroke: "#a1a1aa", strokeWidth: 1 }}
              isAnimationActive={false}
              content={(p) => <TrendTooltip active={p.active} label={p.label} row={p.payload?.[0]?.payload} series={series} fmt={fmt} />}
            />
            {series.map((s, i) => {
              const end = ends[i];
              return (
                <Line
                  key={s.key}
                  dataKey={`s${s.index}`}
                  name={nameOfIndex(s.index)}
                  stroke={SERIES[s.index]}
                  strokeWidth={2}
                  connectNulls
                  isAnimationActive={false}
                  activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }}
                  dot={(p: { cx?: number; cy?: number; index: number }) =>
                    end && p.index === end.at && p.cx !== undefined && p.cy !== undefined ? (
                      <g key={p.index}>
                        <circle cx={p.cx} cy={p.cy} r={4} fill={SERIES[s.index]} stroke="#fff" strokeWidth={2} />
                        {labels && (
                          <text x={p.cx + 9} y={p.cy + offsets[i]} dy="0.35em" fontSize={11} fontWeight={600} fill="#3f3f46">
                            {TEST_LETTERS[s.index]}
                          </text>
                        )}
                      </g>
                    ) : (
                      <g key={p.index} />
                    )
                  }
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <Card title="How the gap developed" description={`Each image's ${metric.label.toLowerCase()} from the first compared day to each day. Early days swing; the lines settle as results come in.`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Metric">
          {metrics.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={m.id === metric.id}
              onClick={() => onChart(m.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${m.id === metric.id ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-600" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full" style={{ background: SERIES[s.index] }} aria-hidden />
              {nameOfIndex(s.index)}
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-4">{chart}</div>
    </Card>
  );
}

function TrendTooltip({
  active,
  label,
  row,
  series,
  fmt,
}: {
  active?: boolean;
  label?: string | number;
  row?: Record<string, unknown>;
  series: { key: string; index: number }[];
  fmt: (v: number) => string;
}) {
  if (!active || !row) return null;
  return (
    <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1.5 font-medium text-zinc-700">Up to {formatDay(String(label))}</p>
      <ul className="space-y-1">
        {series.map((s) => {
          const v = row[`s${s.index}`];
          return (
            <li key={s.key} className="flex items-center gap-2">
              <span className="h-0.5 w-3.5 rounded-full" style={{ background: SERIES[s.index] }} aria-hidden />
              <span className="text-zinc-500">{nameOfIndex(s.index)}</span>
              <span className="ml-auto pl-4 font-semibold tabular-nums text-zinc-900">{typeof v === "number" ? fmt(v) : "-"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function HowItWorks({ google }: { google: boolean }) {
  return (
    <details className="rounded-xl border border-zinc-200 bg-white px-5 py-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-semibold text-zinc-900">How this test works</summary>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-zinc-600">
        <li>Only the days every image ran are compared, so weekends, seasons and offers affect each one the same way.</li>
        <li>{`A verdict needs the images to run together for at least ${MIN_DAYS} days, with enough results for each one.`}</li>
        <li>
          {
            "A winner is named only when it beats every other image with 95% confidence. With 3 or more images every pair is checked at once, so a lucky gap isn't called a win, and day-to-day swings beyond chance widen the ranges."
          }
        </li>
        <li>{`"Keep testing" estimates assume the images keep getting traffic at the same pace.`}</li>
        {google ? (
          <li>
            {
              "Google Ads decides where and how often each image shows, so this isn't a randomized split: part of a gap can come from where an image ran. Pick one placement to compare like with like."
            }
          </li>
        ) : (
          <li>
            {
              "Uploads are measured by GA4 sessions from links tagged with each image's utm_content, after the client's bot filter. Key events count every key event in those sessions."
            }
          </li>
        )}
      </ul>
    </details>
  );
}

// ---------- Save ----------

function SaveDialog({
  names,
  start,
  end,
  full,
  onClose,
  onSave,
}: {
  names: string[];
  start: string;
  end: string;
  full: boolean;
  onClose: () => void;
  onSave: (name: string, updating: boolean) => void;
}) {
  const [name, setName] = useState(() => suggestTestName(names));
  const [updating, setUpdating] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = name.trim();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const option = (on: boolean) =>
    `flex cursor-pointer items-start gap-2 rounded-md border p-3 ${on ? "border-green-500 bg-green-50/50" : "border-zinc-200 hover:bg-zinc-50"}`;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-test-title"
        className="w-full max-w-md rounded-t-xl bg-white p-5 shadow-xl sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed && !full) onSave(trimmed, updating);
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <h2 id="save-test-title" className="text-base font-semibold text-zinc-900">
              Save this test
            </h2>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
              <X size={18} />
            </button>
          </div>
          <label className="mt-4 block">
            <span className={labelClass}>Name</span>
            <input ref={inputRef} value={name} maxLength={MAX_TEST_NAME} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </label>
          <fieldset className="mt-4 space-y-2">
            <legend className={labelClass}>Dates</legend>
            <label className={option(updating)}>
              <input type="radio" name="test-dates" checked={updating} onChange={() => setUpdating(true)} className="mt-0.5 accent-green-600" />
              <span>
                <span className="block text-sm font-medium text-zinc-900">Keep updating</span>
                <span className="block text-xs text-zinc-500">From {formatDay(start)} to the latest day, so the verdict updates as results come in.</span>
              </span>
            </label>
            <label className={option(!updating)}>
              <input type="radio" name="test-dates" checked={!updating} onChange={() => setUpdating(false)} className="mt-0.5 accent-green-600" />
              <span>
                <span className="block text-sm font-medium text-zinc-900">Only these dates</span>
                <span className="block text-xs text-zinc-500">
                  {formatDay(start)} to {formatDay(end)}
                </span>
              </span>
            </label>
          </fieldset>
          <p className="mt-3 text-xs text-zinc-500">Saved tests are shared with everyone on the team who can see this client.</p>
          {full && (
            <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {`There are already ${MAX_SAVED_TESTS} saved tests. Delete one on the Impact tests page to save another.`}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} className={secondaryButton}>
              Cancel
            </button>
            <button type="submit" disabled={!trimmed || full} className={primaryButton}>
              Save test
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
