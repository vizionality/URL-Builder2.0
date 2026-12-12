"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Clock, Copy, Loader2, Search, X } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { AccountSelect, Notice, accountName } from "@/components/dashboard/GoogleAdsReport";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { GoogleAdsIcon } from "@/components/integrations/IntegrationIcons";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatCustomerId } from "@/lib/google-ads-core";
import { channelLabel, formatMoney, type AdsScope } from "@/lib/google-ads-report";
import { presetRange } from "@/lib/report";
import { clearCache, getCached, setCached } from "@/lib/response-cache";
import {
  CAUTION_SHARE,
  costPerConversion,
  exactNegative,
  filterTerms,
  flagReason,
  matchTypeLabel,
  negativeIndex,
  patternNegatives,
  patternReason,
  pausableCampaigns,
  pauseBlocker,
  phraseNegative,
  sortTerms,
  summarize,
  termCsvRows,
  termState,
  type Negative,
  type Pattern,
  type PatternCampaign,
  type Term,
  type TermSortKey,
  type TermView,
  type TermsSummary,
} from "@/lib/search-term-waste";

type Account = {
  customerId: string;
  name: string | null;
  currencyCode: string | null;
  timeZone: string | null;
  status: string;
  pending: boolean;
  lastSyncedAt: string | null;
  termsProblem: boolean;
  detail: string | null;
};

type Ok = {
  state: "ok";
  accounts: Account[];
  scope: AdsScope;
  startDate: string;
  endDate: string;
  dataStart: string | null;
  updatedAt: string | null;
  summary: TermsSummary;
  patterns: Pattern[];
  terms: Term[];
  hidden: number;
  negatives: Negative[];
  canPause: boolean;
};

type Data =
  | { state: "setup"; accounts: Account[]; migration: string }
  | { state: "no_accounts"; accounts: Account[] }
  | { state: "waiting"; accounts: Account[]; scope: AdsScope }
  | Ok;

// What the confirm dialog is about to do: every change in Google Ads goes through it.
type Pending =
  | { kind: "term"; term: Term }
  | { kind: "pattern"; pattern: Pattern; campaigns: PatternCampaign[] }
  // Undo: removes negatives the page added; what is the keyword as shown ([exact] / "phrase").
  | { kind: "undo"; what: string; negatives: Negative[] };
type PausePending = Exclude<Pending, { kind: "undo" }>;
type UndoPending = Extract<Pending, { kind: "undo" }>;

type PauseResult = { campaignId: string; status: "added" | "existing" | "already" | "error"; message?: string; negative?: Negative };
type UndoResult = { id: string; status: "removed" | "error"; message?: string };

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatUpdated(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const linkButton = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700";
const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const smallButton =
  "inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const pauseButton =
  "inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-700 disabled:opacity-50";

const names = (list: Account[]) => list.map(accountName).join(", ");
const money = (micros: number, currency: string | null, style: "table" | "card" = "table") => formatMoney(micros / 1_000_000, currency, style);
const count = (n: number) => n.toLocaleString("en-US");
const conversions = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

// A link can open the page on one account (?account=<customer ID>). Read once on the client.
function initialAccount(): string {
  if (typeof window === "undefined") return "";
  const id = new URLSearchParams(window.location.search).get("account") ?? "";
  return /^\d{10}$/.test(id) ? id : "";
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard can be unavailable (insecure context / denied permission).
    window.prompt("Copy this:", text);
    return false;
  }
}

async function send<T>(method: "POST" | "DELETE", body: unknown): Promise<{ results: T[] } | { error: string }> {
  try {
    const r = await fetch(api("/api/google-ads/negatives"), {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(d.results)) return { error: d.error ?? "Couldn't reach the app. Try again." };
    return { results: d.results as T[] };
  } catch {
    return { error: "Couldn't reach the app. Try again." };
  }
}

// Campaigns page: the search terms behind a client's Google Ads clicks (from
// the nightly sync, never live from Google Ads), the ones that look like
// wasted spend, and the word patterns behind them. Pause adds a term or
// pattern as a negative keyword in Google Ads after a confirm step; Undo
// removes it again.
export function SearchTermsReport() {
  const to = useClientPath();
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last30", includeToday: false, custom: presetRange("last30", today)! }));
  // "" (the currency most accounts use), "cur:<code>" or one customer ID.
  const [filter, setFilter] = useState(initialAccount);
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  const scopeParam = filter.startsWith("cur:")
    ? `&currency=${encodeURIComponent(filter.slice(4))}`
    : filter
      ? `&account=${encodeURIComponent(filter)}`
      : "";
  const url = api(`/api/google-ads/search-terms?startDate=${range.startDate}&endDate=${endDate}${scopeParam}`);
  const [state, setState] = useState<{ url: string; data: Data | null; error: string | null } | null>(null);

  const [view, setView] = useState<TermView>("review");
  const [query, setQuery] = useState("");
  const [campaign, setCampaign] = useState("");
  const [channel, setChannel] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [banner, setBanner] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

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
          setState({ url, data: null, error: d.error ?? "Couldn't load search terms." });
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
  const accountNames = useMemo(
    () => (ok && ok.scope.customerIds.length > 1 ? new Map(ok.accounts.map((a) => [a.customerId, accountName(a)])) : null),
    [ok]
  );
  const shown = useMemo(
    () => (ok ? filterTerms(ok.terms, ok.negatives, { view, query, campaign, channel }) : []),
    [ok, view, query, campaign, channel]
  );

  // Pause / Undo change the negatives: update this view and drop other cached ranges.
  function applyNegatives(added: Negative[], removedIds: string[]) {
    if (!ok) return;
    const gone = new Set([...removedIds, ...added.map((n) => n.id)]);
    const next: Ok = { ...ok, negatives: [...ok.negatives.filter((n) => !gone.has(n.id)), ...added] };
    clearCache();
    setCached(url, next);
    setState({ url, data: next, error: null });
  }

  // Adds the negatives; returns an error for the dialog, or null when it closes.
  async function confirmPause(p: PausePending): Promise<string | null> {
    const requests =
      p.kind === "term"
        ? [{ customerId: p.term.customerId, campaignIds: [p.term.campaignId], keyword: p.term.term, source: "term" }]
        : [...new Set(p.campaigns.map((c) => c.customerId))].map((customerId) => ({
            customerId,
            campaignIds: p.campaigns.filter((c) => c.customerId === customerId).map((c) => c.campaignId),
            keyword: p.pattern.text,
            source: "pattern",
          }));
    const added: Negative[] = [];
    const errors: string[] = [];
    for (const body of requests) {
      const r = await send<PauseResult>("POST", body);
      if ("error" in r) {
        errors.push(r.error);
        continue;
      }
      for (const res of r.results) {
        if (res.negative) added.push(res.negative);
        if (res.status === "error" && res.message) errors.push(res.message);
      }
    }
    if (added.length) applyNegatives(added, []);
    const unique = [...new Set(errors)];
    if (!added.length) return unique.join(" ") || "Nothing was changed.";
    const what = p.kind === "term" ? exactNegative(p.term.term) : phraseNegative(p.pattern.text);
    const where = p.kind === "term" ? "its campaign" : plural(added.length, "campaign");
    setBanner(
      unique.length
        ? { tone: "warn", text: `Paused ${what} in ${where}. Some campaigns weren't changed: ${unique.join(" ")}` }
        : { tone: "ok", text: `Paused ${what} in ${where}. Google Ads stops showing ads for it shortly.` }
    );
    return null;
  }

  // Removes the negatives; returns an error for the dialog, or null when it closes.
  async function confirmUndo(p: UndoPending): Promise<string | null> {
    const r = await send<UndoResult>("DELETE", { ids: p.negatives.map((n) => n.id) });
    if ("error" in r) return r.error;
    const removed = r.results.filter((x) => x.status === "removed").map((x) => x.id);
    const errors = [...new Set(r.results.filter((x) => x.status === "error" && x.message).map((x) => x.message!))];
    if (removed.length) applyNegatives([], removed);
    if (!removed.length) return errors.join(" ") || "Nothing was changed.";
    setBanner(
      errors.length
        ? { tone: "warn", text: `Undid ${p.what} in ${plural(removed.length, "campaign")}. ${errors.join(" ")}` }
        : { tone: "ok", text: `Undid ${p.what}. Ads can show for it again.` }
    );
    return null;
  }

  function exportCsv() {
    if (!ok) return;
    const byId = new Map(ok.accounts.map((a) => [a.customerId, accountName(a)]));
    downloadCsv(
      `search-terms_${ok.startDate}_${ok.endDate}.csv`,
      termCsvRows(shown, ok.negatives, (id) => byId.get(id) ?? formatCustomerId(id), currency)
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
      <Card title="Search terms aren't set up yet" description="The database is missing the search term tables.">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/{d.migration} in Supabase.</p>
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
              Link this client&apos;s Google Ads accounts to see which search terms bring clicks, and which ones waste spend.
            </p>
          </div>
          <Link href={to("/integrations/google-ads")} className={linkButton}>
            Set up Google Ads
          </Link>
        </div>
      </Card>
    );
  } else if (d.state === "waiting") {
    const inView = d.accounts.filter((a) => d.scope.customerIds.includes(a.customerId));
    body = (
      <Card title="Waiting for the first sync">
        <p className="mb-3 text-sm text-zinc-600">
          Search terms for {names(inView)} show here after the next Google Ads sync. An admin can start it with Sync now on the Google
          Ads setup page; otherwise it runs overnight.
        </p>
        <Link href={to("/integrations/google-ads")} className={linkButton}>
          Open Google Ads setup
        </Link>
      </Card>
    );
  } else {
    body = (
      <Report
        data={d}
        currency={currency}
        accountNames={accountNames}
        shown={shown}
        filters={{ view, query, campaign, channel }}
        onView={setView}
        onQuery={setQuery}
        onCampaign={setCampaign}
        onChannel={setChannel}
        onPauseTerm={(term) => setPending({ kind: "term", term })}
        onPausePattern={(pattern, campaigns) => setPending({ kind: "pattern", pattern, campaigns })}
        onUndoTerm={(term, n) => setPending({ kind: "undo", what: exactNegative(term.term), negatives: [n] })}
        onUndoPattern={(p, list) => setPending({ kind: "undo", what: phraseNegative(p.text), negatives: list })}
        loading={loading}
        banner={banner}
        onDismissBanner={() => setBanner(null)}
        setupHref={to("/integrations/google-ads")}
      />
    );
  }

  return (
    <>
      <Header title="Campaigns" subtitle="Google Ads search terms, and the ones wasting spend" onExport={ok && shown.length ? exportCsv : undefined} />
      <main className="flex-1 px-4 py-6 sm:px-6" inert={pending !== null}>
        {d?.state !== "setup" && d?.state !== "no_accounts" && (
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {d && d.accounts.length > 1 && <AccountSelect accounts={d.accounts} scope={d.scope} value={filter} onChange={setFilter} />}
            {ok?.updatedAt && (
              <span className="inline-flex items-center gap-1 text-xs text-zinc-500" title="Search terms are synced every night.">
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
      {pending && ok && (
        <ConfirmChange
          pending={pending}
          data={ok}
          accountNames={accountNames}
          onConfirm={() => (pending.kind === "undo" ? confirmUndo(pending) : confirmPause(pending))}
          onClose={() => setPending(null)}
        />
      )}
    </>
  );
}

type Filters = { view: TermView; query: string; campaign: string; channel: string };

function Report({
  data,
  currency,
  accountNames,
  shown,
  filters,
  onView,
  onQuery,
  onCampaign,
  onChannel,
  onPauseTerm,
  onPausePattern,
  onUndoTerm,
  onUndoPattern,
  loading,
  banner,
  onDismissBanner,
  setupHref,
}: {
  data: Ok;
  currency: string | null;
  accountNames: Map<string, string> | null;
  shown: Term[];
  filters: Filters;
  onView: (v: TermView) => void;
  onQuery: (q: string) => void;
  onCampaign: (c: string) => void;
  onChannel: (c: string) => void;
  onPauseTerm: (t: Term) => void;
  onPausePattern: (p: Pattern, campaigns: PatternCampaign[]) => void;
  onUndoTerm: (t: Term, n: Negative) => void;
  onUndoPattern: (p: Pattern, list: Negative[]) => void;
  loading: boolean;
  banner: { tone: "ok" | "warn"; text: string } | null;
  onDismissBanner: () => void;
  setupHref: string;
}) {
  const inView = data.accounts.filter((a) => data.scope.customerIds.includes(a.customerId));
  const waitingFor = inView.filter((a) => a.pending);
  const problems = inView.filter((a) => !a.pending && a.termsProblem);
  // Paused and to-review change with Pause / Undo; every flagged term is in data.terms.
  const live = summarize(data.terms, data.negatives);
  const s = data.summary;
  const partial = data.dataStart !== null && data.dataStart > data.startDate;
  const share = s.total.costMicros > 0 ? s.noConversion.costMicros / s.total.costMicros : 0;
  const openPatterns = data.patterns.filter((p) => pausableCampaigns(p, data.negatives).length > 0 || !patternNegatives(p, data.negatives).length);

  return (
    <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      {banner && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-md px-3 py-2 text-sm ${banner.tone === "ok" ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}
        >
          {banner.tone === "ok" && <Check size={16} className="mt-0.5 shrink-0" aria-hidden />}
          <span className="flex-1">{banner.text}</span>
          <button type="button" onClick={onDismissBanner} aria-label="Dismiss" className="rounded p-0.5 hover:bg-black/5">
            <X size={14} />
          </button>
        </div>
      )}
      {problems.length > 0 && (
        <Notice>
          Search terms for {problems.length === 1 ? accountName(problems[0]) : `${problems.length} accounts`}{" "}couldn&apos;t update at the
          last sync, so recent days may be missing.
          {problems.some((a) => a.detail) && <> ({problems.map((a) => a.detail).filter(Boolean).join("; ")})</>}{" "}
          <Link href={setupHref} className="font-medium underline">
            Google Ads setup
          </Link>
        </Notice>
      )}
      {waitingFor.length > 0 && (
        <Notice>
          {names(waitingFor)} {waitingFor.length === 1 ? "is" : "are"} waiting for the first search term sync and not included yet.
        </Notice>
      )}
      {data.terms.length > 0 && !s.hasConversions && (
        <Notice>
          No conversions were recorded in this range, so nothing is flagged as waste. If you expected some, check conversion tracking
          in Google Ads.
        </Notice>
      )}
      {data.dataStart && partial && (
        <p className="text-sm text-zinc-500">
          Search terms start {formatDay(data.dataStart)}: the first sync goes back 90 days and the app keeps 120 days.
        </p>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Score
          label="No-conversion spend"
          value={money(s.noConversion.costMicros, currency, "card")}
          sub={s.total.costMicros > 0 ? `${(share * 100).toFixed(0)}% of ${money(s.total.costMicros, currency, "card")} search term spend` : "No spend in this range"}
        />
        <Score
          label="Terms to review"
          value={count(live.review.terms)}
          sub={live.review.terms ? `${money(live.review.costMicros, currency, "card")} spent` : "Nothing flagged"}
        />
        <Score label="Waste patterns" value={count(openPatterns.length)} sub="Words that keep wasting spend" />
        <Score label="Paused from here" value={count(live.paused)} sub="Negative keywords added on this page" />
      </div>

      <Card
        title="Waste patterns"
        description="Words that keep showing up in search terms without conversions, or with costly ones. Pausing a pattern adds it as a phrase match negative keyword, which blocks every search with it in."
      >
        <PatternList
          patterns={data.patterns}
          negatives={data.negatives}
          currency={currency}
          canPause={data.canPause}
          hasConversions={s.hasConversions}
          onPause={onPausePattern}
          onUndo={onUndoPattern}
        />
      </Card>

      <Card
        title="Search terms"
        description="What people searched before clicking an ad. Pausing a term adds it as an exact match negative keyword to its campaign."
      >
        <TermTable
          data={data}
          shown={shown}
          filters={filters}
          onView={onView}
          onQuery={onQuery}
          onCampaign={onCampaign}
          onChannel={onChannel}
          currency={currency}
          accountNames={accountNames}
          onPause={onPauseTerm}
          onUndo={onUndoTerm}
        />
        {data.hidden > 0 && (
          <p className="mt-3 text-xs text-zinc-500">
            Showing the {count(data.terms.length)} terms with the most spend and every flagged or paused one. {plural(data.hidden, "smaller term")}{" "}
            {data.hidden === 1 ? "isn't" : "aren't"} listed but count in the totals.
          </p>
        )}
      </Card>
    </div>
  );
}

function Score({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900" title={value}>
        {value}
      </p>
      <p className="mt-1 text-xs text-zinc-500">{sub}</p>
    </div>
  );
}

function FlagBadge({ flag }: { flag: Term["flag"] }) {
  if (!flag) return null;
  return flag === "no_conversions" ? (
    <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700">No conversions</span>
  ) : (
    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">High cost</span>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }
      }}
      className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
      aria-label={label}
      title={copied ? "Copied" : label}
    >
      {copied ? <Check size={14} className="text-green-600" /> : <Copy size={14} />}
    </button>
  );
}

const PATTERNS_SHOWN = 8;

function PatternList({
  patterns,
  negatives,
  currency,
  canPause,
  hasConversions,
  onPause,
  onUndo,
}: {
  patterns: Pattern[];
  negatives: Negative[];
  currency: string | null;
  canPause: boolean;
  hasConversions: boolean;
  onPause: (p: Pattern, campaigns: PatternCampaign[]) => void;
  onUndo: (p: Pattern, list: Negative[]) => void;
}) {
  const [all, setAll] = useState(false);
  if (!patterns.length) {
    return (
      <p className="py-6 text-center text-sm text-zinc-400">
        {hasConversions ? "No word keeps wasting spend in this range." : "Patterns need conversions in the range to compare with."}
      </p>
    );
  }
  const list = all ? patterns : patterns.slice(0, PATTERNS_SHOWN);
  return (
    <>
      <ul className="divide-y divide-zinc-100">
        {list.map((p) => {
          const negs = patternNegatives(p, negatives);
          const active = negs.filter((n) => n.status === "active");
          const pausable = pausableCampaigns(p, negatives);
          const blocked = p.campaigns.filter((c) => pauseBlocker(c.channelType, p.text));
          const pausedIn = p.campaigns.length - pausable.length - blocked.length;
          return (
            <li key={p.text} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-zinc-900">&ldquo;{p.text}&rdquo;</span>
                  <FlagBadge flag={p.flag} />
                  {negs.length > 0 && (
                    <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
                      {pausable.length ? `Paused in ${pausedIn} of ${pausedIn + pausable.length} campaigns` : "Paused"}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm text-zinc-600">{patternReason(p, currency)}</p>
                <p className="mt-0.5 truncate text-xs text-zinc-500" title={p.examples.join(", ")}>
                  e.g. {p.examples.join(", ")}
                  {p.terms > p.examples.length ? ` and ${count(p.terms - p.examples.length)} more` : ""}
                </p>
                {(p.share >= CAUTION_SHARE || p.convertingTerms > 0) && (
                  <p className="mt-0.5 text-xs text-amber-700">
                    {p.share >= CAUTION_SHARE && `It covers ${(p.share * 100).toFixed(0)}% of search term spend: check it isn't a word your customers use. `}
                    {p.convertingTerms > 0 && `It would also block ${plural(p.convertingTerms, "search term")} that converted.`}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <div className="text-right text-sm tabular-nums">
                  <div className="font-medium text-zinc-900">{money(p.costMicros, currency)}</div>
                  <div className="text-xs text-zinc-500">{plural(p.clicks, "click")}</div>
                </div>
                <div className="flex items-center gap-1">
                  {canPause && active.length > 0 && (
                    <button type="button" className={smallButton} onClick={() => onUndo(p, active)}>
                      Undo
                    </button>
                  )}
                  {canPause && pausable.length > 0 && (
                    <button type="button" className={pauseButton} onClick={() => onPause(p, pausable)}>
                      Pause
                    </button>
                  )}
                  <CopyButton text={phraseNegative(p.text)} label={`Copy ${phraseNegative(p.text)} as a negative keyword`} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {patterns.length > PATTERNS_SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-sm font-medium text-green-700 hover:underline">
          {all ? "Show fewer" : `Show all ${patterns.length}`}
        </button>
      )}
    </>
  );
}

const PER_PAGE = 25;
const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";

type Sort = { key: TermSortKey; dir: "asc" | "desc" };

function SortHeader({ col, label, sort, onSort, right }: { col: TermSortKey; label: string; sort: Sort; onSort: (k: TermSortKey) => void; right?: boolean }) {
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

const VIEWS: { id: TermView; label: string }[] = [
  { id: "review", label: "To review" },
  { id: "all", label: "All terms" },
  { id: "paused", label: "Paused" },
];

function TermTable({
  data,
  shown,
  filters,
  onView,
  onQuery,
  onCampaign,
  onChannel,
  currency,
  accountNames,
  onPause,
  onUndo,
}: {
  data: Ok;
  shown: Term[];
  filters: Filters;
  onView: (v: TermView) => void;
  onQuery: (q: string) => void;
  onCampaign: (c: string) => void;
  onChannel: (c: string) => void;
  currency: string | null;
  accountNames: Map<string, string> | null;
  onPause: (t: Term) => void;
  onUndo: (t: Term, n: Negative) => void;
}) {
  const [sort, setSort] = useState<Sort>({ key: "cost", dir: "desc" });
  const sorted = useMemo(() => sortTerms(shown, sort.key, sort.dir), [shown, sort]);
  const [pageFor, setPageFor] = useState<{ rows: Term[] | null; page: number }>({ rows: null, page: 0 });
  const index = useMemo(() => negativeIndex(data.negatives), [data.negatives]);
  const counts = useMemo(() => {
    const out = { review: 0, all: data.terms.length, paused: 0 };
    for (const t of data.terms) {
      const kind = termState(t, index).kind;
      if (kind === "review") out.review++;
      else if (kind === "paused" || kind === "excluded") out.paused++;
    }
    return out;
  }, [data.terms, index]);
  const campaigns = useMemo(() => {
    const m = new Map<string, { label: string; cost: number }>();
    for (const t of data.terms) {
      const k = `${t.customerId}|${t.campaignId}`;
      const c = m.get(k);
      if (c) c.cost += t.costMicros;
      else m.set(k, { label: accountNames ? `${t.campaignName} (${accountNames.get(t.customerId) ?? formatCustomerId(t.customerId)})` : t.campaignName, cost: t.costMicros });
    }
    return [...m].sort((a, b) => a[1].label.localeCompare(b[1].label));
  }, [data.terms, accountNames]);
  const channels = useMemo(() => [...new Set(data.terms.map((t) => t.channelType ?? ""))].sort((a, b) => channelLabel(a).localeCompare(channelLabel(b))), [data.terms]);

  const pages = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
  const page = pageFor.rows === sorted ? Math.min(pageFor.page, pages - 1) : 0;
  const start = page * PER_PAGE;
  const rows = sorted.slice(start, start + PER_PAGE);
  const onSort = (key: TermSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "term" ? "asc" : "desc" }));
  // Terms still running in this list, as exact match negatives to paste into Google Ads.
  const copyable = [...new Set(shown.filter((t) => ["review", "active"].includes(termState(t, index).kind)).map((t) => exactNegative(t.term)))];
  const rowInfo = (t: Term) => {
    const state = termState(t, index);
    const types = t.matchTypes.map(matchTypeLabel).filter(Boolean).join(", ");
    return {
      state,
      cpa: costPerConversion(t),
      reason: state.kind === "review" ? flagReason(t, currency) : null,
      meta: [types, t.campaignName, accountNames?.get(t.customerId)].filter(Boolean).join(" · "),
    };
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-zinc-200 p-0.5" role="tablist" aria-label="Which terms">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={filters.view === v.id}
              onClick={() => onView(v.id)}
              className={`rounded px-2.5 py-1 text-xs font-medium ${filters.view === v.id ? "bg-green-50 text-green-800" : "text-zinc-600 hover:bg-zinc-50"}`}
            >
              {v.label} <span className="tabular-nums text-zinc-400">{count(counts[v.id])}</span>
            </button>
          ))}
        </div>
        <label className="relative">
          <span className="sr-only">Search terms</span>
          <Search size={14} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
          <input
            type="search"
            value={filters.query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search terms"
            className="w-44 rounded-md border border-zinc-200 bg-white py-1.5 pl-7 pr-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none"
          />
        </label>
        {channels.length > 1 && (
          <select value={filters.channel} onChange={(e) => onChannel(e.target.value)} className={selectClass} aria-label="Campaign type">
            <option value="">All channels</option>
            {channels.map((c) => (
              <option key={c} value={c}>
                {channelLabel(c || null)}
              </option>
            ))}
          </select>
        )}
        {campaigns.length > 1 && (
          <select value={filters.campaign} onChange={(e) => onCampaign(e.target.value)} className={`${selectClass} max-w-[16rem]`} aria-label="Campaign">
            <option value="">All campaigns</option>
            {campaigns.map(([k, c]) => (
              <option key={k} value={k}>
                {c.label}
              </option>
            ))}
          </select>
        )}
        {copyable.length > 0 && (
          <button
            type="button"
            className={`${smallButton} ml-auto`}
            onClick={() => copyText(copyable.join("\n"))}
            title="Copies the running terms in this list as exact match negative keywords, one per line, to paste into Google Ads."
          >
            <Copy size={12} aria-hidden /> Copy as negatives
          </button>
        )}
      </div>

      {!rows.length ? (
        <div className="py-10 text-center text-sm text-zinc-400">
          {filters.query || filters.campaign || filters.channel
            ? "No search terms match these filters."
            : filters.view === "review"
              ? "Nothing to review in this range."
              : filters.view === "paused"
                ? "No paused search terms."
                : "No search terms with clicks in this range."}
          {filters.view !== "all" && data.terms.length > 0 && (
            <>
              {" "}
              <button type="button" onClick={() => onView("all")} className="font-medium text-green-700 hover:underline">
                Show all terms
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          {/* Phones: one stacked row per term, so Pause stays on screen. */}
          <ul className="divide-y divide-zinc-100 border-b border-zinc-100 sm:hidden">
            {rows.map((t) => {
              const r = rowInfo(t);
              const blocker = pauseBlocker(t.channelType, t.term);
              return (
                <li key={t.key} className="py-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words font-medium text-zinc-900">{t.term}</p>
                    <StatusBadge term={t} state={r.state} />
                  </div>
                  <p className="truncate text-xs text-zinc-500">{r.meta}</p>
                  {r.reason && <p className="mt-0.5 text-xs text-zinc-600">{r.reason}</p>}
                  {data.canPause && blocker && r.state.kind === "review" && <p className="mt-0.5 text-xs text-zinc-500">{blocker}</p>}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="min-w-0 text-xs tabular-nums text-zinc-600">
                      {money(t.costMicros, currency)} · {plural(t.clicks, "click")} · {conversions(t.conversions)} conv.
                      {r.cpa !== null && ` · ${money(r.cpa, currency)} / conv.`}
                    </p>
                    <TermActions term={t} state={r.state} canPause={data.canPause} onPause={onPause} onUndo={onUndo} />
                  </div>
                </li>
              );
            })}
          </ul>
          {/* relative: keeps the sr-only header label inside the scroll box. */}
          <div className="relative hidden overflow-x-auto sm:block">
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200">
                  <SortHeader col="term" label="Search term" sort={sort} onSort={onSort} />
                  <SortHeader col="clicks" label="Clicks" sort={sort} onSort={onSort} right />
                  <SortHeader col="cost" label="Spend" sort={sort} onSort={onSort} right />
                  <SortHeader col="conversions" label="Conv." sort={sort} onSort={onSort} right />
                  <SortHeader col="cpa" label="Cost / conv." sort={sort} onSort={onSort} right />
                  <th scope="col" className={`${th} text-left`}>
                    Status
                  </th>
                  <th scope="col" className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const r = rowInfo(t);
                  return (
                    <tr key={t.key} className="border-b border-zinc-100 align-top">
                      <td className="min-w-[14rem] max-w-[24rem] py-2 pr-3 text-sm">
                        <p className="break-words font-medium text-zinc-900">{t.term}</p>
                        <p className="truncate text-xs text-zinc-500" title={r.meta}>
                          {r.meta}
                        </p>
                        {r.reason && <p className="text-xs text-zinc-600">{r.reason}</p>}
                      </td>
                      <td className={td}>{count(t.clicks)}</td>
                      <td className={td}>{money(t.costMicros, currency)}</td>
                      <td className={td}>{conversions(t.conversions)}</td>
                      <td className={td}>{r.cpa === null ? "n/a" : money(r.cpa, currency)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-sm">
                        <StatusBadge term={t} state={r.state} />
                      </td>
                      <td className="whitespace-nowrap py-2 text-right">
                        <TermActions term={t} state={r.state} canPause={data.canPause} onPause={onPause} onUndo={onUndo} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-zinc-500">
            <span>
              {start + 1}-{start + rows.length} of {count(sorted.length)}
            </span>
            {pages > 1 && (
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
                  Page {page + 1} of {pages}
                </span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={page >= pages - 1}
                  onClick={() => setPageFor({ rows: sorted, page: page + 1 })}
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

// Undo (a term paused on its own), Pause and Copy for one search term.
function TermActions({
  term,
  state,
  canPause,
  onPause,
  onUndo,
}: {
  term: Term;
  state: ReturnType<typeof termState>;
  canPause: boolean;
  onPause: (t: Term) => void;
  onUndo: (t: Term, n: Negative) => void;
}) {
  const blocker = pauseBlocker(term.channelType, term.term);
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      {canPause && state.kind === "paused" && state.negative.matchType === "EXACT" && (
        <button type="button" className={smallButton} onClick={() => onUndo(term, state.negative)}>
          Undo
        </button>
      )}
      {canPause && (state.kind === "review" || state.kind === "active") && (
        <button
          type="button"
          className={pauseButton}
          disabled={blocker !== null}
          title={blocker ?? `Add ${exactNegative(term.term)} as a negative keyword to ${term.campaignName}`}
          onClick={() => onPause(term)}
        >
          Pause
        </button>
      )}
      <CopyButton text={exactNegative(term.term)} label={`Copy ${exactNegative(term.term)} as a negative keyword`} />
    </div>
  );
}

function StatusBadge({ term, state }: { term: Term; state: ReturnType<typeof termState> }) {
  switch (state.kind) {
    case "paused": {
      const n = state.negative;
      const by = n.matchType === "PHRASE" ? ` by "${n.keyword}"` : "";
      return (
        <span
          className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700"
          title={`Added from this page${n.addedBy ? ` by ${n.addedBy}` : ""} on ${new Date(n.addedAt).toLocaleDateString()}.`}
        >
          Paused{by}
        </span>
      );
    }
    case "excluded":
      return (
        <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-500" title="Already a negative keyword in Google Ads.">
          Excluded
        </span>
      );
    case "review":
      return <FlagBadge flag={term.flag} />;
    default:
      return <span className="rounded bg-green-50 px-1.5 py-0.5 text-[11px] font-medium text-green-700">Active</span>;
  }
}

// The confirm step before anything changes in Google Ads (Pause and Undo).
function ConfirmChange({
  pending,
  data,
  accountNames,
  onConfirm,
  onClose,
}: {
  pending: Pending;
  data: Ok;
  accountNames: Map<string, string> | null;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Focus starts on Cancel, so a held or repeated Enter can't change the account.
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !working) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, working]);

  const where = (c: { customerId: string; campaignName: string }) =>
    accountNames ? `${c.campaignName} (${accountNames.get(c.customerId) ?? formatCustomerId(c.customerId)})` : c.campaignName;
  const one = pending.kind === "term" ? pending.term.customerId : pending.kind === "undo" && pending.negatives.length === 1 ? pending.negatives[0].customerId : "";
  const account = data.accounts.find((a) => a.customerId === one);
  const campaignOf = (n: Negative) => n.campaignName ?? `Campaign ${n.campaignId}`;

  let title: string;
  let content: React.ReactNode;
  if (pending.kind === "term") {
    const t = pending.term;
    title = "Pause this search term?";
    content = (
      <>
        <p>
          Adds <span className="font-semibold text-zinc-900">{exactNegative(t.term)}</span> as an exact match negative keyword to the campaign{" "}
          <span className="font-semibold text-zinc-900">{t.campaignName}</span>
          {account ? ` in ${accountName(account)}` : ""}. Your ads stop showing for this exact search.
        </p>
        <p className="mt-2">Undo on this page removes it again.</p>
      </>
    );
  } else if (pending.kind === "undo") {
    const negs = pending.negatives;
    const exact = negs[0]?.matchType === "EXACT";
    title = `Undo the pause on ${pending.what}?`;
    content = (
      <>
        <p>
          Removes the negative keyword <span className="font-semibold text-zinc-900">{pending.what}</span> from{" "}
          {negs.length === 1 ? (
            <>
              the campaign <span className="font-semibold text-zinc-900">{campaignOf(negs[0])}</span>
              {account ? ` in ${accountName(account)}` : ""}
            </>
          ) : (
            `these ${negs.length} campaigns`
          )}
          . Your ads can show for {exact ? "this exact search" : <>any search with &ldquo;{negs[0]?.keyword}&rdquo; in it</>} again.
        </p>
        {negs.length > 1 && (
          <ul className="mt-2 max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5">
            {negs.map((n) => (
              <li key={n.id}>{where({ customerId: n.customerId, campaignName: campaignOf(n) })}</li>
            ))}
          </ul>
        )}
        <p className="mt-2">Pause on this page adds it again.</p>
      </>
    );
  } else {
    const p = pending.pattern;
    const skipped = p.campaigns.filter((c) => pauseBlocker(c.channelType, p.text));
    title = `Pause the pattern ${phraseNegative(p.text)}?`;
    content = (
      <>
        <p>
          Adds <span className="font-semibold text-zinc-900">{phraseNegative(p.text)}</span> as a phrase match negative keyword to{" "}
          {pending.campaigns.length === 1 ? "this campaign" : `these ${pending.campaigns.length} campaigns`}. Your ads stop showing for any
          search with &ldquo;{p.text}&rdquo; in it.
        </p>
        <ul className="mt-2 max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5">
          {pending.campaigns.map((c) => (
            <li key={`${c.customerId}|${c.campaignId}`}>{where(c)}</li>
          ))}
        </ul>
        {skipped.length > 0 && (
          <p className="mt-2 text-zinc-500">
            Not changed: {skipped.map(where).join(", ")}. {pauseBlocker(skipped[0].channelType, p.text)}
          </p>
        )}
        {(p.convertingTerms > 0 || p.share >= CAUTION_SHARE) && (
          <p className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 text-amber-800">
            {p.convertingTerms > 0 && `It also blocks ${plural(p.convertingTerms, "search term")} that converted. `}
            {p.share >= CAUTION_SHARE && `It covers ${(p.share * 100).toFixed(0)}% of search term spend: make sure it isn't a word your customers use to find you.`}
          </p>
        )}
        <p className="mt-2">Undo on this page removes it again.</p>
      </>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-4 sm:items-center" onClick={() => !working && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-title"
        className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="pause-title" className="text-base font-semibold text-zinc-900">
          {title}
        </h2>
        <div className="mt-2 text-sm text-zinc-600">{content}</div>
        {error && <p className="mt-3 rounded-md bg-red-50 px-2 py-1.5 text-sm text-red-700">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onClose}
            disabled={working}
            className="rounded-md border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={working}
            onClick={async () => {
              setWorking(true);
              setError(null);
              const err = await onConfirm();
              setWorking(false);
              if (err) setError(err);
              else onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60"
          >
            {working && <Loader2 size={14} className="animate-spin" />}
            {pending.kind === "term" ? "Pause term" : pending.kind === "pattern" ? "Pause pattern" : "Undo pause"}
          </button>
        </div>
      </div>
    </div>
  );
}
