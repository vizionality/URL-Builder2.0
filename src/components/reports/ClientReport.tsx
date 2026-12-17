"use client";

// The Reports page (/c/<slug>/reports): a client's month of results (GA4 with
// the client's bot filter, the month's goals, Search Console, Google Ads from
// the synced rows, and the posts that went out) against the month before and
// the same month a year earlier, under a summary Claude or a person writes.
// The numbers are computed on read (GET /api/reports); only the summary is
// saved. `?month=YYYY-MM` opens a month. A month can be shown in the client's
// portal links (ReportShare), whose reports tab reuses this body
// (PortalReportContext). The page prints as the copy to send the client: no
// app chrome or controls, and the client's wording where the screen has the
// agency's (ForAudience).
import { MoveUp, Stars, areaLabel } from "@/components/dashboard/LocalRankings";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, Printer } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { Notice } from "@/components/dashboard/GoogleAdsReport";
import { GoalLines } from "@/components/goals/GoalLines";
import { goalsFootnote } from "@/components/goals/GoalsCard";
import { ReportShare } from "@/components/reports/ReportShare";
import { ReportSummary } from "@/components/reports/ReportSummary";
import { api, useClientPath, useClientSlug } from "@/lib/client-scope";
import {
  clientIssue,
  dayByDay,
  defaultReportMonth,
  ga4Scores,
  printTitle,
  reportCsv,
  reportMonths,
  reportPeriods,
  reportTitle,
  type DayMetric,
  type DayPoint,
  type GscRowView,
  type MonthlyReport,
  type ReportLocal,
  type ReportAds,
  type ReportAdsCampaign,
  type ReportMeta,
  type ReportMetaCampaign,
  type ReportGa4,
  type ReportGsc,
  type ReportPeriods,
  type ReportPost,
  type ReportPosts,
  type ReportSource,
  type SourceIssue,
  type TableRow,
} from "@/lib/client-report";
import { downloadCsv } from "@/lib/csv";
import { localToday } from "@/lib/dates";
import { formatDay, formatPeriod } from "@/lib/explain";
import { addMonths, clientGoalNote, dayLabel, monthLabel, type GoalsView } from "@/lib/goals";
import { channelLabel, deriveMetrics, formatMoney, statusLabel } from "@/lib/google-ads-report";
import { deriveMeta, objectiveLabel } from "@/lib/meta-report";
import type { ReportDonations } from "@/lib/donation-report";
import type { ReportForms } from "@/lib/form-report";
import { pagePath, siteLabel } from "@/lib/gsc-report";
import { compact } from "@/lib/report";
import { dropCached, getCached, setCached } from "@/lib/response-cache";
import { networkName, postTitle } from "@/lib/social-report";
import { hasRole, useMe } from "@/lib/use-me";
import { usePrintTitle } from "@/lib/use-print-title";

const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const arrowButton = "rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-600 hover:bg-zinc-50 disabled:opacity-40";
const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";
// Names are cut short on screen (the whole name on hover) and wrap in print.
const nameCell = "max-w-[240px] py-2 pr-3 text-sm text-zinc-700 print:max-w-none";
const nameText = "block truncate print:whitespace-normal print:wrap-anywhere";
const tableWrap = "overflow-x-auto print:overflow-visible";
const emptyText = "py-8 text-center text-sm text-zinc-400";
// This month in the app's green; the month before in gray, dashed.
const CURRENT = "#12b795";
const PREVIOUS = "#a1a1aa";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ints = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const decimals = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const fmtInt = (n: number) => ints.format(n);
const fmtDec = (n: number) => decimals.format(n);
const fmtPct = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
const plural = (n: number, one: string, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;

// ---------- Who reads it ----------

// True in a portal link: the client's view, without the agency's setup links,
// notes about the app or links into it.
export const PortalReportContext = createContext(false);

// The agency's wording on the Reports page's screen; the client's in a portal
// link and wherever the report prints (the printed copy is the one sent).
// Inline text only.
function ForAudience({ agency, client }: { agency: React.ReactNode; client: React.ReactNode }) {
  const portal = useContext(PortalReportContext);
  if (portal) return <>{client}</>;
  return (
    <>
      <span className="print:hidden">{agency}</span>
      <span className="hidden print:inline">{client}</span>
    </>
  );
}

// For the agency only: on the Reports page's screen, never in print or a portal link.
function AgencyOnly({ children }: { children: React.ReactNode }) {
  const portal = useContext(PortalReportContext);
  return portal ? null : <div className="print:hidden">{children}</div>;
}

// ---------- Changes against the month before and a year earlier ----------

// Which way is good: up (sessions), down (cost per conversion, search
// position) or neither (spend).
type Better = "up" | "down" | "none";
// A percent change for counts, percentage points for rates, a plain
// difference for positions; "new" when it was 0 then; null without data then.
type Change = { value: number; suffix: string } | "new" | null;

function change(now: number | null, before: number | null, kind: "count" | "rate" | "difference"): Change {
  if (now == null || before == null) return null;
  if (kind === "rate") return { value: (now - before) * 100, suffix: " pts" };
  if (kind === "difference") return { value: now - before, suffix: "" };
  if (before === 0) return now === 0 ? { value: 0, suffix: "%" } : "new";
  return { value: ((now - before) / before) * 100, suffix: "%" };
}

function tone(direction: number, better: Better): string {
  if (direction === 0 || better === "none") return "text-zinc-500";
  return direction > 0 === (better === "up") ? "text-green-600" : "text-red-600";
}

// "Oct" and "Nov 2025" (the month before has its year when it's another year).
type Labels = { previous: string; lastYear: string };

function labelsFor(month: string): Labels {
  const short = (m: string, year: boolean) => `${MONTH_SHORT[Number(m.slice(5, 7)) - 1]}${year ? ` ${m.slice(0, 4)}` : ""}`;
  const previous = addMonths(month, -1);
  return { previous: short(previous, previous.slice(0, 4) !== month.slice(0, 4)), lastYear: short(addMonths(month, -12), true) };
}

// A source whose numbers stop before the report's last day compares as many
// days of the month before and a year earlier (`periodsThrough`).
function sameDaysText(p: ReportPeriods): string {
  return `the same days of ${monthLabel(addMonths(p.month, -1))} and ${monthLabel(addMonths(p.month, -12))}`;
}

function comparedText(p: ReportPeriods): string {
  const before = monthLabel(addMonths(p.month, -1));
  const lastYear = monthLabel(addMonths(p.month, -12));
  return p.partial
    ? `${formatPeriod(p.current)}, compared with the same days of ${before} and ${lastYear}.`
    : `Compared with ${before} and ${lastYear}.`;
}

function ChangeLine({ c, vs, better }: { c: Change; vs: string; better: Better }) {
  if (c === null) return <p className="mt-1 text-xs text-zinc-400">No data for {vs}</p>;
  if (c === "new") return <p className={`mt-1 text-xs ${tone(1, better)}`}>{`Up from 0 in ${vs}`}</p>;
  // Direction and color follow the number shown, so a change that rounds to 0.0 has neither.
  const shown = Math.round(c.value * 10) / 10;
  const arrow = shown > 0 ? "▲ " : shown < 0 ? "▼ " : "";
  return <p className={`mt-1 text-xs ${tone(shown, better)}`}>{`${arrow}${Math.abs(shown).toFixed(1)}${c.suffix} vs ${vs}`}</p>;
}

// A table's change column: whole percents.
function ChangeCell({ now, before, better = "up" }: { now: number; before: number | null; better?: Better }) {
  const c = change(now, before, "count");
  if (c === null) {
    return (
      <span className="text-zinc-300" title="Not among the month before's rows, so its change isn't known.">
        -
      </span>
    );
  }
  if (c === "new") return <span className={tone(1, better)}>New</span>;
  const shown = Math.round(c.value);
  if (shown === 0) return <span className="text-zinc-400">{now === 0 ? "-" : "0%"}</span>;
  return <span className={tone(shown, better)}>{`${shown > 0 ? "▲" : "▼"} ${Math.abs(shown) > 999 ? ">999" : Math.abs(shown)}%`}</span>;
}

type TileData = { label: string; hint?: string; value: string; previous: Change; lastYear: Change; better?: Better };

// Column counts that keep a row of tiles even (Tailwind needs whole class names).
const TILE_COLUMNS: Record<number, string> = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-3" };

function Tiles({ tiles, labels }: { tiles: TileData[]; labels: Labels }) {
  return (
    <div className={`grid grid-cols-2 gap-4 sm:grid-cols-3 print:break-inside-avoid ${TILE_COLUMNS[tiles.length] ?? "lg:grid-cols-4"}`}>
      {tiles.map((t) => (
        <div key={t.label} className="break-inside-avoid rounded-xl border border-zinc-200 bg-white p-4 shadow-sm" title={t.hint}>
          <p className="text-xs text-zinc-500">{t.label}</p>
          <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900">{t.value}</p>
          <ChangeLine c={t.previous} vs={labels.previous} better={t.better ?? "up"} />
          <ChangeLine c={t.lastYear} vs={labels.lastYear} better={t.better ?? "up"} />
        </div>
      ))}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      {/* In print a heading and its note move to the next page with what follows, never alone at the bottom. */}
      <div className="print:break-inside-avoid print:break-after-avoid">
        <h2 className="text-lg font-semibold text-zinc-900">{title}</h2>
        {note && <p className="mt-0.5 text-sm text-zinc-500">{note}</p>}
      </div>
      {children}
    </section>
  );
}

// Sources the client hasn't set up: listed once at the end instead of as
// empty sections. Admins fix them on the Integrations page.
const SETUP_STATES: string[] = ["not_connected", "no_property", "no_site", "no_accounts"];
const notSetUp = (s: { state: string }) => SETUP_STATES.includes(s.state);

// A source that failed (rather than one not set up) is worth asking again, so
// a report with one isn't kept in the browser's cache.
function anyFailed(r: MonthlyReport): boolean {
  return [r.ga4, r.gsc, r.ads, r.meta, r.donations, r.forms].some((s) => s?.state === "error") || r.posts.content === "error";
}

// "... Try again." messages get a Try again button in place of those words.
const TRY_AGAIN = /\s*Try again(?: shortly| later)?\.$/;

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" onClick={onRetry} className="font-medium underline">
      Try again
    </button>
  );
}

function IssueNotice({ source, issue, href, isAdmin, onRetry }: { source: ReportSource; issue: SourceIssue; href: string; isAdmin: boolean; onRetry: () => void }) {
  const to = useClientPath();
  const portal = useContext(PortalReportContext);
  // Waiting on Google Ads' sync: its setup page shows how far it got.
  const fixable = !portal && isAdmin && (notSetUp(issue) || (issue.state === "waiting" && (source === "ads" || source === "meta")) || /reconnect/i.test(issue.message));
  const retry = issue.state === "error" && (portal || /try again/i.test(issue.message));
  return (
    <Notice>
      <ForAudience
        agency={retry ? issue.message.replace(TRY_AGAIN, "") : issue.message}
        client={clientIssue(source, issue).message.replace(TRY_AGAIN, "")}
      />
      {fixable && (
        <span className="print:hidden">
          {" "}
          <Link href={to(href)} className="font-medium underline">
            Open setup
          </Link>
        </span>
      )}
      {retry && (
        <span className="print:hidden">
          {" "}
          <RetryButton onRetry={onRetry} />
        </span>
      )}
    </Notice>
  );
}

// ---------- Loading a month ----------

type Loaded<T> = { url: string; data: T | null; error: string | null };

// A month's report from `url` (null: not yet). The browser keeps it for 5
// minutes, unless a source failed. retry asks again, showing the loading
// state meanwhile.
export function useReportData<T extends MonthlyReport>(url: string | null): { data: T | null; error: string | null; retry: () => void } {
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<Loaded<T> | null>(null);

  useEffect(() => {
    if (!url) return;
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
          setState({ url, data: null, error: typeof d.error === "string" ? d.error : "Couldn't load the report. Try again." });
          return;
        }
        if (!anyFailed(d as T)) setCached(url, d);
        setState({ url, data: d as T, error: null });
      })
      .catch((e) => {
        if (!ac.signal.aborted) setState({ url, data: null, error: e instanceof Error && e.message ? e.message : "Couldn't load the report." });
      });
    return () => ac.abort();
  }, [url, reload]);

  const retry = useCallback(() => {
    if (url) dropCached(url);
    setState(null);
    setReload((n) => n + 1);
  }, [url]);

  const current = state && state.url === url ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? null, retry };
}

export function ReportError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      <button type="button" onClick={onRetry} className={`${arrowButton} px-3 text-sm font-medium print:hidden`}>
        Try again
      </button>
    </div>
  );
}

export function ReportLoading() {
  return (
    <div className="flex items-center gap-2 py-10 text-zinc-400">
      <Loader2 size={18} className="animate-spin" />
      <span className="text-sm">Gathering the month&apos;s numbers…</span>
    </div>
  );
}

// ---------- Page ----------

export function ClientReport() {
  const me = useMe();
  const slug = useClientSlug();
  const [today] = useState(localToday);
  const months = useMemo(() => reportMonths(today), [today]);
  // Null until the link's month is read (after hydration).
  const [month, setMonth] = useState<string | null>(null);
  const { data: d, error, retry } = useReportData<MonthlyReport>(month ? api(`/api/reports?month=${month}`) : null);
  usePrintTitle(d ? printTitle(d.client.name, d.periods) : null);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("month");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the link's month, read once in the browser
    setMonth(asked && months.includes(asked) ? asked : defaultReportMonth(today));
  }, [months, today]);

  function pick(m: string) {
    setMonth(m);
    const params = new URLSearchParams(window.location.search);
    params.set("month", m);
    window.history.replaceState(null, "", `?${params}`);
  }

  const periods = d?.periods ?? (month ? reportPeriods(month, today) : null);

  function exportCsv() {
    if (d) downloadCsv(`report_${slug || "client"}_${d.month}.csv`, reportCsv(d));
  }

  let body: React.ReactNode = null;
  if (error) body = <ReportError error={error} onRetry={retry} />;
  else if (!d) body = <ReportLoading />;
  else body = <ReportBody report={d} isAdmin={hasRole(me, "admin")} canBuild={hasRole(me, "analyst")} onRetry={retry} />;

  return (
    <>
      <div className="print:hidden">
        <Header
          title="Reports"
          subtitle="A client's month of results, with a summary to send them"
          actions={<PrintButton disabled={!d} />}
          onExport={d ? exportCsv : undefined}
        />
      </div>
      <main className="flex-1 px-4 py-6 sm:px-6 print:p-0">
        {!month || !periods ? (
          <div className="flex items-center gap-2 py-16 text-zinc-400">
            <Loader2 size={18} className="animate-spin" />
            <span className="text-sm">Loading…</span>
          </div>
        ) : (
          <div className="report-print mx-auto max-w-6xl space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <ReportHeading name={d?.client.name ?? ""} periods={periods} />
              <div className="print:hidden">
                <MonthPicker months={months} month={month} thisMonth={today.slice(0, 7)} onChange={pick} />
              </div>
            </div>
            <ReportShare key={slug} month={month} />
            <ReportSummary key={`${slug}:${month}`} month={month} reportEnd={d?.periods.current.end ?? null} />
            {body}
            {d && <PrintFooter today={today} />}
          </div>
        )}
      </main>
    </>
  );
}

// Prints the report: the browser's print dialog also saves it as a PDF.
export function PrintButton({ disabled }: { disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      disabled={disabled}
      className="inline-flex items-center gap-2 rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
    >
      <Printer size={15} aria-hidden />
      Print
    </button>
  );
}

// printOnlyName: the client's name only in print (a portal's own header names it on screen).
export function ReportHeading({ name, periods, printOnlyName = false }: { name: string; periods: ReportPeriods; printOnlyName?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="hidden text-xs font-medium uppercase tracking-wide text-zinc-400 print:block">Monthly report</p>
      <p className={`min-h-5 truncate text-sm font-medium text-green-700 ${printOnlyName ? "hidden print:block" : ""}`}>{name}</p>
      <h2 className="text-2xl font-semibold text-zinc-900">{reportTitle(periods)}</h2>
      <p className="mt-1 text-sm text-zinc-500">{comparedText(periods)}</p>
    </div>
  );
}

// The last line of a printed report.
export function PrintFooter({ today }: { today: string }) {
  return <p className="hidden border-t border-zinc-200 pt-3 text-xs text-zinc-500 print:block">{`Prepared on ${formatDay(today, true)}.`}</p>;
}

export function MonthPicker({ months, month, thisMonth, onChange }: { months: string[]; month: string; thisMonth: string; onChange: (m: string) => void }) {
  const i = months.indexOf(month);
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label="Month before"
        disabled={i < 0 || i >= months.length - 1}
        onClick={() => onChange(months[i + 1])}
        className={arrowButton}
      >
        <ChevronLeft size={16} />
      </button>
      <select value={month} onChange={(e) => onChange(e.target.value)} className={selectClass} aria-label="Month">
        {months.map((m) => (
          <option key={m} value={m}>
            {m === thisMonth ? `${monthLabel(m)} (so far)` : monthLabel(m)}
          </option>
        ))}
      </select>
      <button type="button" aria-label="Month after" disabled={i <= 0} onClick={() => onChange(months[i - 1])} className={arrowButton}>
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

// The report's sections. In the client's view (a portal link, or print),
// sources that aren't set up and an empty posts section are left out.
export function ReportBody({ report, isAdmin, canBuild, onRetry }: { report: MonthlyReport; isAdmin: boolean; canBuild: boolean; onRetry: () => void }) {
  const labels = labelsFor(report.month);
  const missing: { name: string; message: string }[] = [];
  if (report.gsc.state !== "ok" && notSetUp(report.gsc)) missing.push({ name: "Search Console", message: report.gsc.message });
  if (report.ads.state !== "ok" && notSetUp(report.ads)) missing.push({ name: "Google Ads", message: report.ads.message });
  if (report.meta && report.meta.state !== "ok" && notSetUp(report.meta)) missing.push({ name: "Meta Ads", message: report.meta.message });
  if (report.donations && report.donations.state !== "ok" && notSetUp(report.donations)) missing.push({ name: "Donations", message: report.donations.message });
  if (report.forms && report.forms.state !== "ok" && notSetUp(report.forms)) missing.push({ name: "Form submissions", message: report.forms.message });
  const ga4 = <Ga4Section ga4={report.ga4} periods={report.periods} labels={labels} isAdmin={isAdmin} onRetry={onRetry} />;
  const posts = <PostsSection posts={report.posts} periods={report.periods} canBuild={canBuild} onRetry={onRetry} />;
  const noPosts = !report.posts.posts.length && !report.posts.linksBuilt.count;
  return (
    <>
      {report.goals && report.goals.lines.length > 0 && <GoalsSection goals={report.goals} />}
      {notSetUp(report.ga4) ? <AgencyOnly>{ga4}</AgencyOnly> : ga4}
      {!notSetUp(report.gsc) && <GscSection gsc={report.gsc} periods={report.periods} labels={labels} isAdmin={isAdmin} onRetry={onRetry} />}
      {report.local && <LocalSection local={report.local} />}
      {!notSetUp(report.ads) && <AdsSection ads={report.ads} periods={report.periods} labels={labels} isAdmin={isAdmin} onRetry={onRetry} />}
      {report.meta && !notSetUp(report.meta) && <MetaSection meta={report.meta} periods={report.periods} labels={labels} isAdmin={isAdmin} onRetry={onRetry} />}
      {report.donations && !notSetUp(report.donations) && (
        <DonationsSection donations={report.donations} periods={report.periods} labels={labels} isAdmin={isAdmin} onRetry={onRetry} />
      )}
      {report.forms && !notSetUp(report.forms) && <FormsSection forms={report.forms} periods={report.periods} labels={labels} isAdmin={isAdmin} onRetry={onRetry} />}
      {noPosts ? <AgencyOnly>{posts}</AgencyOnly> : posts}
      {missing.length > 0 && (
        <AgencyOnly>
          <NotIncluded missing={missing} isAdmin={isAdmin} />
        </AgencyOnly>
      )}
    </>
  );
}

// ---------- Goals ----------

function GoalsSection({ goals }: { goals: GoalsView }) {
  return (
    <Section title="Goals">
      <Card>
        <GoalLines
          lines={goals.lines}
          month={goals.month}
          currency={goals.currency}
          variant="tile"
          note={(line, detail) => <ForAudience agency={detail} client={clientGoalNote(line)} />}
        />
        <p className="mt-3 text-xs text-zinc-500">{goalsFootnote(goals)}</p>
      </Card>
    </Section>
  );
}

// ---------- GA4 ----------

function ga4Tiles(g: ReportGa4): TileData[] {
  return ga4Scores(g.totals).map((s) => {
    const kind = s.format === "percent" ? "rate" : "count";
    return {
      label: s.label,
      hint: s.hint,
      value: s.value == null ? "-" : s.format === "percent" ? fmtPct(s.value) : s.format === "money" ? formatMoney(s.value, g.currency, "card") : fmtInt(s.value),
      previous: g.totals.previous ? change(s.value, s.previous, kind) : null,
      lastYear: g.totals.lastYear ? change(s.value, s.lastYear, kind) : null,
    };
  });
}

type SectionProps = { periods: ReportPeriods; labels: Labels; isAdmin: boolean; onRetry: () => void };

function Ga4Section({ ga4, periods, labels, isAdmin, onRetry }: SectionProps & { ga4: ReportGa4 | SourceIssue }) {
  if (ga4.state !== "ok") {
    return (
      <Section title="Website traffic" note="Google Analytics 4">
        <IssueNotice source="ga4" issue={ga4} href="/integrations/google-analytics" isAdmin={isAdmin} onRetry={onRetry} />
      </Section>
    );
  }
  const agency = `Google Analytics 4, ${ga4.botFilterOn ? `with the client's bot filter (${plural(ga4.botRules, "rule")})` : "with the bot filter off"}.`;
  const client = `Google Analytics 4${ga4.botFilterOn && ga4.botRules > 0 ? ", with known bot traffic left out" : ""}.`;
  return (
    <Section title="Website traffic" note={<ForAudience agency={agency} client={client} />}>
      <Tiles tiles={ga4Tiles(ga4)} labels={labels} />
      <DayChart days={ga4.days} periods={periods} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Channels" description="How visitors arrived, by GA4's default channel group.">
          <TrafficTable rows={ga4.channels} name="Channel" vs={labels.previous} />
        </Card>
        <Card title="Source / medium" description="The sites and campaigns that sent visits.">
          <TrafficTable rows={ga4.sources} name="Source / medium" vs={labels.previous} />
        </Card>
        <Card title="Campaigns" description="By utm_campaign. Spellings that differ only in case add up.">
          <TrafficTable rows={ga4.campaigns} name="Campaign" vs={labels.previous} empty="No campaign traffic in these days." />
        </Card>
        <Card title="Landing pages" description="Where visits started.">
          <TrafficTable rows={ga4.pages} name="Landing page" vs={labels.previous} />
        </Card>
      </div>
    </Section>
  );
}

const DAY_METRICS: { id: DayMetric; label: string }[] = [
  { id: "sessions", label: "Sessions" },
  { id: "keyEvents", label: "Key events" },
];

function LineKey({ color, dashed = false }: { color: string; dashed?: boolean }) {
  return (
    <svg width="16" height="8" viewBox="0 0 16 8" aria-hidden className="shrink-0">
      <line x1="1" y1="4" x2="15" y2="4" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={dashed ? "3 3" : undefined} />
    </svg>
  );
}

// The day-by-day lines: sized by the screen's ResponsiveContainer, or at a
// fixed size for print (which the page's print styles scale to its width).
function dayLines(points: DayPoint[], o: { width?: number; height?: number; tooltip?: React.ReactNode; now: string; before: string }) {
  const activeDot = o.tooltip ? { r: 4, strokeWidth: 2, stroke: "#fff" } : false;
  return (
    <LineChart data={points} width={o.width} height={o.height} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
      <CartesianGrid stroke="#f1f5f4" vertical={false} />
      <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={{ stroke: "#e4e4e7" }} minTickGap={12} />
      <YAxis tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={false} width={44} allowDecimals={false} tickFormatter={(v) => compact(Number(v))} />
      {o.tooltip}
      <Line
        type="monotone"
        dataKey="previous"
        name={o.before}
        stroke={PREVIOUS}
        strokeWidth={2}
        strokeDasharray="4 3"
        dot={false}
        activeDot={activeDot}
        isAnimationActive={false}
      />
      <Line type="monotone" dataKey="current" name={o.now} stroke={CURRENT} strokeWidth={2} dot={false} activeDot={activeDot} isAnimationActive={false} />
    </LineChart>
  );
}

function DayChart({ days, periods }: { days: ReportGa4["days"]; periods: ReportPeriods }) {
  const [metric, setMetric] = useState<DayMetric>("sessions");
  const points = dayByDay(days.current, days.previous, metric);
  const now = monthLabel(periods.month);
  const before = monthLabel(addMonths(periods.month, -1));
  const label = DAY_METRICS.find((m) => m.id === metric)?.label ?? "";
  return (
    <Card title="Day by day" description={`Each day of the month against the same day of ${before}.`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600" aria-label="Legend">
          <li className="hidden font-medium text-zinc-700 print:block">{label}</li>
          <li className="flex items-center gap-1.5">
            <LineKey color={CURRENT} />
            {now}
          </li>
          <li className="flex items-center gap-1.5">
            <LineKey color={PREVIOUS} dashed />
            {before}
          </li>
        </ul>
        <select value={metric} onChange={(e) => setMetric(e.target.value as DayMetric)} className={`${selectClass} print:hidden`} aria-label="Metric">
          {DAY_METRICS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <div className="h-64 w-full print:hidden">
        <ResponsiveContainer width="100%" height="100%">
          {dayLines(points, {
            now,
            before,
            tooltip: (
              <Tooltip
                isAnimationActive={false}
                cursor={{ stroke: "#d4d4d8" }}
                content={(p) => <DayTooltip active={p.active} point={p.payload?.[0]?.payload as DayPoint | undefined} label={label} />}
              />
            ),
          })}
        </ResponsiveContainer>
      </div>
      <div className="print-chart hidden print:block" aria-hidden>
        {dayLines(points, { now, before, width: 720, height: 240 })}
      </div>
    </Card>
  );
}

function DayTooltip({ active, point, label }: { active?: boolean; point?: DayPoint; label: string }) {
  if (!active || !point) return null;
  const row = (color: string, dashed: boolean, date: string | null, v: number | null) =>
    date == null ? null : (
      <li className="flex items-center gap-2">
        <LineKey color={color} dashed={dashed} />
        <span className="text-zinc-500">{dayLabel(date)}</span>
        <span className="ml-auto pl-4 font-semibold tabular-nums text-zinc-900">{fmtInt(v ?? 0)}</span>
      </li>
    );
  return (
    <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1.5 font-medium text-zinc-700">{label}</p>
      <ul className="space-y-1">
        {row(CURRENT, false, point.currentDate, point.current)}
        {row(PREVIOUS, true, point.previousDate, point.previous)}
      </ul>
    </div>
  );
}

function TrafficTable({ rows, name, vs, empty = "No sessions in these days." }: { rows: TableRow[]; name: string; vs: string; empty?: string }) {
  if (!rows.length) return <p className={emptyText}>{empty}</p>;
  return (
    <div className={tableWrap}>
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              {name}
            </th>
            <th scope="col" className={`${th} text-right`}>
              Sessions
            </th>
            <th scope="col" className={`${th} text-right`} title={`Sessions vs ${vs}`}>
              {`vs ${vs}`}
            </th>
            <th scope="col" className={`${th} text-right`}>
              Key events
            </th>
            <th scope="col" className={`${th} text-right`} title={`Key events vs ${vs}`}>
              {`vs ${vs}`}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-b border-zinc-100">
              <td className={nameCell}>
                <span className={nameText} title={r.name}>
                  {r.name}
                </span>
              </td>
              <td className={td}>{fmtInt(r.sessions)}</td>
              <td className={td}>
                <ChangeCell now={r.sessions} before={r.previous?.sessions ?? null} />
              </td>
              <td className={td}>{fmtInt(r.keyEvents)}</td>
              <td className={td}>
                <ChangeCell now={r.keyEvents} before={r.previous?.keyEvents ?? null} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Google Maps (Home services) ----------

function LocalSection({ local }: { local: ReportLocal }) {
  const s = local.summary;
  const read = new Date(local.readAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return (
    <Section title="Google Maps" note={`Read on ${read}${local.area ? ` for ${areaLabel(local.area)}` : ""}, for the top searches from Google search.`}>
      <Card>
        <p className="mb-3 text-sm text-zinc-700">
          Found on {s.found} of {s.searches} searches{s.bestPosition ? `, best spot ${s.bestPosition}` : ""}
          {s.rating != null && (
            <>
              {" · "}
              <Stars rating={s.rating} reviews={s.reviews} />
            </>
          )}
        </p>
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-200">
              <th scope="col" className={`${th} text-left`}>Search</th>
              <th scope="col" className={`${th} text-right`}>Spot</th>
              <th scope="col" className={`${th} text-left`}>Top business</th>
            </tr>
          </thead>
          <tbody>
            {local.rankings.map((q) => (
              <tr key={q.query} className="border-b border-zinc-100">
                <td className="py-2 pr-3 text-left text-sm text-zinc-700">{q.query}</td>
                <td className={td}>{q.yourPosition ?? "Not in top 20"}</td>
                <td className="py-2 pr-3 text-left text-sm text-zinc-700">
                  {q.top[0] ? (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      {q.top[0].title} <Stars rating={q.top[0].rating} reviews={q.top[0].reviews} />
                    </span>
                  ) : (
                    "-"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {local.advice && local.advice.length > 0 && <MoveUp advice={local.advice} />}
    </Section>
  );
}

// ---------- Search Console ----------

function GscSection({ gsc, periods, labels, isAdmin, onRetry }: SectionProps & { gsc: ReportGsc | SourceIssue }) {
  if (gsc.state !== "ok") {
    return (
      <Section title="Google search" note="Search Console">
        <IssueNotice source="gsc" issue={gsc} href="/integrations/search-console" isAdmin={isAdmin} onRetry={onRetry} />
      </Section>
    );
  }
  const { current: c, previous: p, lastYear: y } = gsc;
  const tiles: TileData[] = [
    {
      label: "Clicks",
      hint: "Clicks from Google search results to the site.",
      value: fmtInt(c.clicks),
      previous: p ? change(c.clicks, p.clicks, "count") : null,
      lastYear: y ? change(c.clicks, y.clicks, "count") : null,
    },
    {
      label: "Impressions",
      hint: "Times the site showed in Google search results.",
      value: fmtInt(c.impressions),
      previous: p ? change(c.impressions, p.impressions, "count") : null,
      lastYear: y ? change(c.impressions, y.impressions, "count") : null,
    },
    {
      label: "Click-through rate",
      hint: "Clicks out of impressions.",
      value: c.impressions ? fmtPct(c.ctr) : "-",
      previous: p?.impressions && c.impressions ? change(c.ctr, p.ctr, "rate") : null,
      lastYear: y?.impressions && c.impressions ? change(c.ctr, y.ctr, "rate") : null,
    },
    {
      label: "Average position",
      hint: "The site's average place in Google results. Lower is better.",
      value: c.impressions ? fmtDec(c.position) : "-",
      previous: p?.impressions && c.impressions ? change(c.position, p.position, "difference") : null,
      lastYear: y?.impressions && c.impressions ? change(c.position, y.position, "difference") : null,
      better: "down",
    },
  ];
  const behind =
    gsc.through && gsc.through < periods.current.end
      ? ` Search Console runs 2 to 3 days behind, so these numbers go through ${dayLabel(gsc.through)}, compared with ${sameDaysText(periods)}.`
      : "";
  return (
    <Section title="Google search" note={`Search Console for ${siteLabel(gsc.siteUrl)}.${behind}`}>
      <Tiles tiles={tiles} labels={labels} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Top searches" description="The searches that brought the most clicks.">
          <GscTable rows={gsc.queries} name="Search" vs={labels.previous} />
        </Card>
        <Card title="Top pages" description="The pages people clicked through to from Google.">
          <GscTable rows={gsc.pages} name="Page" vs={labels.previous} pages />
        </Card>
      </div>
    </Section>
  );
}

function GscTable({ rows, name, vs, pages = false }: { rows: GscRowView[]; name: string; vs: string; pages?: boolean }) {
  if (!rows.length) return <p className={emptyText}>No clicks or impressions in these days.</p>;
  return (
    <div className={tableWrap}>
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              {name}
            </th>
            <th scope="col" className={`${th} text-right`}>
              Clicks
            </th>
            <th scope="col" className={`${th} text-right`} title={`Clicks vs ${vs}`}>
              {`vs ${vs}`}
            </th>
            <th scope="col" className={`${th} text-right`}>
              Impressions
            </th>
            <th scope="col" className={`${th} text-right`} title="Average position in Google results (lower is better)">
              Position
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-zinc-100">
              <td className={nameCell}>
                <span className={nameText} title={r.key}>
                  {pages ? pagePath(r.key) : r.key}
                </span>
              </td>
              <td className={td}>{fmtInt(r.clicks)}</td>
              <td className={td}>
                <ChangeCell now={r.clicks} before={r.previousClicks} />
              </td>
              <td className={td}>{fmtInt(r.impressions)}</td>
              <td className={td}>{fmtDec(r.position)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Google Ads ----------

function AdsSection({ ads, periods, labels, isAdmin, onRetry }: SectionProps & { ads: ReportAds | SourceIssue }) {
  const to = useClientPath();
  const portal = useContext(PortalReportContext);
  if (ads.state !== "ok") {
    return (
      <Section title="Google Ads">
        <IssueNotice source="ads" issue={ads} href="/integrations/google-ads" isAdmin={isAdmin} onRetry={onRetry} />
      </Section>
    );
  }
  const currency = ads.currency || null;
  const money = (v: number | null) => (v == null ? "-" : formatMoney(v, currency, "card"));
  const now = deriveMetrics(ads.current);
  const before = ads.previous ? deriveMetrics(ads.previous) : null;
  const ly = ads.lastYear ? deriveMetrics(ads.lastYear) : null;
  const tiles: TileData[] = [
    {
      label: "Spend",
      value: money(now.spend),
      previous: before ? change(now.spend, before.spend, "count") : null,
      lastYear: ly ? change(now.spend, ly.spend, "count") : null,
      better: "none",
    },
    {
      label: "Clicks",
      value: fmtInt(now.clicks),
      previous: before ? change(now.clicks, before.clicks, "count") : null,
      lastYear: ly ? change(now.clicks, ly.clicks, "count") : null,
    },
    {
      label: "Conversions",
      hint: "Conversions Google Ads counted.",
      value: fmtDec(now.conversions),
      previous: before ? change(now.conversions, before.conversions, "count") : null,
      lastYear: ly ? change(now.conversions, ly.conversions, "count") : null,
    },
    {
      label: "Cost per conversion",
      value: money(now.costPerConversion),
      previous: before ? change(now.costPerConversion, before.costPerConversion, "count") : null,
      lastYear: ly ? change(now.costPerConversion, ly.costPerConversion, "count") : null,
      better: "down",
    },
  ];
  if ([now, before, ly].some((m) => (m?.conversionsValue ?? 0) > 0)) {
    tiles.push({
      label: "ROAS",
      hint: "Conversion value divided by spend.",
      value: now.roas == null ? "-" : `${now.roas.toFixed(2)}x`,
      previous: before ? change(now.roas, before.roas, "count") : null,
      lastYear: ly ? change(now.roas, ly.roas, "count") : null,
    });
  }
  const accounts = `${plural(ads.accounts, "account")}${currency ? ` in ${currency}` : ""}`;
  const behind = ads.through && ads.through < periods.current.end ? ads.through : null;
  const agency = [
    `${accounts}, from the app's nightly sync.`,
    behind ? `Synced through ${dayLabel(behind)}, compared with ${sameDaysText(periods)}.` : "",
    ads.otherCurrencies ? `${plural(ads.otherCurrencies, "linked account")} in other currencies ${ads.otherCurrencies === 1 ? "isn't" : "aren't"} counted, as totals never mix currencies.` : "",
    ads.syncing ? `${plural(ads.syncing, "account")} still on the first sync ${ads.syncing === 1 ? "isn't" : "aren't"} counted yet.` : "",
  ];
  const client = [
    `${accounts}.`,
    behind ? `Data through ${dayLabel(behind)}, compared with ${sameDaysText(periods)}.` : "",
    ads.otherCurrencies ? "Accounts in other currencies aren't included." : "",
    ads.syncing ? "Some accounts aren't included yet." : "",
  ];
  const note = <ForAudience agency={agency.filter(Boolean).join(" ")} client={client.filter(Boolean).join(" ")} />;
  return (
    <Section title="Google Ads" note={note}>
      <Tiles tiles={tiles} labels={labels} />
      <Card title="Campaigns" description="The campaigns with the most spend.">
        <AdsTable campaigns={ads.campaigns} currency={currency} vs={labels.previous} />
        {!portal && (
          <Link href={to("/dashboard/ads")} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline print:hidden">
            Open the Google Ads tab
          </Link>
        )}
      </Card>
    </Section>
  );
}

function AdsTable({ campaigns, currency, vs }: { campaigns: ReportAdsCampaign[]; currency: string | null; vs: string }) {
  if (!campaigns.length) return <p className={emptyText}>No campaigns ran in these days.</p>;
  const money = (v: number | null) => (v == null ? "-" : formatMoney(v, currency));
  return (
    <div className={tableWrap}>
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              Campaign
            </th>
            <th scope="col" className={`${th} text-right`}>
              Spend
            </th>
            <th scope="col" className={`${th} text-right`} title={`Spend vs ${vs}`}>
              {`vs ${vs}`}
            </th>
            <th scope="col" className={`${th} text-right`}>
              Clicks
            </th>
            <th scope="col" className={`${th} text-right`}>
              Conversions
            </th>
            <th scope="col" className={`${th} text-right`}>
              Cost / conv.
            </th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((c) => {
            const m = deriveMetrics(c.current);
            const b = c.previous ? deriveMetrics(c.previous) : null;
            const status = statusLabel(c.status);
            return (
              <tr key={c.key} className="border-b border-zinc-100 align-top">
                <td className={nameCell}>
                  <span className={nameText} title={c.name}>
                    {c.name}
                  </span>
                  <span className="block text-xs text-zinc-400">
                    {channelLabel(c.channelType)}
                    {status ? ` · ${status}` : ""}
                  </span>
                </td>
                <td className={td}>{money(m.spend)}</td>
                <td className={td}>
                  <ChangeCell now={m.spend} before={b ? b.spend : null} better="none" />
                </td>
                <td className={td}>{fmtInt(m.clicks)}</td>
                <td className={td}>{fmtDec(m.conversions)}</td>
                <td className={td}>{money(m.costPerConversion)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Meta Ads ----------

function MetaSection({ meta, periods, labels, isAdmin, onRetry }: SectionProps & { meta: ReportMeta | SourceIssue }) {
  const to = useClientPath();
  const portal = useContext(PortalReportContext);
  if (meta.state !== "ok") {
    return (
      <Section title="Meta Ads">
        <IssueNotice source="meta" issue={meta} href="/integrations/meta-ads" isAdmin={isAdmin} onRetry={onRetry} />
      </Section>
    );
  }
  const currency = meta.currency || null;
  const money = (v: number | null) => (v == null ? "-" : formatMoney(v, currency, "card"));
  const now = deriveMeta(meta.current);
  const before = meta.previous ? deriveMeta(meta.previous) : null;
  const ly = meta.lastYear ? deriveMeta(meta.lastYear) : null;
  const tiles: TileData[] = [
    {
      label: "Spend",
      value: money(now.spend),
      previous: before ? change(now.spend, before.spend, "count") : null,
      lastYear: ly ? change(now.spend, ly.spend, "count") : null,
      better: "none",
    },
    {
      label: "Link clicks",
      hint: "Clicks from the ads through to the website.",
      value: fmtInt(now.linkClicks),
      previous: before ? change(now.linkClicks, before.linkClicks, "count") : null,
      lastYear: ly ? change(now.linkClicks, ly.linkClicks, "count") : null,
    },
    {
      label: "Leads",
      hint: "Leads Meta counted, on Facebook and Instagram forms and on the website.",
      value: fmtDec(now.leads),
      previous: before ? change(now.leads, before.leads, "count") : null,
      lastYear: ly ? change(now.leads, ly.leads, "count") : null,
    },
    {
      label: "Cost per lead",
      value: money(now.costPerLead),
      previous: before ? change(now.costPerLead, before.costPerLead, "count") : null,
      lastYear: ly ? change(now.costPerLead, ly.costPerLead, "count") : null,
      better: "down",
    },
  ];
  if ([now, before, ly].some((m) => (m?.purchases ?? 0) > 0)) {
    tiles.push(
      {
        label: "Purchases",
        value: fmtDec(now.purchases),
        previous: before ? change(now.purchases, before.purchases, "count") : null,
        lastYear: ly ? change(now.purchases, ly.purchases, "count") : null,
      },
      {
        label: "ROAS",
        hint: "Purchase value divided by spend.",
        value: now.roas == null ? "-" : `${now.roas.toFixed(2)}x`,
        previous: before ? change(now.roas, before.roas, "count") : null,
        lastYear: ly ? change(now.roas, ly.roas, "count") : null,
      }
    );
  }
  const accounts = `${plural(meta.accounts, "ad account")}${currency ? ` in ${currency}` : ""}`;
  const behind = meta.through && meta.through < periods.current.end ? meta.through : null;
  const agency = [
    `Facebook and Instagram, ${accounts}, from the app's nightly sync.`,
    behind ? `Synced through ${dayLabel(behind)}, compared with ${sameDaysText(periods)}.` : "",
    meta.otherCurrencies ? `${plural(meta.otherCurrencies, "linked ad account")} in other currencies ${meta.otherCurrencies === 1 ? "isn't" : "aren't"} counted, as totals never mix currencies.` : "",
    meta.syncing ? `${plural(meta.syncing, "ad account")} still on the first sync ${meta.syncing === 1 ? "isn't" : "aren't"} counted yet.` : "",
  ];
  const client = [
    `Facebook and Instagram, ${accounts}.`,
    behind ? `Data through ${dayLabel(behind)}, compared with ${sameDaysText(periods)}.` : "",
    meta.otherCurrencies ? "Ad accounts in other currencies aren't included." : "",
    meta.syncing ? "Some ad accounts aren't included yet." : "",
  ];
  const note = <ForAudience agency={agency.filter(Boolean).join(" ")} client={client.filter(Boolean).join(" ")} />;
  return (
    <Section title="Meta Ads" note={note}>
      <Tiles tiles={tiles} labels={labels} />
      <Card title="Campaigns" description="The campaigns with the most spend.">
        <MetaTable campaigns={meta.campaigns} currency={currency} vs={labels.previous} />
        {!portal && (
          <Link href={to("/dashboard/meta")} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline print:hidden">
            Open the Meta Ads tab
          </Link>
        )}
      </Card>
    </Section>
  );
}

function MetaTable({ campaigns, currency, vs }: { campaigns: ReportMetaCampaign[]; currency: string | null; vs: string }) {
  if (!campaigns.length) return <p className={emptyText}>No campaigns ran in these days.</p>;
  const money = (v: number | null) => (v == null ? "-" : formatMoney(v, currency));
  return (
    <div className={tableWrap}>
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              Campaign
            </th>
            <th scope="col" className={`${th} text-right`}>
              Spend
            </th>
            <th scope="col" className={`${th} text-right`} title={`Spend vs ${vs}`}>
              {`vs ${vs}`}
            </th>
            <th scope="col" className={`${th} text-right`}>
              Link clicks
            </th>
            <th scope="col" className={`${th} text-right`}>
              Leads
            </th>
            <th scope="col" className={`${th} text-right`}>
              Cost / lead
            </th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((c) => {
            const m = deriveMeta(c.current);
            const b = c.previous ? deriveMeta(c.previous) : null;
            return (
              <tr key={c.key} className="border-b border-zinc-100 align-top">
                <td className={nameCell}>
                  <span className={nameText} title={c.name}>
                    {c.name}
                  </span>
                  <span className="block text-xs text-zinc-400">{objectiveLabel(c.objective)}</span>
                </td>
                <td className={td}>{money(m.spend)}</td>
                <td className={td}>
                  <ChangeCell now={m.spend} before={b ? b.spend : null} better="none" />
                </td>
                <td className={td}>{fmtInt(m.linkClicks)}</td>
                <td className={td}>{fmtDec(m.leads)}</td>
                <td className={td}>{money(m.costPerLead)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Donations (nonprofit clients) ----------

function DonationsSection({ donations, labels, isAdmin, onRetry }: SectionProps & { donations: ReportDonations | SourceIssue }) {
  const to = useClientPath();
  const portal = useContext(PortalReportContext);
  if (donations.state !== "ok") {
    return (
      <Section title="Donations">
        <IssueNotice source="donations" issue={donations} href="/integrations/donations" isAdmin={isAdmin} onRetry={onRetry} />
      </Section>
    );
  }
  const d = donations;
  const money = (v: number | null) => (v == null ? "-" : formatMoney(v, d.currency, "card"));
  const tile = (label: string, f: (t: ReportDonations["current"]) => number, show: (v: number) => string, hint?: string): TileData => ({
    label,
    hint,
    value: show(f(d.current)),
    previous: d.previous ? change(f(d.current), f(d.previous), "count") : null,
    lastYear: d.lastYear ? change(f(d.current), f(d.lastYear), "count") : null,
  });
  const tiles: TileData[] = [
    tile("Raised", (t) => t.raised, (v) => money(v)),
    tile("Donations", (t) => t.donations, fmtInt),
    tile("Donors", (t) => t.donors, fmtInt),
    tile("First-time donors", (t) => t.firstTime, fmtInt, "Donors whose first donation to the organization was this month."),
    tile("Recurring donations", (t) => t.recurring, fmtInt),
  ];
  const other = d.otherCurrencies ? ` ${plural(d.otherCurrencies, "donation")} in other currencies ${d.otherCurrencies === 1 ? "isn't" : "aren't"} counted.` : "";
  const note = (
    <ForAudience
      agency={`From the client's connected donation platforms and imported files, days in UTC.${other}`}
      client={`Donations received, from your donation platforms.${other}`}
    />
  );
  const channels = d.ads?.channels ?? [];
  return (
    <Section title="Donations" note={note}>
      <Tiles tiles={tiles} labels={labels} />
      <Card title="Campaigns" description="The campaigns that raised the most: the campaign on the donation page's tagged link, else the platform's own.">
        {d.campaigns.length ? (
          <div className={tableWrap}>
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200">
                  <th scope="col" className={`${th} text-left`}>
                    Campaign
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Raised
                  </th>
                  <th scope="col" className={`${th} text-right`} title={`Raised vs ${labels.previous}`}>
                    {`vs ${labels.previous}`}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Donors
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    First-time
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.campaigns.map((c) => (
                  <tr key={c.key} className="border-b border-zinc-100 align-top">
                    <td className={nameCell}>
                      <span className={`${nameText} ${c.tagged ? "" : "italic text-zinc-500"}`} title={c.label}>
                        {c.label}
                      </span>
                    </td>
                    <td className={td}>{formatMoney(c.raised, d.currency)}</td>
                    <td className={td}>
                      <ChangeCell now={c.raised} before={c.previousRaised} />
                    </td>
                    <td className={td}>{fmtInt(c.donors)}</td>
                    <td className={td}>{fmtInt(c.firstTime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={emptyText}>No donations in these days.</p>
        )}
      </Card>
      {channels.length > 0 && (
        <Card
          title="Cost per donor"
          description="Ad spend against the donations that came through each channel's tagged ad links. Google Ad Grants is Google's free ad credit for nonprofits, not money spent."
        >
          <div className={tableWrap}>
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200">
                  <th scope="col" className={`${th} text-left`}>
                    Channel
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Spend
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Donors
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Cost per donor
                  </th>
                  <th scope="col" className={`${th} text-right`} title={`Cost per donor vs ${labels.previous}`}>
                    {`vs ${labels.previous}`}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Raised
                  </th>
                  <th scope="col" className={`${th} text-right`} title="Raised for each 1 of spend">
                    Return
                  </th>
                </tr>
              </thead>
              <tbody>
                {channels.map((c) => {
                  const before = d.ads!.previous.find((x) => x.channel === c.channel)?.costPerDonor ?? null;
                  return (
                    <tr key={c.key} className="border-b border-zinc-100 align-top">
                      <td className={nameCell}>{c.label}</td>
                      <td className={td}>{formatMoney(c.spend, d.currency)}</td>
                      <td className={td}>{fmtInt(c.donors)}</td>
                      <td className={td}>{c.costPerDonor == null ? "-" : formatMoney(c.costPerDonor, d.currency)}</td>
                      <td className={td}>{c.costPerDonor == null ? "-" : <ChangeCell now={c.costPerDonor} before={before} better="down" />}</td>
                      <td className={td}>{formatMoney(c.raised, d.currency)}</td>
                      <td className={td}>{c.roas == null ? "-" : `${c.roas.toFixed(2)}x`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(d.ads!.byName ?? 0) > 0 && (
            <p className="mt-2 text-xs text-zinc-500">
              {`Includes ${plural(d.ads!.byName!, "gift")} matched to an ad campaign by its appeal's name, so likely, not certainly, from the ads.`}
            </p>
          )}
          {d.ads!.notes.length > 0 && (
            <AgencyOnly>
              <p className="mt-2 text-xs text-zinc-500">{d.ads!.notes.join(" ")}</p>
            </AgencyOnly>
          )}
        </Card>
      )}
      {!portal && (
        <Link href={to("/donations")} className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline print:hidden">
          Open Donations
        </Link>
      )}
    </Section>
  );
}

// ---------- Form submissions (nonprofit clients) ----------

function FormsSection({ forms, labels, isAdmin, onRetry }: SectionProps & { forms: ReportForms | SourceIssue }) {
  const to = useClientPath();
  const portal = useContext(PortalReportContext);
  if (forms.state !== "ok") {
    return (
      <Section title="Form submissions">
        <IssueNotice source="forms" issue={forms} href="/integrations/donations" isAdmin={isAdmin} onRetry={onRetry} />
      </Section>
    );
  }
  const f = forms;
  const tile = (label: string, g: (t: ReportForms["current"]) => number, hint?: string): TileData => ({
    label,
    hint,
    value: fmtInt(g(f.current)),
    previous: f.previous ? change(g(f.current), g(f.previous), "count") : null,
    lastYear: f.lastYear ? change(g(f.current), g(f.lastYear), "count") : null,
  });
  const tiles = [
    tile("Submissions", (t) => t.submissions),
    tile("Supporters", (t) => t.supporters, "Different people who submitted."),
    tile("New supporters", (t) => t.newSupporters, "Supporters whose record was created the day they submitted."),
  ];
  const money = (v: number | null) => (v == null ? "-" : formatMoney(v, f.ads?.currency ?? null));
  const channels = f.ads?.channels ?? [];
  const note = (
    <ForAudience
      agency="Petitions, sign-ups and other forms from the client's CRM, days in UTC."
      client="Petitions, sign-ups and other actions supporters took on your forms."
    />
  );
  return (
    <Section title="Form submissions" note={note}>
      <Tiles tiles={tiles} labels={labels} />
      <Card title="By kind of form and campaign">
        <div className={tableWrap}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-zinc-200">
                <th scope="col" className={`${th} text-left`}>
                  Kind of form
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Submissions
                </th>
                <th scope="col" className={`${th} text-right`} title={`Submissions vs ${labels.previous}`}>
                  {`vs ${labels.previous}`}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  New supporters
                </th>
              </tr>
            </thead>
            <tbody>
              {f.kinds.map((k) => (
                <tr key={k.key} className="border-b border-zinc-100 align-top">
                  <td className={nameCell}>{k.label}</td>
                  <td className={td}>{fmtInt(k.submissions)}</td>
                  <td className={td}>
                    <ChangeCell now={k.submissions} before={k.previous} />
                  </td>
                  <td className={td}>{fmtInt(k.newSupporters)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {f.campaigns.length > 0 && (
          <div className={`${tableWrap} mt-4`}>
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200">
                  <th scope="col" className={`${th} text-left`}>
                    Campaign
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Submissions
                  </th>
                  <th scope="col" className={`${th} text-right`} title={`Submissions vs ${labels.previous}`}>
                    {`vs ${labels.previous}`}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    New supporters
                  </th>
                </tr>
              </thead>
              <tbody>
                {f.campaigns.map((c) => (
                  <tr key={c.key} className="border-b border-zinc-100 align-top">
                    <td className={nameCell}>
                      <span className={`${nameText} ${c.tagged ? "" : "italic text-zinc-500"}`} title={c.label}>
                        {c.label}
                      </span>
                    </td>
                    <td className={td}>{fmtInt(c.submissions)}</td>
                    <td className={td}>
                      <ChangeCell now={c.submissions} before={c.previous} />
                    </td>
                    <td className={td}>{fmtInt(c.newSupporters)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {channels.length > 0 && (
        <Card title="Cost per sign-up" description="Ad spend against the submissions that came through each channel's tagged ad links. Google Ad Grants is Google's free ad credit for nonprofits.">
          <div className={tableWrap}>
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200">
                  <th scope="col" className={`${th} text-left`}>
                    Channel
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Spend
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Submissions
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Cost per new supporter
                  </th>
                  <th scope="col" className={`${th} text-right`} title={`Cost per new supporter vs ${labels.previous}`}>
                    {`vs ${labels.previous}`}
                  </th>
                </tr>
              </thead>
              <tbody>
                {channels.map((c) => {
                  const before = f.ads!.previous.find((x) => x.channel === c.channel)?.costPerFirstTime ?? null;
                  return (
                    <tr key={c.key} className="border-b border-zinc-100 align-top">
                      <td className={nameCell}>{c.label}</td>
                      <td className={td}>{money(c.spend)}</td>
                      <td className={td}>{fmtInt(c.donations)}</td>
                      <td className={td}>{money(c.costPerFirstTime)}</td>
                      <td className={td}>{c.costPerFirstTime == null ? "-" : <ChangeCell now={c.costPerFirstTime} before={before} better="down" />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {!portal && (
        <Link href={to("/form-submissions")} className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline print:hidden">
          Open Form submissions
        </Link>
      )}
    </Section>
  );
}

// ---------- Posts and links ----------

function PostsSection({ posts, periods, canBuild, onRetry }: { posts: ReportPosts; periods: ReportPeriods; canBuild: boolean; onRetry: () => void }) {
  const portal = useContext(PortalReportContext);
  const results = posts.results === "ok";
  const through = dayLabel(periods.current.end);
  const agency = [
    "Drafts marked as posted in Content and the Bulk Builder's Social posts rows with a Posted date.",
    results ? `Results are GA4 sessions and key events from each post's tagged link, from the day before it went out through ${through}.` : "Results need GA4.",
  ].join(" ");
  const client = [
    "The posts that went out in these days.",
    results ? `Sessions and key events come from each post's tracked link, from the day before it went out through ${through}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const lb = posts.linksBuilt;
  const campaigns = lb.campaigns.length
    ? `: ${lb.campaigns
        .slice(0, 5)
        .map((c) => `${c.name} (${fmtInt(c.count)})`)
        .join(", ")}${lb.campaigns.length > 5 ? ", ..." : ""}`
    : "";
  return (
    <Section title="Social posts" note={<ForAudience agency={agency} client={client} />}>
      {posts.content === "setup" && (
        <AgencyOnly>
          <Notice>Posts from Content aren&apos;t included: Content isn&apos;t set up in the database yet.</Notice>
        </AgencyOnly>
      )}
      {posts.content === "error" && (
        <Notice>
          <ForAudience agency="Posts from Content couldn't load, so only Social posts rows show." client="Some posts couldn't load." />
          <span className="print:hidden">
            {" "}
            <RetryButton onRetry={onRetry} />
          </span>
        </Notice>
      )}
      <Card>
        <PostTable posts={posts.posts} results={results} canBuild={canBuild && !portal} />
        {lb.count > 0 && (
          <p className="mt-4 text-sm text-zinc-600">
            <ForAudience
              agency={`${plural(lb.count, "UTM link")} built in the Bulk Builder in these days${campaigns}.`}
              client={`${plural(lb.count, "tracked link")} created for campaigns in these days${campaigns}.`}
            />
          </p>
        )}
      </Card>
    </Section>
  );
}

function PostTable({ posts, results, canBuild }: { posts: ReportPost[]; results: boolean; canBuild: boolean }) {
  const to = useClientPath();
  const portal = useContext(PortalReportContext);
  if (!posts.length) return <p className={emptyText}>No posts went out in these days.</p>;
  const value = (p: ReportPost, key: "sessions" | "keyEvents") =>
    p.results ? (
      fmtInt(p.results[key])
    ) : (
      <span className="text-zinc-300" title="No tagged link, so GA4 can't tell this post's visits apart.">
        -
      </span>
    );
  return (
    <div className={`relative ${tableWrap}`}>
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th scope="col" className={`${th} text-left`}>
              Posted
            </th>
            <th scope="col" className={`${th} text-left`}>
              Network
            </th>
            <th scope="col" className={`${th} text-left`}>
              Post
            </th>
            {results && (
              <>
                <th scope="col" className={`${th} text-right`}>
                  Sessions
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Key events
                </th>
              </>
            )}
            <th scope="col" className={`${th} text-left print:hidden`}>
              <span className="sr-only">Links</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => {
            const tags = [p.campaign, p.utmContent].filter(Boolean).join(" · ");
            return (
              <tr key={p.id} className="border-b border-zinc-100 align-top">
                <td className="whitespace-nowrap py-2 pr-3 text-sm text-zinc-700">{dayLabel(p.day)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-sm text-zinc-700">{networkName(p.network)}</td>
                <td className="max-w-[320px] py-2 pr-3 text-sm text-zinc-700 print:max-w-none">
                  <span className={nameText} title={postTitle(p)}>
                    {postTitle(p)}
                  </span>
                  {tags && (
                    <span className={`${nameText} text-xs text-zinc-400`} title={`utm_campaign and utm_content: ${tags}`}>
                      {tags}
                    </span>
                  )}
                </td>
                {results && (
                  <>
                    <td className={td}>{value(p, "sessions")}</td>
                    <td className={td}>{value(p, "keyEvents")}</td>
                  </>
                )}
                <td className="whitespace-nowrap py-2 text-sm print:hidden">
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
                    {portal ? null : p.from === "content" && p.draftId ? (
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
  );
}

// ---------- Sources not set up ----------

function NotIncluded({ missing, isAdmin }: { missing: { name: string; message: string }[]; isAdmin: boolean }) {
  const to = useClientPath();
  return (
    <section className="rounded-xl border border-dashed border-zinc-300 p-4 text-sm text-zinc-500">
      <h2 className="font-medium text-zinc-700">Not in this report</h2>
      <ul className="mt-1 space-y-0.5">
        {missing.map((m) => (
          <li key={m.name}>{`${m.name}: ${m.message}`}</li>
        ))}
      </ul>
      {isAdmin && (
        <Link href={to("/integrations")} className="mt-2 inline-block font-medium text-green-700 hover:underline">
          Open Integrations
        </Link>
      )}
    </section>
  );
}
