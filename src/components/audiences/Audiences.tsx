"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { DateRangePicker, formatDay, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { useReport } from "@/components/campaigns/CampaignPerformance";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { localToday } from "@/lib/dates";
import { formatMoney } from "@/lib/google-ads-report";
import { presetRange } from "@/lib/report";
import {
  audiencesCsv,
  change,
  engagementRate,
  hasDemographics,
  keyEventRate,
  type AudienceMetrics,
  type AudienceRow,
  type AudiencesResponse,
} from "@/lib/audiences";

const count = (v: number) => Math.round(v).toLocaleString("en-US");
const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);

// Audiences page: who visits and converts. The client's GA4 audiences, then
// its visitors by age, gender and interest, from GA4 with its bot filter.
export function Audiences() {
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: false, custom: presetRange("last28", today)! }));
  const range = resolveRange(dates, today);
  const endDate = range.endDate > today ? today : range.endDate;
  const report = useReport<AudiencesResponse>(api(`/api/audiences?startDate=${range.startDate}&endDate=${endDate}`), "Couldn't load the audiences.");
  const d = report.last;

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
  } else if (d.ga4.state !== "ok") {
    body = <Ga4Missing state={d.ga4} />;
  } else {
    const demo = hasDemographics([...d.age, ...d.gender, ...d.interests]);
    body = (
      <div className={`space-y-6 transition-opacity ${report.loading ? "opacity-60" : ""}`}>
        <Card
          title="Your GA4 audiences"
          description="The audiences set up in the client's GA4 property (past donors, newsletter sign-ups), with the client's bot filter. A visitor can be in several, so they don't add up to the site's total."
        >
          {d.audiences.length ? (
            <AudienceTable rows={d.audiences} label="Audience" data={d} />
          ) : (
            <p className="text-sm text-zinc-600">
              No audience had sessions in these dates. Audiences made in GA4 (Admin, Audiences) count visitors from the day they&apos;re
              created, so a new one shows here once people join it.
            </p>
          )}
        </Card>
        {!demo && (
          <Card title="Age, gender and interests">
            <p className="text-sm text-zinc-600">
              GA4 has none for these dates. It fills them in only when Google signals is on in the property (Admin, Data collection), and
              it hides small groups to protect privacy, so smaller sites may see little here even then.
            </p>
          </Card>
        )}
        {demo && (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <Card title="Age" description="Visitors GA4 could place by age.">
                <AudienceTable rows={d.age} label="Age" data={d} compact />
              </Card>
              <Card title="Gender" description="Visitors GA4 could place by gender.">
                <AudienceTable rows={d.gender} label="Gender" data={d} compact />
              </Card>
            </div>
            <Card title="Interests" description="Google's interest categories for the visitors it could place, the 50 with the most sessions.">
              <AudienceTable rows={d.interests} label="Interest" data={d} />
            </Card>
            <p className="text-xs text-zinc-500">
              Age, gender and interests come from Google signals: GA4 hides small groups, and visitors it can&apos;t place show as unknown.
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <Header
        title="Audiences"
        subtitle="Who visits and converts, from GA4"
        onExport={d?.ga4.state === "ok" ? () => downloadCsv(`audiences_${d.startDate}_${d.endDate}.csv`, audiencesCsv(d)) : undefined}
      />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-end gap-2">
          {report.loading && d && <Loader2 size={16} className="animate-spin text-zinc-400" />}
          <DateRangePicker value={dates} today={today} onChange={setDates} />
        </div>
        {body}
      </main>
    </>
  );
}

function Ga4Missing({ state }: { state: AudiencesResponse["ga4"] }) {
  const to = useClientPath();
  return (
    <Card title={state.state === "error" ? "GA4 couldn't be read" : "Connect Google Analytics"}>
      <p className="mb-3 text-sm text-zinc-600">
        {state.state === "error" ? state.message : "The audiences come from the client's GA4 property, which isn't connected yet."}
      </p>
      {state.state !== "error" && (
        <Link href={to("/integrations/google-analytics")} className="inline-flex rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700">
          Open GA4 setup
        </Link>
      )}
    </Card>
  );
}

function Change({ cur, prev }: { cur: number; prev: number }) {
  const c = change(cur, prev);
  if (c === null) return null;
  return <span className={`ml-1 text-xs ${c >= 0 ? "text-green-700" : "text-rose-700"}`}>{`${c >= 0 ? "+" : ""}${Math.round(c * 100)}%`}</span>;
}

function AudienceTable({ rows, label, data, compact }: { rows: AudienceRow[]; label: string; data: AudiencesResponse; compact?: boolean }) {
  const revenue = rows.some((r) => r.cur.revenue > 0);
  const share = (m: AudienceMetrics) => (data.total?.cur.sessions ? m.sessions / data.total.cur.sessions : null);
  if (!rows.length) return <p className="text-sm text-zinc-600">Nothing in these dates.</p>;
  return (
    <div className="overflow-x-auto">
      <table className={`w-full text-sm ${compact ? "" : "min-w-[680px]"}`}>
        <thead>
          <tr className="border-b border-zinc-200 text-left text-xs uppercase tracking-wide text-zinc-500">
            <th className="py-2 pr-3 font-medium">{label}</th>
            {!compact && <th className="py-2 pr-3 text-right font-medium">Users</th>}
            <th className="py-2 pr-3 text-right font-medium">Sessions</th>
            {!compact && <th className="py-2 pr-3 text-right font-medium">Engagement</th>}
            <th className="py-2 pr-3 text-right font-medium">Key events</th>
            <th className="py-2 pr-3 text-right font-medium">Key event rate</th>
            {revenue && !compact && <th className="py-2 text-right font-medium">Revenue</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className={`border-b border-zinc-100 last:border-0 ${r.placeholder ? "text-zinc-500" : ""}`}>
              <td className="break-words py-2 pr-3">
                <span className={r.placeholder ? "" : "font-medium text-zinc-900"}>{r.name || "(empty)"}</span>
                {!compact && share(r.cur) !== null && <span className="block text-xs text-zinc-500">{pct(share(r.cur))} of sessions</span>}
              </td>
              {!compact && <td className="py-2 pr-3 text-right tabular-nums">{count(r.cur.users)}</td>}
              <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">
                {count(r.cur.sessions)}
                <Change cur={r.cur.sessions} prev={r.prev.sessions} />
              </td>
              {!compact && <td className="py-2 pr-3 text-right tabular-nums">{pct(engagementRate(r.cur))}</td>}
              <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">
                {count(r.cur.keyEvents)}
                <Change cur={r.cur.keyEvents} prev={r.prev.keyEvents} />
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">{pct(keyEventRate(r.cur))}</td>
              {revenue && !compact && <td className="py-2 text-right tabular-nums">{formatMoney(r.cur.revenue, data.currency, "text")}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-zinc-500">
        Changes compare with {formatDay(data.prevStart)} to {formatDay(data.prevEnd)}.
      </p>
    </div>
  );
}
