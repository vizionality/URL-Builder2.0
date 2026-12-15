"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, CircleHelp, Clock, ExternalLink, Loader2, XCircle, AlertTriangle } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { Notice, accountName, initialAccount } from "@/components/dashboard/GoogleAdsReport";
import { api, useClientPath } from "@/lib/client-scope";
import { formatDay } from "@/components/dashboard/DateRangePicker";
import { formatWhen } from "@/lib/dates";
import { formatMoney } from "@/lib/google-ads-report";
import { dropCached, getCached, setCached } from "@/lib/response-cache";
import { hasRole, useMe } from "@/lib/use-me";
import {
  CTR_STATUS_TEXT,
  GRANT_DAILY_USD,
  GRANT_LINKS,
  MANUAL_RULES,
  MIN_CTR,
  type ChecklistItem,
  type ConversionStatus,
  type GrantCheck,
  type GrantMonth,
} from "@/lib/ad-grants";
import type { StructureCheck, StructureState } from "@/lib/ad-grants-structure";

type Account = { customerId: string; name: string | null; currencyCode: string | null; timeZone: string | null };
type Base = { accounts: Account[]; account: string; currency: string | null; timeZone: string | null; status: string };
type Data =
  | { state: "setup"; accounts: Account[] }
  | { state: "no_grants"; accounts: Account[] }
  | ({ state: "waiting" } & Base)
  | ({
      state: "ok";
      budgetApplies: boolean;
      today: string;
      dataStart: string | null;
      dataEnd: string | null;
      updatedAt: string | null;
      structure: StructureState;
      checklist: ChecklistItem[] | null;
    } & Base &
      GrantCheck);

type Tone = "good" | "warn" | "bad" | "neutral";

const TONES: Record<Tone, { box: string; icon: React.ReactNode }> = {
  good: { box: "bg-green-50 text-green-800", icon: <CheckCircle2 size={16} aria-hidden /> },
  warn: { box: "bg-amber-50 text-amber-800", icon: <AlertTriangle size={16} aria-hidden /> },
  bad: { box: "bg-rose-50 text-rose-800", icon: <XCircle size={16} aria-hidden /> },
  neutral: { box: "bg-zinc-100 text-zinc-700", icon: <CircleHelp size={16} aria-hidden /> },
};

const ICON_COLOR: Record<Tone, string> = { good: "text-green-600", warn: "text-amber-600", bad: "text-rose-600", neutral: "text-zinc-500" };

const CONVERSION_TEXT: Record<ConversionStatus, { label: string; tone: Tone; text: string }> = {
  ok: { label: "Recording conversions", tone: "good", text: "Google asks for at least 1 conversion a month." },
  none_last_month: {
    label: "None last month",
    tone: "bad",
    text: "Last month recorded no conversions. Google asks for at least 1 a month: check that conversion tracking works.",
  },
  none_yet: { label: "None yet this month", tone: "warn", text: "No conversions recorded this month so far. Google asks for at least 1 a month." },
  unknown: { label: "Not known yet", tone: "neutral", text: "There's no synced data for this month or last month yet." },
};

const linkButton = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700";
const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";

const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(2)}%`);
const count = (v: number) => Math.round(v).toLocaleString("en-US");

function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium ${TONES[tone].box}`}>
      {TONES[tone].icon}
      {children}
    </span>
  );
}

// Ad Grants Health page: a client's Google Ad Grants accounts, the program's rules
// the synced data can check, month by month, and the ones it can't.
export function AdGrantsReport() {
  const to = useClientPath();
  const [account, setAccount] = useState(initialAccount);
  const url = api(`/api/google-ads/grants${account ? `?account=${account}` : ""}`);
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
        if (!r.ok) return setState({ url, data: null, error: d.error ?? "Couldn't load the Ad Grants check." });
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
      <Card title="Ad Grants isn't set up yet" description="The database is missing the Ad Grants column.">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/20261216_ad_grants.sql in Supabase.</p>
      </Card>
    );
  } else if (d.state === "no_grants") {
    body = (
      <Card title="No Ad Grants account" description="None of this client's linked Google Ads accounts is marked as a Google Ad Grants account.">
        <Link href={to("/integrations/google-ads")} className={linkButton}>
          Open Google Ads setup
        </Link>
      </Card>
    );
  } else if (d.state === "waiting") {
    body = (
      <Card title="Waiting for the first sync">
        <p className="mb-3 text-sm text-zinc-600">
          The check shows here after the first sync of this account. An admin can start it with Sync now on the Google Ads setup page;
          otherwise it runs overnight.
        </p>
        <Link href={to("/integrations/google-ads")} className={linkButton}>
          Open Google Ads setup
        </Link>
      </Card>
    );
  } else {
    body = <Report data={d} />;
  }

  const accounts = d && "accounts" in d ? d.accounts : [];
  return (
    <>
      <Header title="Ad Grants Health" subtitle="A Google Ad Grants account against the program's rules" />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-2">
          {accounts.length > 1 && d && "account" in d && (
            <select value={d.account} onChange={(e) => setAccount(e.target.value)} className={selectClass} aria-label="Ad Grants account">
              {accounts.map((a) => (
                <option key={a.customerId} value={a.customerId}>
                  {accountName(a)}
                </option>
              ))}
            </select>
          )}
          {d?.state === "ok" && d.updatedAt && (
            <span className="inline-flex items-center gap-1 text-xs text-zinc-500" title="Google Ads data is synced every night.">
              <Clock size={12} aria-hidden /> Updated {formatWhen(d.updatedAt)}
            </span>
          )}
          {loading && d && <Loader2 size={16} className="ml-auto animate-spin text-zinc-400" />}
        </div>
        {body}
      </main>
    </>
  );
}

function Report({ data: d }: { data: Extract<Data, { state: "ok" }> }) {
  const to = useClientPath();
  const [cur, last] = d.months;
  const ctr = CTR_STATUS_TEXT[d.ctrStatus];
  const conv = CONVERSION_TEXT[d.conversionStatus];
  const money = (v: number) => formatMoney(v, d.currency, "text");
  const usd = (v: number) => formatMoney(v, "USD", "text");

  return (
    <div className="space-y-6">
      {d.status !== "ok" && (
        <Notice>
          This account couldn&apos;t update at the last sync, so recent days may be missing.{" "}
          <Link href={to("/integrations/google-ads")} className="font-medium underline">
            See why
          </Link>
        </Notice>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        <Card title="Click-through rate">
          <Pill tone={ctr.tone}>{ctr.label}</Pill>
          <p className="mt-3 text-sm text-zinc-600">{ctr.text}</p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-zinc-500">This month so far</dt>
              <dd className="font-semibold text-zinc-900">{pct(cur?.ctr ?? null)}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Last month</dt>
              <dd className="font-semibold text-zinc-900">{last?.coverage === "none" ? "Unknown" : pct(last?.ctr ?? null)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-zinc-500">
            Minimum {MIN_CTR * 100}% for the whole account each month. Smart campaigns are left out, as Google leaves them out.{" "}
            {d.ctrStatus === "two_months" && (
              <a href={GRANT_LINKS.reactivation} target="_blank" rel="noreferrer" className="underline">
                Ask Google to reactivate
              </a>
            )}
          </p>
        </Card>
        <Card title="Conversions">
          <Pill tone={conv.tone}>{conv.label}</Pill>
          <p className="mt-3 text-sm text-zinc-600">{conv.text}</p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-zinc-500">This month so far</dt>
              <dd className="font-semibold text-zinc-900">{cur && cur.daysCounted ? count(cur.conversions) : "n/a"}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Last month</dt>
              <dd className="font-semibold text-zinc-900">{last && last.daysCounted ? count(last.conversions) : "Unknown"}</dd>
            </div>
          </dl>
        </Card>
        <Card title="Grant use">
          {!d.budgetApplies ? (
            <p className="text-sm text-zinc-600">
              The grant is up to {usd(GRANT_DAILY_USD)} a day in US dollars, and this account uses {d.currency ?? "another currency"}, so
              its use isn&apos;t worked out here.
            </p>
          ) : cur && cur.daysCounted ? (
            <>
              <p className="text-2xl font-semibold text-zinc-900">{money(cur.spend)}</p>
              <p className="text-sm text-zinc-500">
                spent this month so far, of {usd(cur.budget)} ({usd(GRANT_DAILY_USD)} a day)
              </p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
                <div className="h-full bg-green-500" style={{ width: `${Math.min(100, (cur.spend / cur.budget) * 100)}%` }} />
              </div>
              <p className="mt-3 text-sm text-zinc-600">
                At this pace the month ends at {money(cur.projected ?? 0)}, leaving about {money(cur.unused ?? 0)} unused.
              </p>
            </>
          ) : (
            <p className="text-sm text-zinc-600">No complete day of this month is synced yet.</p>
          )}
        </Card>
      </div>

      <Card
        title="Month by month"
        description={`Calendar months in the account's time zone${d.timeZone ? ` (${d.timeZone})` : ""}. Only complete days count${d.dataEnd ? `, through ${formatDay(d.dataEnd)}` : ""}; months before the synced data starts are unknown.`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs uppercase tracking-wide text-zinc-500">
                <th className="py-2 pr-3 font-medium">Month</th>
                <th className="py-2 pr-3 text-right font-medium">CTR</th>
                <th className="py-2 pr-3 text-right font-medium">Clicks</th>
                <th className="py-2 pr-3 text-right font-medium">Conversions</th>
                <th className="py-2 pr-3 text-right font-medium">Spend</th>
                {d.budgetApplies && <th className="py-2 pr-3 text-right font-medium">Grant used</th>}
                {d.budgetApplies && <th className="py-2 text-right font-medium">Unused</th>}
              </tr>
            </thead>
            <tbody>
              {d.months.map((m) => (
                <MonthRow key={m.month} m={m} budget={d.budgetApplies} money={money} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <StructureCard s={d.structure} />

      <Checklist key={d.account} account={d.account} items={d.checklist} />
    </div>
  );
}

function MonthRow({ m, budget, money }: { m: GrantMonth; budget: boolean; money: (v: number) => string }) {
  const none = m.coverage === "none";
  const note = none
    ? m.current
      ? "No complete day yet"
      : "Before the synced data"
    : m.current
      ? `So far, through ${formatDay(m.through!)}`
      : m.coverage === "partial"
        ? `${formatDay(m.from!)} to ${formatDay(m.through!)} only`
        : null;
  const low = m.ctr !== null && m.ctr < MIN_CTR;
  const noConv = !none && m.conversions === 0;
  return (
    <tr className="border-b border-zinc-100 last:border-0">
      <td className="py-2 pr-3">
        <span className="font-medium text-zinc-900">{monthName(m.month)}</span>
        {note && <span className="block text-xs text-zinc-500">{note}</span>}
      </td>
      {none ? (
        <td colSpan={budget ? 6 : 4} className="py-2 text-right text-zinc-400">
          Unknown
        </td>
      ) : (
        <>
          <td className={`py-2 pr-3 text-right tabular-nums ${low ? "font-semibold text-rose-700" : "text-zinc-900"}`}>{pct(m.ctr)}</td>
          <td className="py-2 pr-3 text-right tabular-nums">{count(m.clicks)}</td>
          <td className={`py-2 pr-3 text-right tabular-nums ${noConv ? "font-semibold text-amber-700" : ""}`}>{count(m.conversions)}</td>
          <td className="py-2 pr-3 text-right tabular-nums">{money(m.spend)}</td>
          {budget && (
            <td className="py-2 pr-3 text-right tabular-nums">
              {m.coverage === "full" || m.current ? `${Math.round((m.spend / m.budget) * 100)}%` : "n/a"}
            </td>
          )}
          {budget && <td className="py-2 text-right tabular-nums">{m.unused === null ? "n/a" : money(m.unused)}</td>}
        </>
      )}
    </tr>
  );
}

// The account's structure against the program's rules, as the last sync read it.
function StructureCard({ s }: { s: StructureState }) {
  const description = "Enabled Search campaigns, read from Google Ads (read-only) at each sync.";
  if (s.state === "setup") {
    return (
      <Card title="Account structure" description={description}>
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/20261217_ad_grants_structure.sql in Supabase.</p>
      </Card>
    );
  }
  if (s.state === "waiting") {
    return (
      <Card title="Account structure" description={description}>
        <p className="text-sm text-zinc-600">
          {s.error ? `The last read failed: ${s.error}` : "The structure is read at the next sync (overnight, or Sync now on the Google Ads setup page)."}
        </p>
      </Card>
    );
  }
  const failing = s.checks.filter((c) => !c.ok);
  return (
    <Card
      title="Account structure"
      description={`${description}${s.readAt ? ` Read ${formatWhen(s.readAt)}.` : ""}`}
    >
      {s.error && (
        <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">The last read failed, so this is from an earlier one: {s.error}</p>
      )}
      {s.campaigns === 0 ? (
        <p className="text-sm text-zinc-600">The account has no enabled Search campaigns.</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-zinc-600">
            {failing.length ? `${failing.length} of ${s.checks.length} checks need attention.` : "Every check passes."}
          </p>
          <ul className="divide-y divide-zinc-100">
            {[...failing, ...s.checks.filter((c) => c.ok)].map((c) => (
              <StructureRow key={c.id} c={c} />
            ))}
          </ul>
        </>
      )}
      <p className="mt-4 border-t border-zinc-100 pt-3 text-xs text-zinc-500">
        Read-only: fix these in Google Ads. The{" "}
        <a href={GRANT_LINKS.compliance} target="_blank" rel="noreferrer" className="underline">
          compliance guide
        </a>{" "}
        has the details.
      </p>
    </Card>
  );
}

function StructureRow({ c }: { c: StructureCheck }) {
  const tone: Tone = c.ok ? "good" : c.kind === "rule" ? "bad" : "warn";
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className={ICON_COLOR[tone]}>{TONES[tone].icon}</span>
        <p className="font-medium text-zinc-900">{c.title}</p>
        {c.kind === "advice" && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600">Recommended</span>}
      </div>
      <p className="mt-0.5 text-sm text-zinc-600">{c.summary}</p>
      {c.items.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-green-700 underline">Show {c.items.length + c.more}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-zinc-700">
            {c.items.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ul>
          {c.more > 0 && <p className="mt-1 text-xs text-zinc-500">And {c.more.toLocaleString("en-US")} more.</p>}
        </details>
      )}
    </li>
  );
}

// The rules the synced data can't check: the team ticks each once it's checked,
// and it's due again after a while (the Anomalies tab and the daily email remind).
function Checklist({ account, items: initial }: { account: string; items: ChecklistItem[] | null }) {
  const me = useMe();
  const canTick = hasRole(me, "analyst");
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tick = async (rule: string) => {
    setBusy(rule);
    setError(null);
    try {
      const r = await fetch(api("/api/google-ads/grants"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerId: account, rule }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "Couldn't save the tick.");
      setItems(d.checklist);
      dropCached(api("/api/google-ads/grants").split("?")[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the tick.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title="Rules to check by hand" description="The synced data can't show these. Check each in Google Ads or on the website, then tick it.">
      {items === null && (
        <p className="mb-3 text-sm text-zinc-600">An admin needs to run supabase/migrations/20261218_ad_grants_checklist.sql in Supabase to save ticks.</p>
      )}
      {error && <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <ul className="divide-y divide-zinc-100">
        {MANUAL_RULES.map((r) => {
          const item = items?.find((i) => i.rule === r.id);
          return (
            <li key={r.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-zinc-900">{r.title}</p>
                <p className="mt-0.5 text-sm text-zinc-600">{r.text}</p>
                {item && (
                  <p className={`mt-1 text-xs ${item.due ? "font-medium text-amber-700" : "text-zinc-500"}`}>
                    {item.doneOn
                      ? `Checked ${formatDay(item.doneOn)}${item.doneBy ? ` by ${item.doneBy}` : ""}. ${item.due ? "Due again now" : `Next by ${formatDay(item.dueOn)}`} (${r.every}).`
                      : `Not confirmed yet. Check it ${r.every}.`}
                  </p>
                )}
                <a href={r.href} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-green-700 underline">
                  Google&apos;s policy <ExternalLink size={12} aria-hidden />
                </a>
              </div>
              {item && canTick && (
                <button
                  type="button"
                  onClick={() => tick(r.id)}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                >
                  {busy === r.id ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} aria-hidden />}
                  {item.due ? "Mark as checked" : "Checked again"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-4 border-t border-zinc-100 pt-3 text-xs text-zinc-500">
        Read-only: the app never changes anything in Google Ads. Google reviews the click-through rate once an account is 90 days old. See
        the{" "}
        <a href={GRANT_LINKS.policy} target="_blank" rel="noreferrer" className="underline">
          account management policy
        </a>{" "}
        and the{" "}
        <a href={GRANT_LINKS.compliance} target="_blank" rel="noreferrer" className="underline">
          compliance guide
        </a>
        .
      </p>
    </Card>
  );
}
