"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Loader2, Upload, X } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { DateRangePicker, resolveRange, type DateValue } from "@/components/dashboard/DateRangePicker";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatMoney } from "@/lib/google-ads-report";
import { bucketLabel, pctDelta, presetRange } from "@/lib/report";
import { clearCache, getCached, setCached } from "@/lib/response-cache";
import { localToday } from "@/lib/dates";
import { useEscape } from "@/lib/use-escape";
import { useMe } from "@/lib/use-me";
import { usePathname } from "next/navigation";
import { currentClient, useClientList } from "@/lib/use-client-list";
import { splitClientPath } from "@/lib/client-slug";
import { atLeast } from "@/lib/roles";
import { dateOrder } from "@/lib/bulk-import";
import { CHANNEL_LABELS, type RoiRow, type RoiSummary } from "@/lib/donation-roi";
import { guessColumns, readCsv, rowsToImport, type CsvField, type CsvRead, type DonationSummary, type DonationTotals } from "@/lib/donations";

type Ads = (RoiSummary & { google: boolean; meta: boolean; notes: string[] }) | null;
type Data = { state: "setup" } | ({ state: "ok"; startDate: string; endDate: string; ads: Ads } & DonationSummary);

const linkButton = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
const secondary = "inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";

// Donations (nonprofit clients): what the client raised, by campaign, from the
// donation platform it connected and the CSVs the team imported.
export function DonationsReport() {
  const to = useClientPath();
  const me = useMe();
  const canImport = me ? atLeast(me.role, "analyst") : false;
  const client = currentClient(useClientList(), splitClientPath(usePathname()).slug);
  const [today] = useState(localToday);
  const [dates, setDates] = useState<DateValue>(() => ({ preset: "last28", includeToday: true, custom: presetRange("last28", today)! }));
  const range = resolveRange(dates, today);
  const url = api(`/api/donations?startDate=${range.startDate}&endDate=${range.endDate > today ? today : range.endDate}`);
  const [state, setState] = useState<{ url: string; data: Data | null; error: string | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [reloads, setReloads] = useState(0);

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
        if (!r.ok) return setState({ url, data: null, error: d.error ?? "Couldn't load donations." });
        setCached(url, d);
        setState({ url, data: d, error: null });
      })
      .catch((e) => !ac.signal.aborted && setState({ url, data: null, error: e instanceof Error ? e.message : "Couldn't load." }));
    return () => ac.abort();
  }, [url, reloads]);

  const d = state?.data ?? null;
  const ok = d?.state === "ok" ? d : null;
  const currency = ok?.currency ?? null;
  const money = (v: number) => formatMoney(v, currency, "card");

  function exportCsv() {
    if (!ok) return;
    downloadCsv(
      `donations-by-campaign_${ok.startDate}_${ok.endDate}.csv`,
      ok.campaigns.map((c) => ({
        Campaign: c.label,
        "From a tagged link": c.tagged ? "Yes" : "No",
        Source: c.source ?? "",
        Medium: c.medium ?? "",
        Currency: currency ?? "",
        Raised: c.raised.toFixed(2),
        Donations: String(c.donations),
        Donors: String(c.donors),
        "First-time donors": String(c.firstTime),
        Recurring: String(c.recurring),
      }))
    );
  }

  let body: React.ReactNode;
  if (client && !client.nonprofit)
    body = (
      <Card title="Donations are for nonprofit clients">
        <p className="text-sm text-zinc-600">
          This client isn&apos;t marked as a nonprofit. To use Donations, add Nonprofit to its organization types on the{" "}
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
      <Card title="Donations aren't set up yet">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/20270101_donations.sql in Supabase.</p>
      </Card>
    );
  else if (!d.totals.donations && !(d.previous?.donations ?? 0))
    body = (
      <Card title="No donations here yet">
        <p className="mb-3 text-sm text-zinc-600">
          Connect the client&apos;s Givebutter, Donorbox or Bloomerang account, or import a CSV of donations from any platform.
          No names, emails or addresses are kept.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href={to("/integrations/donations")} className={linkButton}>
            Connect a platform
          </Link>
          {canImport && (
            <button type="button" onClick={() => setImporting(true)} className={secondary}>
              <Upload size={14} /> Import a CSV
            </button>
          )}
        </div>
      </Card>
    );
  else {
    const tiles: { label: string; key: keyof DonationTotals; money?: boolean }[] = [
      { label: "Raised", key: "raised", money: true },
      { label: "Donations", key: "donations" },
      { label: "Donors", key: "donors" },
      { label: "First-time donors", key: "firstTime" },
      { label: "Recurring donations", key: "recurring" },
    ];
    const untagged = d.campaigns.filter((c) => !c.tagged).reduce((n, c) => n + c.raised, 0);
    body = (
      <div className="space-y-4">
        {d.otherCurrencies > 0 && (
          <p className="text-sm text-zinc-500">{`${d.otherCurrencies} donation${d.otherCurrencies === 1 ? "" : "s"} in other currencies aren't counted here.`}</p>
        )}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {tiles.map((t) => {
            const now = d.totals[t.key];
            const before = d.previous ? d.previous[t.key] : null;
            const delta = before === null ? null : pctDelta(now, before);
            return (
              <div key={t.key} className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
                <p className="text-xs text-zinc-500">{t.label}</p>
                <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-zinc-900">{t.money ? money(now) : now.toLocaleString("en-US")}</p>
                <p className={`mt-1 text-xs ${delta === null || delta === 0 ? "text-zinc-400" : delta > 0 ? "text-green-600" : "text-red-600"}`}>
                  {delta === null ? "No prior data" : `${delta > 0 ? "▲ " : delta < 0 ? "▼ " : ""}${Math.abs(delta).toFixed(1)}% vs previous period`}
                </p>
              </div>
            );
          })}
        </div>
        {d.ads && <CostPerDonor ads={d.ads} money={(v) => formatMoney(v, currency)} />}
        <Card title="Raised by day" description="Days in UTC.">
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.daily} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
                <CartesianGrid stroke="#f1f5f4" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(v: string) => bucketLabel(v, "day")} minTickGap={24} />
                <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v) => formatMoney(Number(v), currency, "axis")} />
                <Tooltip labelFormatter={(l) => bucketLabel(String(l), "day")} formatter={(v) => [formatMoney(Number(v), currency), "Raised"]} />
                <Bar dataKey="raised" fill="#12b795" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card
          title="By campaign"
          description={`The utm_campaign the donation page link carried, else the platform's own campaign.${untagged > 0 ? ` ${money(untagged)} came without a tagged link.` : ""}`}
        >
          <CampaignTable rows={d.campaigns} money={(v) => formatMoney(v, currency)} />
        </Card>
      </div>
    );
  }

  return (
    <>
      <Header title="Donations" subtitle="What the client raised, by campaign" onExport={ok && ok.campaigns.length ? exportCsv : undefined} />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <Link href={to("/integrations/donations")} className="text-sm font-medium text-green-700 hover:underline">
            Donation sources
          </Link>
          {canImport && d?.state === "ok" && (
            <button type="button" onClick={() => setImporting(true)} className={secondary}>
              <Upload size={14} /> Import a CSV
            </button>
          )}
          <div className="ml-auto">
            <DateRangePicker value={dates} today={today} onChange={setDates} />
          </div>
        </div>
        {body}
      </main>
      {importing && (
        <ImportSheet
          onClose={() => setImporting(false)}
          onDone={() => {
            clearCache();
            setReloads((n) => n + 1);
          }}
        />
      )}
    </>
  );
}

// Ad spend against the donations ads brought: by channel, then by ad campaign.
function CostPerDonor({ ads, money }: { ads: NonNullable<Ads>; money: (v: number) => string }) {
  const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
  const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";
  const maybe = (v: number | null) => (v === null ? "None" : money(v));
  const ratio = (v: number | null) => (v === null ? "" : `${v.toFixed(2)}x`);
  const fromAds = ads.channels.reduce((n, c) => n + c.donations, 0);
  const spent = ads.channels.reduce((n, c) => n + c.spend, 0);
  const head = (first: string) => (
    <thead>
      <tr className="border-b border-zinc-200">
        <th className={`${th} text-left`}>{first}</th>
        <th className={`${th} text-right`}>Spend</th>
        <th className={`${th} text-right`}>Donations</th>
        <th className={`${th} text-right`}>Donors</th>
        <th className={`${th} text-right`}>Cost per donor</th>
        <th className={`${th} text-right`}>Cost per first-time donor</th>
        <th className={`${th} text-right`}>Raised</th>
        <th className={`${th} text-right`} title="Raised for each 1 of spend">
          Return
        </th>
      </tr>
    </thead>
  );
  const row = (r: RoiRow, label: React.ReactNode) => (
    <tr key={r.key} className="border-b border-zinc-100">
      <td className="max-w-[320px] py-2 pr-3 text-sm text-zinc-700">{label}</td>
      <td className={td}>{money(r.spend)}</td>
      <td className={td}>{r.donations.toLocaleString("en-US")}</td>
      <td className={td}>{r.donors.toLocaleString("en-US")}</td>
      <td className={td}>{maybe(r.costPerDonor)}</td>
      <td className={td}>{maybe(r.costPerFirstTime)}</td>
      <td className={td}>{money(r.raised)}</td>
      <td className={td}>{ratio(r.roas)}</td>
    </tr>
  );
  return (
    <Card
      title="Cost per donor"
      description="Google Ads and Meta spend against donations that came from their ads: a utm_source of Google, Facebook or Instagram with a paid utm_medium (cpc, paid, paid_social and the like), matched to an ad campaign by utm_campaign."
    >
      <div className="space-y-4">
        {ads.notes.map((n) => (
          <p key={n} className="text-sm text-amber-700">
            {n}
          </p>
        ))}
        {ads.channels.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full">
              {head("Channel")}
              <tbody>
                {ads.channels.map((c) =>
                  row(
                    c,
                    <>
                      <span className="block">{c.label}</span>
                      {c.channel === "ad_grants" && <span className="block text-xs text-zinc-400">Google&apos;s free ad credit, not the client&apos;s money</span>}
                    </>
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
        {spent > 0 && fromAds === 0 && (
          <p className="text-sm text-zinc-500">
            No donations in this range came from a tagged Google or Meta ad link. Tag the ads&apos; links (for example utm_source=google and utm_medium=cpc, or
            utm_source=facebook and utm_medium=paid_social), with utm_campaign set to the ad campaign&apos;s name, so donations can be matched.
          </p>
        )}
        {ads.unmatched > 0 && (
          <p className="text-sm text-zinc-500">
            {`${ads.unmatched.toLocaleString("en-US")} donation${ads.unmatched === 1 ? "" : "s"} from ads had a utm_campaign that doesn't match an ad campaign's name, so ${ads.unmatched === 1 ? "it counts" : "they count"} for the channel only.`}
          </p>
        )}
        {ads.byName > 0 && (
          <p className="text-sm text-zinc-500">
            {`Includes ${ads.byName.toLocaleString("en-US")} Bloomerang gift${ads.byName === 1 ? "" : "s"} counted for an ad campaign because ${ads.byName === 1 ? "its" : "their"} appeal, campaign or fund has the same name (Bloomerang keeps no UTM fields). Likely from the ads, not certain: the same appeal can also bring in gifts by mail or email.`}
          </p>
        )}
        {ads.campaigns.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-medium text-zinc-800">By ad campaign</p>
            <div className="max-h-96 overflow-auto">
              <table className="w-full">
                {head("Ad campaign")}
                <tbody>
                  {ads.campaigns.map((c) =>
                    row(
                      c,
                      <>
                        <span className="block truncate" title={c.label}>
                          {c.label}
                        </span>
                        <span className="block text-xs text-zinc-400">{CHANNEL_LABELS[c.channel]}</span>
                      </>
                    )
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function CampaignTable({ rows, money }: { rows: DonationSummary["campaigns"]; money: (v: number) => string }) {
  if (!rows.length) return <p className="py-8 text-center text-sm text-zinc-400">No donations in this range.</p>;
  const th = "whitespace-nowrap py-2 pr-3 text-xs font-semibold text-zinc-500";
  const td = "whitespace-nowrap py-2 pr-3 text-right text-sm tabular-nums text-zinc-700";
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-200">
            <th className={`${th} text-left`}>Campaign</th>
            <th className={`${th} text-right`}>Raised</th>
            <th className={`${th} text-right`}>Donations</th>
            <th className={`${th} text-right`}>Donors</th>
            <th className={`${th} text-right`}>First-time</th>
            <th className={`${th} text-right`}>Recurring</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.key} className="border-b border-zinc-100">
              <td className="max-w-[320px] py-2 pr-3 text-sm text-zinc-700">
                <span className={`block truncate ${c.tagged ? "" : "italic text-zinc-500"}`} title={c.label}>
                  {c.label}
                </span>
                {c.tagged && (c.source || c.medium) && <span className="block text-xs text-zinc-400">{[c.source, c.medium].filter(Boolean).join(" / ")}</span>}
              </td>
              <td className={td}>{money(c.raised)}</td>
              <td className={td}>{c.donations.toLocaleString("en-US")}</td>
              <td className={td}>{c.donors.toLocaleString("en-US")}</td>
              <td className={td}>{c.firstTime.toLocaleString("en-US")}</td>
              <td className={td}>{c.recurring.toLocaleString("en-US")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const FIELD_LABELS: Record<CsvField, string> = {
  id: "Donation ID",
  date: "Date",
  amount: "Amount",
  currency: "Currency",
  recurring: "Recurring",
  email: "Donor email (turned into a code, not kept)",
  campaign: "Platform campaign or appeal",
  utm_source: "utm_source",
  utm_medium: "utm_medium",
  utm_campaign: "utm_campaign",
  utm_content: "utm_content",
  utm_term: "utm_term",
  url: "Donation page link (UTMs read from it)",
};

const PART = 5000;

// Import a CSV: the browser reads the file, guesses which column is which
// (Givebutter, Donorbox and Bloomerang headers known), and sends only the
// mapped cells, 5,000 rows at a time.
function ImportSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<{ name: string; read: CsvRead } | null>(null);
  const [columns, setColumns] = useState<Partial<Record<CsvField, number>>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEscape(onClose, !busy);
  const ready = file && !file.read.error && columns.date !== undefined && columns.amount !== undefined;
  const rows = useMemo(() => (file && !file.read.error ? rowsToImport(file.read, columns) : []), [file, columns]);

  async function choose(f: File | undefined) {
    setNote(null);
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return setNote({ ok: false, text: "That file is over 20 MB. Export a shorter date range." });
    const read = readCsv(await f.text());
    setFile({ name: f.name, read });
    setColumns(read.error ? {} : guessColumns(read.header));
  }

  async function run() {
    if (!file || !ready) return;
    setBusy(true);
    setNote(null);
    // Day first only when a date can only be read that way (31/12/2026).
    const order = dateOrder(rows.map((r) => r.date ?? "").filter(Boolean));
    let saved = 0;
    let skipped = 0;
    try {
      for (let i = 0; i < rows.length; i += PART) {
        const r = await fetch(api("/api/donations/import"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rows: rows.slice(i, i + PART), order, file: file.name, last: i + PART >= rows.length }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't import.");
        saved += d.saved ?? 0;
        skipped += d.skipped ?? 0;
      }
      setNote({ ok: true, text: `Imported ${saved.toLocaleString("en-US")} donations${skipped ? `; ${skipped} rows had no date or amount and were skipped` : ""}.` });
      onDone();
    } catch (e) {
      setNote({ ok: false, text: `${e instanceof Error ? e.message : "Couldn't import."}${saved ? ` ${saved} were imported before that.` : ""}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Import donations" className="flex h-full w-full max-w-lg flex-col bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-4">
          <h2 className="text-base font-semibold text-zinc-900">Import donations</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded p-1 text-zinc-400 hover:bg-zinc-100">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          <p className="text-zinc-600">
            Export donations from Givebutter, Donorbox, Bloomerang or any platform as a CSV. Importing the same file again updates it instead of adding
            twice. Names and addresses are never read, and each email becomes a one-way donor code.
          </p>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-zinc-300 px-4 py-3 text-zinc-700 hover:bg-zinc-50">
            <Upload size={16} /> {file ? file.name : "Choose a CSV file"}
            <input type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" onChange={(e) => void choose(e.target.files?.[0])} />
          </label>
          {file?.read.error && <p className="text-red-700">{file.read.error}</p>}
          {file && !file.read.error && (
            <>
              <p className="text-zinc-600">{`${file.read.rows.length.toLocaleString("en-US")} rows. Check which column is which (Date and Amount are needed):`}</p>
              <div className="space-y-2">
                {(Object.keys(FIELD_LABELS) as CsvField[]).map((f) => (
                  <label key={f} className="flex items-center justify-between gap-3">
                    <span className="text-zinc-700">{FIELD_LABELS[f]}</span>
                    <select
                      value={columns[f] ?? ""}
                      onChange={(e) =>
                        setColumns((c) => {
                          const next = { ...c };
                          if (e.target.value === "") delete next[f];
                          else next[f] = Number(e.target.value);
                          return next;
                        })
                      }
                      className="max-w-[55%] rounded-md border border-zinc-200 px-2 py-1 text-sm"
                    >
                      <option value="">Not in the file</option>
                      {file.read.header.map((h, i) => (
                        <option key={i} value={i}>
                          {h || `Column ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </>
          )}
          {note && <p className={note.ok ? "text-green-700" : "text-red-700"}>{note.text}</p>}
        </div>
        <div className="flex items-center gap-2 border-t border-zinc-100 px-5 py-4">
          <button type="button" onClick={() => void run()} disabled={!ready || busy} className={linkButton}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Import
          </button>
          <button type="button" onClick={onClose} disabled={busy} className={secondary}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
