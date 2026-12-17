"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { AUDIT_TABS, PlatformTabs } from "@/components/PlatformTabs";
import { MetaIcon } from "@/components/integrations/IntegrationIcons";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatWhen } from "@/lib/dates";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";
import { GROUP_TITLES, metaAuditCsv, type MetaAuditCheck, type MetaAuditGroup, type MetaAuditResult } from "@/lib/meta-audit";

type Account = { id: string; name: string | null };
type Data =
  | { state: "setup"; accounts: Account[] }
  | { state: "no_accounts"; accounts: Account[] }
  | { state: "waiting"; accounts: Account[]; account: string; error: string | null }
  | { state: "ok"; accounts: Account[]; account: string; readAt: string | null; error: string | null; checks: MetaAuditCheck[]; totals: Record<MetaAuditResult, number> };

const selectClass = "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
const secondary = "inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const linkButton = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700";

const BADGE: Record<MetaAuditResult, { text: string; cls: string }> = {
  pass: { text: "Pass", cls: "bg-green-50 text-green-700" },
  fail: { text: "Fail", cls: "bg-red-50 text-red-700" },
  review: { text: "Review", cls: "bg-amber-50 text-amber-800" },
  na: { text: "N/A", cls: "bg-zinc-100 text-zinc-500" },
};

const accountName = (a: Account) => a.name || `Ad account ${a.id}`;

// The Campaign Audit's Meta tab: an ad account's active campaigns, ad sets and
// ads checked against the team's audit list. Read-only: no Fix buttons; changes
// are made in Meta Ads Manager.
export function MetaAudit() {
  const to = useClientPath();
  const me = useMe();
  const isAdmin = me ? atLeast(me.role, "admin") : false;
  const [account, setAccount] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback((acct: string) => {
    fetch(api(`/api/meta/audit${acct ? `?account=${encodeURIComponent(acct)}` : ""}`))
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load.");
        setError(null);
        setData(d as Data);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load."));
  }, []);
  useEffect(() => load(account), [account, load]);

  async function auditNow() {
    if (!data || !("account" in data)) return;
    setRunning(true);
    setNote(null);
    try {
      const r = await fetch(api("/api/meta/audit"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account: data.account }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't audit.");
      load(data.account);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn't audit.");
    } finally {
      setRunning(false);
    }
  }

  const ok = data?.state === "ok" ? data : null;
  let body: React.ReactNode;
  if (error && !data) body = <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  else if (!data)
    body = (
      <p className="flex items-center gap-2 py-16 text-sm text-zinc-400">
        <Loader2 size={18} className="animate-spin" /> Loading…
      </p>
    );
  else if (data.state === "setup")
    body = (
      <Card title="Not set up yet">
        <p className="text-sm text-zinc-600">An admin needs to run the Meta migrations in Supabase, up to 20261230_meta_ads_audit.sql.</p>
      </Card>
    );
  else if (data.state === "no_accounts")
    body = (
      <Card>
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <MetaIcon className="h-10 w-10 shrink-0" />
          <div className="flex-1">
            <h2 className="text-base font-semibold text-zinc-900">Connect Meta Ads</h2>
            <p className="mt-1 text-sm text-zinc-500">Link this client&apos;s Meta ad accounts to audit their campaigns, ad sets and ads.</p>
          </div>
          <Link href={to("/integrations/meta-ads")} className={linkButton}>
            Set up Meta Ads
          </Link>
        </div>
      </Card>
    );
  else if (data.state === "waiting")
    body = (
      <Card title="Not audited yet">
        <p className="text-sm text-zinc-600">
          {data.error
            ? `The last read failed (Meta's code ${data.error}). It tries again tonight${isAdmin ? ", or click Audit now" : ""}.`
            : `The audit reads this ad account's settings at each nightly sync${isAdmin ? ", or click Audit now" : ""}.`}
        </p>
      </Card>
    );
  else {
    const groups = (["tracking", "structure", "delivery", "settings"] as MetaAuditGroup[]).map((g) => ({ g, checks: data.checks.filter((c) => c.group === g) }));
    body = (
      <div className="space-y-4">
        {data.error && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            The last read failed (Meta&apos;s code {data.error}), so this shows the one before.
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          {(["pass", "fail", "review"] as MetaAuditResult[]).map((r) => (
            <div key={r} className={`min-w-[120px] rounded-xl px-5 py-3 ${BADGE[r].cls}`}>
              <p className="text-2xl font-semibold tabular-nums">{data.totals[r]}</p>
              <p className="text-sm">{BADGE[r].text}</p>
            </div>
          ))}
        </div>
        {groups.map(({ g, checks }) => (
          <Card key={g} title={GROUP_TITLES[g]}>
            <ul className="divide-y divide-zinc-100">
              {checks.map((c) => (
                <CheckRow key={c.id} check={c} />
              ))}
            </ul>
          </Card>
        ))}
        <p className="text-xs text-zinc-500">The audit only reads settings. Make changes in Meta Ads Manager; the next read shows them.</p>
      </div>
    );
  }

  return (
    <>
      <Header
        title="Campaign Audit"
        subtitle="Meta campaigns, ad sets and ads checked against the team's audit list"
        onExport={ok ? () => downloadCsv(`meta-audit_${ok.account}.csv`, metaAuditCsv(ok.checks)) : undefined}
      />
      <PlatformTabs tabs={AUDIT_TABS} />
      <main className="flex-1 px-4 py-6 sm:px-6">
        {data && "account" in data && (
          <div className="mb-6 flex flex-wrap items-center gap-3">
            {data.accounts.length > 1 && (
              <select value={data.account} onChange={(e) => setAccount(e.target.value)} className={selectClass} aria-label="Meta ad account">
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountName(a)}
                  </option>
                ))}
              </select>
            )}
            {ok?.readAt && <span className="text-xs text-zinc-500">Read {formatWhen(ok.readAt)}</span>}
            {isAdmin && (
              <button type="button" onClick={auditNow} disabled={running} className={`${secondary} ml-auto`}>
                <RefreshCw size={14} className={running ? "animate-spin" : undefined} />
                {running ? "Auditing…" : "Audit now"}
              </button>
            )}
            {note && <span className="basis-full text-sm text-red-700">{note}</span>}
          </div>
        )}
        {body}
      </main>
    </>
  );
}

function CheckRow({ check }: { check: MetaAuditCheck }) {
  const [open, setOpen] = useState(false);
  const b = BADGE[check.result];
  const canOpen = check.items.length > 0;
  return (
    <li className="py-3">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,3fr)] sm:items-start">
        <p className="text-sm font-medium text-zinc-800">{check.label}</p>
        <p>
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${b.cls}`}>
            {b.text} {check.value}
          </span>
        </p>
        <div className="text-sm text-zinc-500">
          {check.hint}
          {canOpen && (
            <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 flex items-center gap-1 font-medium text-green-700 hover:underline" aria-expanded={open}>
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {open ? "Hide" : `Show ${check.items.length === 50 ? "the first 50" : check.items.length}`}
            </button>
          )}
        </div>
      </div>
      {open && (
        <ul className="mt-2 space-y-0.5 rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-700">
          {check.items.map((i) => (
            <li key={i} className="break-words">
              {i}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
