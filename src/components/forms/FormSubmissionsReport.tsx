"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { DateRangePicker, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatMoney } from "@/lib/google-ads-report";
import { bucketLabel, pctDelta, presetRange } from "@/lib/report";
import { getCached, setCached } from "@/lib/response-cache";
import { localToday } from "@/lib/dates";
import { currentClient, useClientList } from "@/lib/use-client-list";
import { splitClientPath } from "@/lib/client-slug";
import { CHANNEL_LABELS, type RoiSummary } from "@/lib/donation-roi";
import type { SubmissionGroup, SubmissionSummary, SubmissionTotals } from "@/lib/form-submissions";

type Ads = (RoiSummary & { google: boolean; meta: boolean; notes: string[]; currency: string | null }) | null;
type Data = { state: "setup" } | ({ state: "ok"; startDate: string; endDate: string; ads: Ads } & SubmissionSummary);

const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";
const n = (v: number) => v.toLocaleString("en-US");

// Form submissions (nonprofit clients): petitions, messages and calls to
// officials, surveys, sign-ups and forms from the client's CRM, by kind, page
// and campaign, and cost per sign-up against ad spend.
export function FormSubmissionsReport() {
  const to = useClientPath();
  const client = currentClient(useClientList(), splitClientPath(usePathname()).slug);
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: true, custom: presetRange("last28", today)! }));
  const range = resolveRange(dates, today);
  const url = api(`/api/form-submissions?startDate=${range.startDate}&endDate=${range.endDate > today ? today : range.endDate}`);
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
        if (!r.ok) return setState({ url, data: null, error: d.error ?? "Couldn't load form submissions." });
        setCached(url, d);
        setState({ url, data: d, error: null });
      })
      .catch((e) => !ac.signal.aborted && setState({ url, data: null, error: e instanceof Error ? e.message : "Couldn't load." }));
    return () => ac.abort();
  }, [url]);

  const d = state?.data ?? null;
  const ok = d?.state === "ok" ? d : null;

  function exportCsv() {
    if (!ok) return;
    downloadCsv(
      `form-submissions-by-campaign_${ok.startDate}_${ok.endDate}.csv`,
      ok.campaigns.map((c) => ({
        Campaign: c.label,
        "From a tagged link": c.tagged ? "Yes" : "No",
        Source: c.source ?? "",
        Medium: c.medium ?? "",
        Submissions: String(c.submissions),
        Supporters: String(c.supporters),
        "New supporters": String(c.newSupporters),
      }))
    );
  }

  let body: React.ReactNode;
  if (client && !client.nonprofit)
    body = (
      <Card title="Form submissions are for nonprofit clients">
        <p className="text-sm text-zinc-600">
          This client isn&apos;t marked as a nonprofit. Add Nonprofit to its organization types on the{" "}
          <Link href={to("/onboarding")} className="font-medium text-green-700 hover:underline">
            Onboarding page
          </Link>
          .
        </p>
      </Card>
    );
  else if (state?.error && !d) body = <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>;
  else if (!d)
    body = (
      <p className="flex items-center gap-2 py-16 text-sm text-zinc-400">
        <Loader2 size={18} className="animate-spin" /> Loading…
      </p>
    );
  else if (d.state === "setup")
    body = (
      <Card title="Form submissions aren't set up yet">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/20270105_form_submissions.sql in Supabase.</p>
      </Card>
    );
  else if (!d.totals.submissions && !d.previous.submissions)
    body = (
      <Card title="No form submissions here yet">
        <p className="mb-3 text-sm text-zinc-600">
          Connect the client&apos;s Engaging Networks account to see its petitions, sign-ups and other forms. No names, emails or addresses are kept.
        </p>
        <Link
          href={to("/integrations/donations")}
          className="inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
        >
          Connect Engaging Networks
        </Link>
      </Card>
    );
  else {
    const tiles: { label: string; key: keyof SubmissionTotals; hint?: string }[] = [
      { label: "Submissions", key: "submissions" },
      { label: "Supporters", key: "supporters", hint: "Different people who submitted." },
      { label: "New supporters", key: "newSupporters", hint: "Supporters whose record was created the day they submitted." },
    ];
    const money = (v: number | null) => (v == null ? "None" : formatMoney(v, d.ads?.currency ?? null));
    body = (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {tiles.map((t) => {
            const now = d.totals[t.key];
            const delta = pctDelta(now, d.previous[t.key]);
            return (
              <div key={t.key} className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm" title={t.hint}>
                <p className="text-xs text-zinc-500">{t.label}</p>
                <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900">{n(now)}</p>
                <p className={`mt-1 text-xs ${delta === null || delta === 0 ? "text-zinc-400" : delta > 0 ? "text-green-600" : "text-red-600"}`}>
                  {delta === null ? "No prior data" : `${delta > 0 ? "▲ " : delta < 0 ? "▼ " : ""}${Math.abs(delta).toFixed(1)}% vs previous period`}
                </p>
              </div>
            );
          })}
        </div>
        {d.ads && (
          <Card
            title="Cost per sign-up"
            description="Google Ads and Meta spend against submissions that came from their ads: a tagged ad link (utm_source and a paid utm_medium), matched to an ad campaign by utm_campaign."
          >
            {d.ads.notes.map((note) => (
              <p key={note} className="mb-2 text-sm text-amber-700">
                {note}
              </p>
            ))}
            {d.ads.channels.length ? (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-zinc-200">
                      <th className={`${th} text-left`}>Channel</th>
                      <th className={`${th} text-right`}>Spend</th>
                      <th className={`${th} text-right`}>Submissions</th>
                      <th className={`${th} text-right`}>Supporters</th>
                      <th className={`${th} text-right`}>Cost per submission</th>
                      <th className={`${th} text-right`}>Cost per new supporter</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.ads.channels.map((c) => (
                      <tr key={c.key} className="border-b border-zinc-100">
                        <td className="py-2 pr-3 text-sm text-zinc-700">
                          <span className="block">{CHANNEL_LABELS[c.channel]}</span>
                          {c.channel === "ad_grants" && <span className="block text-xs text-zinc-400">Google&apos;s free ad credit, not the client&apos;s money</span>}
                        </td>
                        <td className={td}>{money(c.spend)}</td>
                        <td className={td}>{n(c.donations)}</td>
                        <td className={td}>{n(c.donors)}</td>
                        <td className={td}>{money(c.costPerDonation)}</td>
                        <td className={td}>{money(c.costPerFirstTime)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {d.ads.channels.some((c) => c.spend > 0) && !d.ads.channels.some((c) => c.donations > 0) && (
              <p className="mt-2 text-sm text-zinc-500">
                No submissions in this range came from a tagged Google or Meta ad link. Tag the ads&apos; links (utm_source=google and utm_medium=cpc, or
                utm_source=facebook and utm_medium=paid_social) with utm_campaign set to the ad campaign&apos;s name.
              </p>
            )}
          </Card>
        )}
        <Card title="Submissions by day" description="Days in UTC.">
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.daily} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
                <CartesianGrid stroke="#f1f5f4" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(v: string) => bucketLabel(v, "day")} minTickGap={24} />
                <YAxis tick={{ fontSize: 11 }} width={48} allowDecimals={false} />
                <Tooltip labelFormatter={(l) => bucketLabel(String(l), "day")} formatter={(v) => [n(Number(v)), "Submissions"]} />
                <Bar dataKey="submissions" fill="#12b795" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="By kind of form">
            <GroupTable rows={d.kinds} first="Form" />
          </Card>
          <Card title="By page">
            <GroupTable rows={d.pages} first="Page" />
          </Card>
        </div>
        <Card title="By campaign" description="The utm_campaign the page link carried, else the page's name.">
          <GroupTable rows={d.campaigns} first="Campaign" />
        </Card>
      </div>
    );
  }

  return (
    <>
      <Header title="Form submissions" subtitle="Petitions, sign-ups and actions, by campaign" onExport={ok && ok.campaigns.length ? exportCsv : undefined} />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <Link href={to("/integrations/donations")} className="text-sm font-medium text-green-700 hover:underline">
            Form sources
          </Link>
          <div className="ml-auto">
            <DateRangePicker value={dates} today={today} onChange={setDates} />
          </div>
        </div>
        {body}
      </main>
    </>
  );
}

function GroupTable({ rows, first }: { rows: (SubmissionGroup & { tagged?: boolean; source?: string | null; medium?: string | null })[]; first: string }) {
  if (!rows.length) return <p className="py-8 text-center text-sm text-zinc-400">No submissions in this range.</p>;
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th className={`${th} text-left`}>{first}</th>
            <th className={`${th} text-right`}>Submissions</th>
            <th className={`${th} text-right`}>Supporters</th>
            <th className={`${th} text-right`}>New</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-zinc-100">
              <td className="max-w-[280px] py-2 pr-3 text-sm text-zinc-700">
                <span className={`block truncate ${r.tagged === false ? "italic text-zinc-500" : ""}`} title={r.label}>
                  {r.label}
                </span>
                {r.tagged && (r.source || r.medium) && <span className="block text-xs text-zinc-400">{[r.source, r.medium].filter(Boolean).join(" / ")}</span>}
              </td>
              <td className={td}>{n(r.submissions)}</td>
              <td className={td}>{n(r.supporters)}</td>
              <td className={td}>{n(r.newSupporters)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
