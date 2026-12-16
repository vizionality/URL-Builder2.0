"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import {
  ArrowUpRight,
  Check,
  CircleCheck,
  CirclePause,
  Coins,
  Loader2,
  MousePointerClick,
  PlugZap,
  Radar,
  RefreshCw,
  RotateCcw,
  TrendingDown,
  TrendingUp,
  Unplug,
  Wallet,
  HeartPulse,
  ListChecks,
  Binoculars,
} from "lucide-react";
import { api, useClientPath } from "@/lib/client-scope";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";
import { GoogleAdsIcon, GoogleAnalyticsIcon, SearchConsoleIcon } from "@/components/integrations/IntegrationIcons";
import {
  SOURCE_LABELS,
  activeCount,
  anomalyPill,
  anomalyWhen,
  filterAnomalies,
  shortDate,
  type Anomaly,
  type AnomalyKind,
  type AnomalyPlatform,
  type AnomalySource,
  type AnomalyView,
  type Ga4MetricId,
} from "@/lib/anomalies";

type SourceState = { state: string; checkedThrough: string | null };

export type AnomaliesData = {
  ranAt: string;
  anomalies: Anomaly[];
  sources: { ga4: SourceState; googleAds: SourceState & { accounts: number } };
  // "setup": the acknowledgements table hasn't been created yet.
  acks: "ok" | "setup";
};

type FeedState = { loading: boolean; error: string | null; data: AnomaliesData | null };

// Loads the feed the first time the tab is opened and keeps it while the
// person switches between Signals tabs; reload() checks again.
export function useAnomalies(enabled: boolean) {
  const [state, setState] = useState<FeedState>({ loading: false, error: null, data: null });
  const request = useRef(0);
  const started = useRef(false);

  const load = useCallback(() => {
    const id = ++request.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(api("/api/anomalies"))
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ?? "Couldn't check for anomalies.");
        return d as AnomaliesData;
      })
      .then((d) => {
        if (request.current === id) setState({ loading: false, error: null, data: d });
      })
      .catch((e) => {
        if (request.current === id) setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : "Couldn't check for anomalies." }));
      });
  }, []);

  useEffect(() => {
    if (!enabled || started.current) return;
    started.current = true;
    load();
  }, [enabled, load]);

  // One alert changed in place (acknowledged or reopened).
  const update = useCallback((id: string, patch: Partial<Anomaly>) => {
    setState((s) => (s.data ? { ...s, data: { ...s.data, anomalies: s.data.anomalies.map((a) => (a.id === id ? { ...a, ...patch } : a)) } } : s));
  }, []);

  return { ...state, reload: load, update };
}

type IconType = ComponentType<{ size?: number; className?: string }>;

const KIND_ICONS: Record<AnomalyKind, IconType> = {
  ga4_drop: TrendingDown,
  ga4_spike: TrendingUp,
  ga4_tracking: Unplug,
  ga4_no_data: Unplug,
  ads_overspend: Wallet,
  ads_campaign_stopped: CirclePause,
  ads_account_stopped: CirclePause,
  ads_ctr_drop: MousePointerClick,
  ads_cpc_jump: Coins,
  ads_cpa_jump: Coins,
  ads_tracking: Unplug,
  grants_ctr: HeartPulse,
  grants_conversions: HeartPulse,
  grants_structure: HeartPulse,
  grants_checklist: ListChecks,
  competitor_new_ads: Binoculars,
  connection_login: PlugZap,
  connection_ga4: PlugZap,
  connection_ads: PlugZap,
  connection_ads_stale: RefreshCw,
};

// Left edge, icon tile and pill colors.
const TONES = {
  critical: { bar: "bg-red-500", tile: "bg-red-50 text-red-600", pill: "bg-red-50 text-red-700 ring-red-600/20" },
  warning: { bar: "bg-amber-400", tile: "bg-amber-50 text-amber-600", pill: "bg-amber-50 text-amber-800 ring-amber-600/20" },
  info: { bar: "bg-sky-500", tile: "bg-sky-50 text-sky-600", pill: "bg-sky-50 text-sky-700 ring-sky-600/20" },
  resolved: { bar: "bg-green-500", tile: "bg-green-50 text-green-600", pill: "bg-green-50 text-green-700 ring-green-600/20" },
  acknowledged: { bar: "bg-zinc-300", tile: "bg-zinc-100 text-zinc-500", pill: "bg-zinc-100 text-zinc-600 ring-zinc-500/20" },
};

// Competitor Ads has no product logo: the sidebar's binoculars in a green tile.
function CompetitorsIcon({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center justify-center rounded-md bg-green-50 text-green-700 ${className ?? ""}`}>
      <Binoculars className="h-3/5 w-3/5" aria-hidden />
    </span>
  );
}

const PLATFORMS: Record<AnomalyPlatform, { label: string; Icon: ComponentType<{ className?: string }> }> = {
  ga4: { label: "Google Analytics", Icon: GoogleAnalyticsIcon },
  google_ads: { label: "Google Ads", Icon: GoogleAdsIcon },
  search_console: { label: "Search Console", Icon: SearchConsoleIcon },
  competitors: { label: "Competitor Ads", Icon: CompetitorsIcon },
};

function AnomalyCard({
  a,
  canAck,
  busy,
  onAck,
  onViewMetric,
}: {
  a: Anomaly;
  canAck: boolean;
  busy: boolean;
  onAck: (on: boolean) => void;
  onViewMetric: (metric: Ga4MetricId) => void;
}) {
  const to = useClientPath();
  const acked = Boolean(a.acknowledgedAt);
  const tone = TONES[acked ? "acknowledged" : a.status === "resolved" ? "resolved" : a.severity];
  const Icon = a.status === "resolved" && !acked ? CircleCheck : KIND_ICONS[a.kind];
  const platform = PLATFORMS[a.platform];
  const button = "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";

  return (
    <li className="relative overflow-hidden rounded-lg border border-zinc-200 bg-white">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${tone.bar}`} />
      <div className={`flex flex-col gap-3 py-4 pl-5 pr-4 sm:flex-row sm:items-start ${acked ? "opacity-75" : ""}`}>
        <div className="flex min-w-0 flex-1 gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tone.tile}`}>
            <Icon size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-zinc-900">{a.title}</h3>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset ${tone.pill}`}>{anomalyPill(a)}</span>
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-zinc-500">
              <platform.Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{platform.label}</span>
              {a.account && <span className="break-all">· {a.account}</span>}
              {a.subject && <span className="break-all">· {a.subject}</span>}
            </p>
            <p className="mt-2 text-sm text-zinc-600">
              <span className="font-medium text-zinc-800">Why: </span>
              {a.detail}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {a.link.kind === "metric" ? (
                <button type="button" className={button} onClick={() => a.link.kind === "metric" && onViewMetric(a.link.metric)}>
                  View chart <ArrowUpRight size={13} />
                </button>
              ) : (
                <Link href={to(a.link.path)} className={button}>
                  {a.link.label} <ArrowUpRight size={13} />
                </Link>
              )}
              {acked ? (
                <>
                  <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
                    <Check size={13} /> Acknowledged{a.acknowledgedBy ? ` by ${a.acknowledgedBy}` : ""} on {shortDate(a.acknowledgedAt!.slice(0, 10))}
                  </span>
                  {canAck && (
                    <button type="button" className={button} disabled={busy} onClick={() => onAck(false)}>
                      <RotateCcw size={13} /> Reopen
                    </button>
                  )}
                </>
              ) : (
                canAck &&
                a.ackable && (
                  <button type="button" className={button} disabled={busy} onClick={() => onAck(true)}>
                    {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Acknowledge
                  </button>
                )
              )}
            </div>
          </div>
        </div>
        <div className="shrink-0 pl-12 sm:pl-0 sm:text-right">
          {a.figure && <p className="text-lg font-semibold tabular-nums text-zinc-900">{a.figure}</p>}
          {a.figureNote && <p className="text-xs text-zinc-500">{a.figureNote}</p>}
          <p className="mt-1 text-xs text-zinc-400">{anomalyWhen(a)}</p>
        </div>
      </div>
    </li>
  );
}

const GA4_STATES: Record<string, string> = {
  not_connected: "Google Analytics isn't connected for this client.",
  no_property: "No GA4 property is selected for this client.",
  expired: "The Google login for Google Analytics needs reconnecting.",
  no_access: "The Google login can't read this GA4 property.",
  error: "Couldn't reach Google Analytics. Check again shortly.",
};

const ADS_STATES: Record<string, string> = {
  no_accounts: "No Google Ads accounts are linked to this client.",
  waiting: "Google Ads is linked; alerts start after the first sync.",
  setup: "Google Ads isn't set up yet (its database tables are missing).",
  error: "Couldn't read the synced Google Ads data. Check again shortly.",
};

function SourcesLine({ data }: { data: AnomaliesData }) {
  const to = useClientPath();
  const { ga4, googleAds } = data.sources;
  const accounts = `${googleAds.accounts} account${googleAds.accounts === 1 ? "" : "s"}`;
  const items = [
    {
      key: "ga4",
      text:
        ga4.state === "ok" && ga4.checkedThrough
          ? `Google Analytics checked through ${shortDate(ga4.checkedThrough)}.`
          : (GA4_STATES[ga4.state] ?? "Google Analytics wasn't checked."),
      fix: ga4.state === "ok" || ga4.state === "error" ? null : "/integrations/google-analytics",
    },
    {
      key: "ads",
      text:
        googleAds.state === "ok" && googleAds.checkedThrough
          ? `Google Ads (${accounts}) checked through ${shortDate(googleAds.checkedThrough)}.`
          : (ADS_STATES[googleAds.state] ?? "Google Ads wasn't checked."),
      fix: googleAds.state === "no_accounts" ? "/integrations/google-ads" : null,
    },
  ];
  return (
    <ul className="space-y-1 text-xs text-zinc-500">
      {items.map((i) => (
        <li key={i.key}>
          {i.text}{" "}
          {i.fix && (
            <Link href={to(i.fix)} className="font-medium text-green-700 hover:underline">
              Set up
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

const CHECKS: { title: string; items: string[] }[] = [
  {
    title: "Google Analytics",
    items: [
      "Lasting shifts in sessions, conversions and conversion rate (the same detector as the charts).",
      "Conversions at zero while sessions keep coming in.",
      "Days with no data at all.",
    ],
  },
  {
    title: "Google Ads",
    items: [
      "A campaign spending 50% or more above its usual day for that weekday.",
      "A campaign, or the whole account, that stops spending.",
      "Click-through rate down 25% or more over the last 7 days.",
      "Cost per click up 40% or more, cost per conversion up 50% or more.",
      "Conversions at zero for 3 days or more while clicks continue.",
    ],
  },
  {
    title: "Connections",
    items: ["Google logins to reconnect, lost GA4 access, Ads accounts that can't sync and Ads data older than a day and a half."],
  },
];

const VIEWS: { id: AnomalyView; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "acknowledged", label: "Acknowledged" },
  { id: "all", label: "All" },
];

export function AnomalyFeed({
  loading,
  error,
  data,
  reload,
  update,
  onViewMetric,
}: FeedState & {
  reload: () => void;
  update: (id: string, patch: Partial<Anomaly>) => void;
  onViewMetric: (metric: Ga4MetricId) => void;
}) {
  const me = useMe();
  const canAck = Boolean(me && atLeast(me.role, "analyst"));
  const [view, setView] = useState<AnomalyView>("open");
  const [source, setSource] = useState<AnomalySource | "all">("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Acknowledged from the Open list this check: they stay in place (with
  // Reopen) until the next check, instead of jumping away.
  const [kept, setKept] = useState<{ ranAt: string; ids: string[] }>({ ranAt: "", ids: [] });

  const all = data?.anomalies ?? [];
  const keptIds = data && kept.ranAt === data.ranAt ? kept.ids : [];
  const shown = all.filter(
    (a) => filterAnomalies([a], view, source).length > 0 || (view === "open" && keptIds.includes(a.id) && (source === "all" || a.source === source))
  );
  const counts: Record<AnomalyView, number> = {
    open: filterAnomalies(all, "open", source).length,
    acknowledged: filterAnomalies(all, "acknowledged", source).length,
    all: filterAnomalies(all, "all", source).length,
  };
  const active = activeCount(all);

  async function setAck(a: Anomaly, on: boolean) {
    setBusy(a.id);
    setActionError(null);
    try {
      const res = await fetch(api("/api/anomalies/ack"), {
        method: on ? "POST" : "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: a.id, through: a.lastSeenOn }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Couldn't save that. Try again.");
      update(a.id, { acknowledgedAt: on ? (d.acknowledgedAt ?? new Date().toISOString()) : null, acknowledgedBy: on ? (d.acknowledgedBy ?? null) : null });
      if (on && view === "open" && data) setKept((k) => ({ ranAt: data.ranAt, ids: [...(k.ranAt === data.ranAt ? k.ids : []), a.id] }));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't save that. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-50 text-green-700">
            <Radar size={20} />
          </span>
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Anomaly Detection</h2>
            <p className="text-sm text-zinc-500">Unusual changes in Google Analytics and Google Ads</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-green-200 bg-green-50 px-3 py-1 text-xs font-medium text-green-800">
          <span className="relative flex h-2 w-2">
            {!loading && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" />}
            <span className="relative inline-flex h-2 w-2 rounded-full bg-green-500" />
          </span>
          {loading ? "Checking…" : "Monitoring"}
          {!loading && data && (
            <span className="font-normal text-green-700">
              · checked {new Date(data.ranAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </span>
          )}
        </span>
      </div>

      {!data ? (
        <div className="px-5 py-10">
          {error ? (
            <div className="text-center">
              <p className="text-sm text-red-600">{error}</p>
              <button type="button" onClick={reload} className="mt-3 rounded-md border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50">
                Try again
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 text-zinc-400">
              <Loader2 size={18} className="animate-spin" />
              <span className="text-sm">Checking Google Analytics and Google Ads…</span>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Flagged alerts <span className="text-zinc-300">·</span> <span className={active ? "text-red-600" : "text-zinc-700"}>{active} active</span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border border-zinc-200 p-0.5" role="group" aria-label="Show">
                {VIEWS.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setView(v.id)}
                    aria-pressed={view === v.id}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${view === v.id ? "bg-green-600 text-white" : "text-zinc-600 hover:bg-zinc-50"}`}
                  >
                    {v.label} <span className={view === v.id ? "text-green-100" : "text-zinc-400"}>{counts[v.id]}</span>
                  </button>
                ))}
              </div>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value as AnomalySource | "all")}
                aria-label="Source"
                className="rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-xs text-zinc-700"
              >
                <option value="all">All sources</option>
                {(Object.keys(SOURCE_LABELS) as AnomalySource[]).map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {(error || actionError) && <p className="px-5 pt-3 text-sm text-red-600">{actionError ?? error}</p>}
          {data.acks === "setup" && canAck && (
            <p className="mx-5 mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Acknowledging Google Ads and tracking alerts needs a one-time database update: run supabase/migrations/20261006_anomaly_acks.sql in Supabase.
            </p>
          )}

          <div className="p-5">
            {shown.length ? (
              <ul className="space-y-3">
                {shown.map((a) => (
                  <AnomalyCard key={a.id} a={a} canAck={canAck} busy={busy === a.id} onAck={(on) => setAck(a, on)} onViewMetric={onViewMetric} />
                ))}
              </ul>
            ) : (
              <div className="rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-4 py-10 text-center">
                <CircleCheck size={22} className="mx-auto text-green-600" />
                <p className="mt-2 text-sm font-medium text-zinc-800">
                  {view === "acknowledged" ? "Nothing acknowledged" : view === "open" ? "All clear" : "No alerts"}
                </p>
                <p className="mt-1 text-sm text-zinc-500">
                  {view === "acknowledged"
                    ? "Alerts someone has acknowledged show up here."
                    : "Nothing unusual in the data that was checked."}
                </p>
              </div>
            )}
          </div>

          <div className="space-y-3 border-t border-zinc-100 px-5 py-4">
            <SourcesLine data={data} />
            <details className="text-xs text-zinc-500">
              <summary className="cursor-pointer font-medium text-zinc-600">What&apos;s checked</summary>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                {CHECKS.map((c) => (
                  <div key={c.title}>
                    <p className="font-medium text-zinc-700">{c.title}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {c.items.map((i) => (
                        <li key={i}>{i}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              <p className="mt-3">
                Alerts are worked out each time this tab loads and resolve on their own once the numbers are back to normal. The app only reads your
                data: it never pauses, changes or creates anything in Google Ads.
              </p>
            </details>
          </div>
        </>
      )}
    </div>
  );
}
