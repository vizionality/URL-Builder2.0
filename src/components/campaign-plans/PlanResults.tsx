"use client";

// The Results tab (`?tab=results`): the plan against what ran, from its first
// campaign's start to the client's last complete day. Each campaign's GA4
// sessions, engagement and key events by its name, and for Google Ads
// campaigns the synced spend, conversions and cost per conversion against the
// budget planned to date. Meta, LinkedIn and Microsoft Ads get GA4 only (the
// app doesn't sync their spend). Read when the tab opens, again after the plan
// changes or on Refresh; never stored.
import { useEffect } from "react";
import { Check, Download, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { PlatformChip, secondaryButton, smallButton } from "@/components/campaign-plans/ui";
import { api } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatMoney } from "@/lib/google-ads-report";
import { dateRangeText, dayText, planFileName } from "@/lib/campaign-plan-text";
import {
  engagementRate,
  paceLevel,
  resultsCsv,
  type CampaignRun,
  type PaceLevel,
  type PlanResultRow,
  type PlanResultsResponse,
} from "@/lib/campaign-plan-results";
import type { CampaignMetrics } from "@/lib/campaign-performance";
import type { PlanRecord } from "@/lib/campaign-plan-store";

export type ResultsLoad = { ok: true; data: PlanResultsResponse } | { ok: false; error: string; setup: boolean };

const card = "rounded-xl border border-zinc-200 bg-white p-5 shadow-sm";

const isResponse = (v: Record<string, unknown>): boolean =>
  typeof v.window === "object" && v.window !== null && Array.isArray(v.rows) && typeof v.totals === "object" && v.totals !== null;

const whole = (v: number) => Math.round(v).toLocaleString("en-US");
const tenth = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });
const percent = (v: number | null) => (v === null ? null : v.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 }));

function NA() {
  return <span className="text-zinc-400">n/a</span>;
}

// `load`: null until read (the page keeps it while the plan stays the same);
// `setLoad(null)` reads it again.
export function PlanResults({ rec, load, setLoad }: { rec: PlanRecord; load: ResultsLoad | null; setLoad: (load: ResultsLoad | null) => void }) {
  useEffect(() => {
    if (load !== null) return;
    let alive = true;
    fetch(api(`/api/campaign-plans/results?id=${encodeURIComponent(rec.id)}`))
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!alive) return;
        if (r.ok && isResponse(d)) setLoad({ ok: true, data: d as unknown as PlanResultsResponse });
        else setLoad({ ok: false, error: typeof d.error === "string" ? d.error : "Couldn't load the results. Try again.", setup: d.code === "setup" });
      })
      .catch(() => alive && setLoad({ ok: false, error: "Couldn't reach the app. Try again.", setup: false }));
    return () => {
      alive = false;
    };
  }, [load, rec.id, setLoad]);

  if (load === null) {
    return (
      <section className={card}>
        <div className="flex items-center gap-2 text-zinc-400">
          <Loader2 size={18} className="animate-spin" aria-hidden />
          <span className="text-sm">Reading GA4 and the synced Google Ads data…</span>
        </div>
      </section>
    );
  }
  if (!load.ok) {
    return (
      <div className={`flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm ${load.setup ? "border-amber-200 bg-amber-50 text-amber-900" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
        <span className="min-w-0 flex-1">{load.error}</span>
        {!load.setup && (
          <button type="button" onClick={() => setLoad(null)} className={smallButton}>
            Try again
          </button>
        )}
      </div>
    );
  }

  const r = load.data;
  const ok = r.window.state === "ok";
  const notices = ok ? noticesOf(r) : [];
  const exportCsv = () => downloadCsv(planFileName(rec.plan.title, "csv").replace(/\.csv$/, "-results.csv"), resultsCsv(r));

  return (
    <div className="space-y-4">
      <section className={card} aria-labelledby="results-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="results-title" className="text-base font-semibold text-zinc-900">
              Plan vs actual
            </h2>
            <p className="mt-1 text-sm text-zinc-600">{windowText(r)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setLoad(null)} className={secondaryButton}>
              <RefreshCw size={15} aria-hidden /> Refresh
            </button>
            {ok && r.rows.length > 0 && (
              <button type="button" onClick={exportCsv} className={secondaryButton}>
                <Download size={15} aria-hidden /> Export
              </button>
            )}
          </div>
        </div>
        {notices.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {notices.map((n) => (
              <li key={n} className="flex items-start gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
                <span>{n}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {ok && r.rows.length > 0 && (
        <>
          <Tiles r={r} />
          <ResultsTable r={r} />
        </>
      )}
    </div>
  );
}

function windowText(r: PlanResultsResponse): string {
  const w = r.window;
  if (w.state === "no_dates") return "Some campaigns have no start date (their own or the plan's): give each one a start date to see its results.";
  if (w.state === "not_started") return `Nothing has run yet: the first campaign starts on ${dayText(w.start)}, and results show once that day is over.`;
  if (w.state === "too_long") return `The plan runs from ${dayText(w.start)} to ${dayText(w.end)}, longer than the 3 years results read at once.`;
  const range = dateRangeText(w.start, w.end);
  return `${range}${w.end === r.through ? ", up to the last complete day" : ""}. Each campaign counts its own dates.`;
}

function noticesOf(r: PlanResultsResponse): string[] {
  const out: string[] = [];
  if (r.ga4.state === "not_connected") out.push("GA4 isn't connected for this client, so sessions and key events don't show.");
  else if (r.ga4.state === "no_property") out.push("This client has no GA4 property picked yet, so sessions and key events don't show.");
  else if (r.ga4.state === "error") out.push(r.ga4.message ?? "GA4 couldn't be read. Try again.");
  else if (r.ga4Cut) {
    out.push(
      "GA4 has more rows for this plan's campaign names and dates than the app reads at once, so some days are left out and the GA4 numbers here are low. Campaign Performance shows each campaign in full for a shorter range."
    );
  }
  const google = r.rows.some((x) => x.platform === "google");
  const ads = r.ads;
  if (google && ads) {
    if (ads.state === "none") out.push("No Google Ads account is linked to this client, so Google Ads spend doesn't show.");
    else if (ads.state === "setup") out.push("Google Ads data isn't set up in the app yet, so spend doesn't show.");
    else if (ads.state === "waiting") out.push("Google Ads is still syncing for the first time: spend shows once it's done.");
    else if (ads.state === "error") out.push(ads.message);
    else if (r.window.state === "ok") {
      const w = r.window;
      if (ads.dataStart && ads.dataStart > w.start) {
        out.push(`The synced Google Ads data starts on ${dayText(ads.dataStart)}, so spend before then isn't counted, and it's compared with the plan from that day.`);
      }
      if (ads.dataEnd && ads.dataEnd < w.start) {
        out.push("The synced Google Ads data doesn't have a complete day of these dates yet (each night's sync fills in the day before), so spend shows after the next one.");
      } else if (ads.dataEnd && ads.dataEnd < w.end) {
        out.push(`The synced Google Ads data is complete through ${dayText(ads.dataEnd)} (each night's sync fills in the day before), so spend runs to that day and is compared with the plan through it.`);
      }
      if (ads.currency && r.rows.some((x) => x.spendNote === "currency")) {
        out.push(`The Google Ads accounts report in ${ads.currency}, not the plan's ${r.currency}, so spend shows without comparing it with the budget.`);
      }
    }
  }
  return out;
}

const plannedTotal = (rows: PlanResultRow[]) => rows.reduce<number | null>((s, x) => (x.planned === null ? s : (s ?? 0) + x.planned), null);

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-sm">
      <p className="text-xs font-medium text-zinc-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-zinc-900">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}

function Tiles({ r }: { r: PlanResultsResponse }) {
  const t = r.totals;
  const money = (v: number | null) => (v === null ? <NA /> : formatMoney(v, r.currency, "card"));
  const planned = plannedTotal(r.rows);
  const google = r.rows.some((x) => x.platform === "google");
  const level = paceLevel(t.pace);
  // Without synced data the notice above says why.
  const spendSub =
    t.pace !== null && level ? (
      <Pace pace={t.pace} level={level} some={leftOut(t) > 0} />
    ) : t.spend !== null ? (
      "No budget to date to compare"
    ) : r.ads?.state === "ok" ? (
      "No synced campaign has these names"
    ) : undefined;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile label="Planned to date" value={money(t.plannedToDateAll)} sub={planned !== null ? `of ${formatMoney(planned, r.currency, "text")} for the dates` : undefined} />
      {google && <Tile label="Google Ads spend" value={money(t.spend)} sub={spendSub} />}
      {google && (
        <Tile
          label="Google Ads conversions"
          value={t.conversions === null ? <NA /> : tenth(t.conversions)}
          sub={t.costPerConversion !== null ? `${formatMoney(t.costPerConversion, r.currency, "text")} per conversion` : undefined}
        />
      )}
      <Tile
        label="GA4 sessions"
        value={t.ga4 ? whole(t.ga4.sessions) : <NA />}
        sub={t.ga4 && t.ga4.sessions > 0 ? `${percent(engagementRate(t.ga4))} engaged` : undefined}
      />
      <Tile
        label="GA4 key events"
        value={t.ga4 ? tenth(t.ga4.keyEvents) : <NA />}
        sub={t.ga4 && t.ga4.sessions > 0 ? `${percent(t.ga4.keyEvents / t.ga4.sessions)} of sessions` : undefined}
      />
    </div>
  );
}

const PACE: Record<PaceLevel, { label: string; className: string }> = {
  on_plan: { label: "on plan", className: "text-green-700" },
  under: { label: "under plan", className: "text-amber-700" },
  over: { label: "over plan", className: "text-rose-700" },
};

// The total's spend the pace leaves out: campaigns without a budget to date.
const leftOut = (t: PlanResultsResponse["totals"]) => (t.spend !== null && t.paceSpend !== null ? Math.max(0, t.spend - t.paceSpend) : 0);

// "92% of plan to date, on plan"; `some`: only the campaigns with a budget.
function Pace({ pace, level, some }: { pace: number; level: PaceLevel; some: boolean }) {
  const { label, className } = PACE[level];
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      {level === "on_plan" ? <Check size={12} aria-hidden /> : <TriangleAlert size={12} aria-hidden />}
      {`${Math.round(pace * 100)}% of plan to date${some ? " for campaigns with a budget" : ""}, ${label}`}
    </span>
  );
}

const RUN: Record<CampaignRun, { label: string; className: string }> = {
  not_started: { label: "Not started", className: "bg-zinc-100 text-zinc-600" },
  running: { label: "Running", className: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  ended: { label: "Ended", className: "bg-zinc-100 text-zinc-500" },
};

function ResultsTable({ r }: { r: PlanResultsResponse }) {
  const adsCurrency = r.ads?.state === "ok" ? r.ads.currency : null;
  const t = r.totals;
  const noMatch = r.rows.some((x) => x.spendNote === "no_match");
  const notSynced = r.rows.some((x) => x.spendNote === "not_google");
  const shared = r.rows.some((x) => x.sharedName);
  const unbudgeted = leftOut(t);
  const money = (v: number | null, currency: string | null = r.currency) => (v === null ? <NA /> : formatMoney(v, currency, "table"));
  const num = "px-3 py-3 text-right tabular-nums whitespace-nowrap";
  return (
    <section className="rounded-xl border border-zinc-200 bg-white shadow-sm" aria-label="Each campaign">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="border-b border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-500">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left">
                Campaign
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                Planned
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                Planned to date
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                Google Ads spend
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                Conversions
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                Cost per conv.
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                GA4 sessions
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                Engaged
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                Key events
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {r.rows.map((row) => (
              <tr key={row.campaignId} className="align-top">
                <th scope="row" className="px-4 py-3 text-left font-normal">
                  <span className="block font-medium text-zinc-900 wrap-anywhere">{row.name.trim() || "Campaign without a name"}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                    <PlatformChip platform={row.platform} />
                    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 font-medium ${RUN[row.run].className}`}>{RUN[row.run].label}</span>
                    <span>{dateRangeText(row.start, row.end)}</span>
                    {row.sharedName && (
                      <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">Shared name</span>
                    )}
                  </span>
                </th>
                <td className={num}>{money(row.planned)}</td>
                <td className={num}>{money(row.plannedToDate)}</td>
                <td className={num}>
                  <Spend row={row} adsCurrency={adsCurrency} />
                </td>
                <td className={num}>{row.ads ? tenth(row.ads.conversions) : <NA />}</td>
                <td className={num}>{money(row.costPerConversion, adsCurrency)}</td>
                <Ga4Cells m={row.ga4} className={num} />
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-zinc-200 bg-zinc-50 font-medium text-zinc-900">
            <tr className="align-top">
              <th scope="row" className="px-4 py-3 text-left">
                All campaigns
              </th>
              <td className={num}>{money(plannedTotal(r.rows))}</td>
              <td className={num}>{money(t.plannedToDateAll)}</td>
              <td className={num}>
                {t.spend === null ? (
                  <NA />
                ) : (
                  <>
                    {formatMoney(t.spend, r.currency, "table")}
                    {t.pace !== null && paceLevel(t.pace) && <PaceLine pace={t.pace} />}
                  </>
                )}
              </td>
              <td className={num}>{t.conversions === null ? <NA /> : tenth(t.conversions)}</td>
              <td className={num}>{money(t.costPerConversion)}</td>
              <Ga4Cells m={t.ga4} className={num} />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="space-y-1 border-t border-zinc-100 px-4 py-3 text-xs text-zinc-500">
        <p>
          {
            "Planned to date: each campaign's budget for its days so far (a monthly budget by the share of each month so far). Spend and conversions are the synced Google Ads campaigns with the same name; sessions, engaged sessions and key events are GA4's for sessions whose campaign is that name, with the client's bot filter."
          }
        </p>
        {noMatch && (
          <p>
            {
              "No match: no synced Google Ads campaign has this name in these dates. Give it the same name in Google Ads (capitals and spaces at the ends don't matter) to compare its spend."
            }
          </p>
        )}
        {notSynced && <p>Not synced: the app syncs Google Ads spend only. Other platforms show their visits from GA4.</p>}
        {shared && (
          <p>
            {
              "Shared name: GA4 sessions and Google Ads spend go by campaign name, so campaigns with the same name (capitals and spaces at the ends don't matter) each show them all, and All campaigns counts them once. Spend isn't compared with the plan for Google Ads campaigns that share a name."
            }
          </p>
        )}
        {t.pace !== null && unbudgeted > 0 && (
          <p>{`The total's pace leaves out ${formatMoney(unbudgeted, r.currency, "text")} spent by campaigns without a budget to date.`}</p>
        )}
      </div>
    </section>
  );
}

function PaceLine({ pace }: { pace: number }) {
  const level = paceLevel(pace);
  if (!level) return null;
  const { label, className } = PACE[level];
  return <span className={`block text-xs font-normal ${className}`}>{`${Math.round(pace * 100)}%, ${label}`}</span>;
}

function Spend({ row, adsCurrency }: { row: PlanResultRow; adsCurrency: string | null }) {
  if (row.spendNote === "not_google") return <span className="text-xs text-zinc-400">Not synced</span>;
  if (row.spendNote === "no_match") return <span className="text-xs font-medium text-amber-700">No match</span>;
  if (row.spend === null) return <NA />;
  return (
    <>
      {formatMoney(row.spend, adsCurrency, "table")}
      {row.pace !== null && <PaceLine pace={row.pace} />}
    </>
  );
}

function Ga4Cells({ m, className }: { m: CampaignMetrics | null; className: string }) {
  if (!m) {
    return (
      <>
        <td className={className}>
          <NA />
        </td>
        <td className={className}>
          <NA />
        </td>
        <td className={className}>
          <NA />
        </td>
      </>
    );
  }
  return (
    <>
      <td className={className}>{whole(m.sessions)}</td>
      <td className={className}>{percent(engagementRate(m)) ?? <NA />}</td>
      <td className={className}>{tenth(m.keyEvents)}</td>
    </>
  );
}
