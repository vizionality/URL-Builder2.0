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
import { costPerConversion, criterionLabel, ctr, roas, type AdsAudienceRow } from "@/lib/ads-audiences";
import { ADS_USE_TEXT, adsUse, audienceSuggestions, type Suggestion } from "@/lib/audience-suggestions";
import { CopyButton } from "@/components/content/ui";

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
    body = (
      <div className="space-y-6">
        <Ga4Missing state={d.ga4} />
        <Suggestions data={d} />
        <AdsCard data={d} />
      </div>
    );
  } else {
    const demo = hasDemographics([...d.age, ...d.gender, ...d.interests]);
    body = (
      <div className={`space-y-6 transition-opacity ${report.loading ? "opacity-60" : ""}`}>
        <Suggestions data={d} />
        <Card
          title="Your GA4 audiences"
          description="The audiences set up in the client's GA4 property (past donors, newsletter sign-ups), with the client's bot filter. A visitor can be in several, so they don't add up to the site's total."
        >
          {d.audiences.length ? (
            <AudienceTable rows={d.audiences} label="Audience" data={d} withAds />
          ) : (
            <p className="text-sm text-zinc-600">
              No audience had sessions in these dates. Audiences made in GA4 (Admin, Audiences) count visitors from the day they&apos;re
              created, so a new one shows here once people join it.
            </p>
          )}
        </Card>
        <AdsCard data={d} />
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
        onExport={d && (d.ga4.state === "ok" || d.ads.state === "ok") ? () => downloadCsv(`audiences_${d.startDate}_${d.endDate}.csv`, audiencesCsv(d)) : undefined}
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

function AudienceTable({
  rows,
  label,
  data,
  compact,
  withAds,
}: {
  rows: AudienceRow[];
  label: string;
  data: AudiencesResponse;
  compact?: boolean;
  withAds?: boolean;
}) {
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
                {withAds && !r.placeholder && <AdsUseLine name={r.name} data={data} />}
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

// Google Ads: how each audience the ads use performed, from the synced rows.
function AdsCard({ data }: { data: AudiencesResponse }) {
  const to = useClientPath();
  const a = data.ads;
  const title = "Google Ads audiences";
  if (a.state === "none") return null;
  if (a.state !== "ok") {
    const text =
      a.state === "setup"
        ? "An admin needs to run supabase/migrations/20261220_ads_audiences.sql in Supabase."
        : a.state === "waiting"
          ? "Audience results load at the next Google Ads sync (overnight, or Sync now on the Google Ads setup page)."
          : a.state === "error"
            ? a.message
            : "";
    return (
      <Card title={title}>
        <p className="text-sm text-zinc-600">{text}</p>
        {a.state === "waiting" && (
          <Link href={to("/integrations/google-ads")} className="mt-3 inline-flex text-sm font-medium text-green-700 underline">
            Open Google Ads setup
          </Link>
        )}
      </Card>
    );
  }
  const notes = [
    a.dataStart && a.dataStart > data.startDate ? `Audience results start ${formatDay(a.dataStart)}, so earlier days aren't counted.` : null,
    a.dataEnd && a.dataEnd < data.endDate ? `Synced through ${formatDay(a.dataEnd)}.` : null,
    a.otherCurrency ? `${a.otherCurrency} account${a.otherCurrency === 1 ? " in another currency is" : "s in other currencies are"} left out.` : null,
    a.adGrants ? "Ad Grants spend is Google's grant, so judge those accounts by conversions rather than return on spend." : null,
    "Performance Max and Smart campaigns give no results per audience, so they aren't here.",
  ].filter(Boolean);
  return (
    <Card
      title={title}
      description={`How each audience the ads use performed, across ${a.accounts} account${a.accounts === 1 ? "" : "s"}, read from Google Ads at each sync (read-only).`}
    >
      {a.audiences.length ? (
        <AdsTable rows={a.audiences} currency={a.currency} withType />
      ) : (
        <p className="text-sm text-zinc-600">
          No audience got impressions in these dates. Audiences added to campaigns or ad groups (remarketing lists, customer lists,
          interest or in-market segments) show here once they run.
        </p>
      )}
      {(a.age.length > 0 || a.gender.length > 0) && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-zinc-900">Age in Google Ads</h3>
            <AdsTable rows={a.age} currency={a.currency} />
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-zinc-900">Gender in Google Ads</h3>
            <AdsTable rows={a.gender} currency={a.currency} />
          </div>
        </div>
      )}
      <ul className="mt-4 space-y-1 border-t border-zinc-100 pt-3 text-xs text-zinc-500">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </Card>
  );
}

function AdsTable({ rows, currency, withType }: { rows: AdsAudienceRow[]; currency: string | null; withType?: boolean }) {
  const money = (v: number | null) => (v === null ? "n/a" : formatMoney(v, currency, "text"));
  const withRoas = rows.some((r) => r.value > 0);
  if (!rows.length) return <p className="text-sm text-zinc-600">Nothing in these dates.</p>;
  return (
    <div className="overflow-x-auto">
      <table className={`w-full text-sm ${withType ? "min-w-[760px]" : ""}`}>
        <thead>
          <tr className="border-b border-zinc-200 text-left text-xs uppercase tracking-wide text-zinc-500">
            <th className="py-2 pr-3 font-medium">{withType ? "Audience" : "Group"}</th>
            <th className="py-2 pr-3 text-right font-medium">Spend</th>
            <th className="py-2 pr-3 text-right font-medium">Clicks</th>
            {withType && <th className="py-2 pr-3 text-right font-medium">CTR</th>}
            <th className="py-2 pr-3 text-right font-medium">Conversions</th>
            <th className="py-2 pr-3 text-right font-medium">Cost / conv.</th>
            {withRoas && <th className="py-2 text-right font-medium">ROAS</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const ro = roas(r);
            return (
              <tr key={r.key} className="border-b border-zinc-100 last:border-0">
                <td className="break-words py-2 pr-3">
                  <span className="font-medium text-zinc-900">{r.name}</span>
                  {withType && (
                    <span className="block text-xs text-zinc-500">
                      {criterionLabel(r.type)}, {r.campaigns} campaign{r.campaigns === 1 ? "" : "s"}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">{money(r.cost)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{count(r.clicks)}</td>
                {withType && <td className="py-2 pr-3 text-right tabular-nums">{pct(ctr(r))}</td>}
                <td className="py-2 pr-3 text-right tabular-nums">{r.conversions.toLocaleString("en-US", { maximumFractionDigits: 1 })}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{money(costPerConversion(r))}</td>
                {withRoas && <td className="py-2 text-right tabular-nums">{ro === null ? "n/a" : `${ro.toFixed(2)}x`}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Whether the ads use a GA4 audience, with its name to copy into a plan.
function AdsUseLine({ name, data }: { name: string; data: AudiencesResponse }) {
  const use = adsUse(name, data.ads);
  const tone = use === "used" ? "text-green-700" : use === "no_ads" ? "text-zinc-500" : "text-amber-700";
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
      {ADS_USE_TEXT[use] && <span className={tone}>{ADS_USE_TEXT[use]}</span>}
      <CopyButton text={name} label="Copy the name for a Campaign Plan's audience field" />
    </span>
  );
}

const KIND_STYLE: Record<Suggestion["kind"], string> = {
  grow: "border-green-200 bg-green-50",
  bid_up: "border-green-200 bg-green-50",
  find_more: "border-sky-200 bg-sky-50",
  cut_back: "border-amber-200 bg-amber-50",
  basis: "border-zinc-200 bg-zinc-50",
  not_enough: "border-zinc-200 bg-zinc-50",
};

// What to do next, worked out from the client's own numbers.
function Suggestions({ data }: { data: AudiencesResponse }) {
  const to = useClientPath();
  if (data.ga4.state !== "ok" && data.ads.state !== "ok") return null;
  const list = audienceSuggestions({
    ga4: data.ga4.state === "ok" ? data.audiences : null,
    site: data.ga4.state === "ok" ? (data.total?.cur ?? null) : null,
    ads: data.ads,
    money: (v) => formatMoney(v, data.ads.state === "ok" ? data.ads.currency : data.currency, "text"),
  });
  return (
    <Card
      title="Suggestions"
      description="Worked out from this client's numbers for these dates, with the reason for each. Suggestions only: nothing changes in Google Ads."
    >
      <ul className="space-y-3">
        {list.map((s, i) => (
          <li key={`${s.kind}-${s.audience ?? i}`} className={`rounded-md border px-3 py-2 ${KIND_STYLE[s.kind]}`}>
            <p className="font-medium text-zinc-900">{s.title}</p>
            <p className="mt-0.5 text-sm text-zinc-700">{s.why}</p>
            {s.action && <p className="mt-1 text-sm text-zinc-700">{s.action}</p>}
            {s.kind === "find_more" && (
              <Link href={to("/campaign-plans")} className="mt-1 inline-flex text-sm font-medium text-green-700 underline">
                Open Campaign Plans
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
