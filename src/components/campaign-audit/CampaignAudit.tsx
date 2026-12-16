"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, RefreshCw, Wrench } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { Notice, accountName, initialAccount } from "@/components/dashboard/GoogleAdsReport";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatWhen } from "@/lib/dates";
import { hasRole, useMe } from "@/lib/use-me";
import { useEscape } from "@/lib/use-escape";
import {
  CAMPAIGN_COLUMNS,
  FIX_LABEL,
  type FixKind,
  MAX_TEMPLATE_CHARS,
  RESULT_LABEL,
  accountCsv,
  campaignCsv,
  plain,
  type AccountCheck,
  type CampaignRow,
  type Cell,
} from "@/lib/campaign-audit";

type Account = { customerId: string; name: string | null };
type Template = { expected: string | null; defaultTemplate: string };
type Data =
  | { state: "setup"; accounts: Account[] }
  | ({ state: "no_accounts"; accounts: Account[] } & Template)
  | ({ state: "waiting"; accounts: Account[]; account: string; error: string | null } & Template)
  | ({
      state: "ok";
      accounts: Account[];
      account: string;
      error: string | null;
      readAt: string | null;
      accountName: string | null;
      checks: AccountCheck[];
      campaigns: CampaignRow[];
      totals: { pass: number; fail: number; review: number };
      canFix?: boolean;
      fixable?: Record<string, Partial<Record<FixKind, { from: string; to: string }>>>;
      fixes?: FixEntry[];
    } & Template);

type FixEntry = {
  id: string;
  campaignId: string;
  campaign: string;
  setting: string;
  from: string;
  to: string;
  status: "applied" | "undone";
  by: string | null;
  at: string;
  undoneBy: string | null;
  undoneAt: string | null;
};

// The column each fix belongs to.
const FIX_COLUMN: Record<FixKind, (typeof CAMPAIGN_COLUMNS)[number]> = { presence: "Location: presence", tracking: "Tracking set" };

// What the confirm asks about: a fix on some campaigns, or undoing one change.
type Pending =
  | { kind: "fix"; fix: FixKind; campaigns: { id: string; name: string; from: string; to: string }[] }
  | { kind: "undo"; entry: FixEntry };

const CHIP: Record<Cell["result"], string> = {
  pass: "bg-green-50 text-green-700",
  fail: "bg-rose-50 text-rose-700",
  review: "bg-amber-50 text-amber-800",
  na: "bg-zinc-100 text-zinc-500",
  info: "text-zinc-700",
};

const primary = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60";
const secondary =
  "inline-flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60";
const selectClass = "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";

function Chip({ c }: { c: Cell }) {
  const label = RESULT_LABEL[c.result];
  if (c.result === "info") return <span className="text-sm text-zinc-700">{c.text}</span>;
  return (
    <span className={`inline-flex max-w-[16rem] items-center gap-1 truncate rounded-full px-2 py-0.5 text-xs font-medium ${CHIP[c.result]}`} title={c.text || label}>
      {label}
      {c.text && c.result !== "na" && <span className="truncate font-normal opacity-80">{c.text}</span>}
    </span>
  );
}

async function readJson(res: Response) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || "Request failed.");
  return d;
}

// Campaign Audit: each Google Ads account that isn't an Ad Grants account,
// scored from the settings the nightly sync read (never a Google Ads request
// here, except an admin's Audit now, which only reads).
export function CampaignAudit() {
  const to = useClientPath();
  const me = useMe();
  const isAdmin = hasRole(me, "admin");
  const [account, setAccount] = useState(initialAccount);
  const [tab, setTab] = useState<"account" | "campaigns">("account");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [applying, setApplying] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string }[] | null>(null);

  const load = useCallback(() => {
    fetch(api(`/api/google-ads/audit${account ? `?account=${account}` : ""}`))
      .then(readJson)
      .then((d: Data) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load the audit."));
  }, [account]);
  useEffect(load, [load]);

  const current = data && "account" in data ? data.account : null;

  async function auditNow() {
    if (!current) return;
    setRunning(true);
    setNote(null);
    try {
      await fetch(api("/api/google-ads/audit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run", customerId: current }),
      }).then(readJson);
      load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "The audit didn't run.");
    } finally {
      setRunning(false);
    }
  }

  const ok = data?.state === "ok" ? data : null;

  // Every campaign a fix applies to, for the "Fix all" buttons and the Fix links.
  const fixList = (fix: FixKind, only?: string) =>
    (ok?.campaigns ?? [])
      .filter((c) => (!only || c.id === only) && ok?.fixable?.[c.id]?.[fix])
      .map((c) => ({ id: c.id, name: c.name, ...ok!.fixable![c.id]![fix]! }));
  const askFix = (fix: FixKind, only?: string) => {
    const campaigns = fixList(fix, only);
    if (campaigns.length) setPending({ kind: "fix", fix, campaigns });
  };

  async function confirmPending() {
    if (!pending || !ok) return;
    setApplying(true);
    try {
      if (pending.kind === "fix") {
        const d = await fetch(api("/api/google-ads/audit"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "fix", customerId: ok.account, kind: pending.fix, campaignIds: pending.campaigns.map((c) => c.id) }),
        }).then(readJson);
        setOutcome(
          (d.results as { campaign: string; ok: boolean; message?: string }[]).map((r) => ({
            ok: r.ok,
            text: r.ok ? `${r.campaign}: changed.` : `${r.campaign}: not changed. ${r.message ?? ""}`,
          }))
        );
      } else {
        await fetch(api("/api/google-ads/audit"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "undo", fixId: pending.entry.id }),
        }).then(readJson);
        setOutcome([{ ok: true, text: `${pending.entry.campaign}: ${pending.entry.setting.toLowerCase()} put back to ${pending.entry.from}.` }]);
      }
      load();
    } catch (e) {
      setOutcome([{ ok: false, text: e instanceof Error ? e.message : "Nothing was changed." }]);
    } finally {
      setApplying(false);
      setPending(null);
    }
  }
  function exportCsv() {
    if (!ok) return;
    const name = (ok.accountName || ok.account).replace(/[^\w-]+/g, "-").toLowerCase();
    if (tab === "account") downloadCsv(`campaign-audit-account_${name}.csv`, accountCsv(ok.checks));
    else downloadCsv(`campaign-audit-campaigns_${name}.csv`, campaignCsv(ok.campaigns));
  }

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
      <Card title="Campaign Audit isn't set up yet">
        <p className="text-sm text-zinc-600">An admin needs to run supabase/migrations/20261221_campaign_audit.sql in Supabase.</p>
      </Card>
    );
  else if (data.state === "no_accounts")
    body = (
      <Card title="No Google Ads account to audit" description="Link this client's Google Ads accounts first. Ad Grants accounts are checked on Ad Grants Health instead.">
        <Link href={to("/integrations/google-ads")} className={primary}>
          Open Google Ads setup
        </Link>
      </Card>
    );
  else {
    body = (
      <div className="space-y-6">
        {data.error && (
          <Notice>
            The last audit read failed: {data.error}
            {data.state === "ok" ? " These results are from the read before it." : ""}
          </Notice>
        )}
        {data.state === "waiting" ? (
          <Card title="Not audited yet">
            <p className="text-sm text-zinc-600">
              The audit runs with tonight&apos;s Google Ads sync{isAdmin ? ", or now with Audit now" : ""}. It only reads the account&apos;s settings.
            </p>
          </Card>
        ) : (
          ok && (
            <>
              <div className="grid grid-cols-3 gap-3 sm:max-w-md">
                {(["pass", "fail", "review"] as const).map((k) => (
                  <div key={k} className={`rounded-xl px-4 py-3 ${CHIP[k]}`}>
                    <p className="text-2xl font-semibold tabular-nums">{ok.totals[k]}</p>
                    <p className="text-xs font-medium">{RESULT_LABEL[k]}</p>
                  </div>
                ))}
              </div>
              <div role="tablist" className="flex gap-1 border-b border-zinc-200">
                {(
                  [
                    ["account", "Account"],
                    ["campaigns", `Campaigns (${ok.campaigns.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    role="tab"
                    aria-selected={tab === id}
                    onClick={() => setTab(id)}
                    className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? "border-green-600 text-green-700" : "border-transparent text-zinc-500 hover:text-zinc-800"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {outcome && (
                <div className="space-y-1 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm">
                  {outcome.map((o, i) => (
                    <p key={i} className={o.ok ? "text-green-700" : "text-red-700"}>
                      {o.text}
                    </p>
                  ))}
                  <button type="button" onClick={() => setOutcome(null)} className="text-xs text-zinc-500 underline">
                    Close
                  </button>
                </div>
              )}
              {tab === "account" ? (
                <AccountTable rows={ok.checks} />
              ) : (
                <>
                  {ok.canFix && (fixList("presence").length > 0 || fixList("tracking").length > 0) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {(["presence", "tracking"] as const).map((f) =>
                        fixList(f).length ? (
                          <button key={f} type="button" onClick={() => askFix(f)} className={secondary}>
                            <Wrench size={14} /> Fix {FIX_LABEL[f].toLowerCase()} ({fixList(f).length})
                          </button>
                        ) : null
                      )}
                      <span className="text-xs text-zinc-500">Changes the setting in Google Ads after you confirm. Each change can be undone.</span>
                    </div>
                  )}
                  <CampaignTable rows={ok.campaigns} fixable={ok.canFix ? ok.fixable : undefined} onFix={askFix} />
                </>
              )}
              {ok.fixes && ok.fixes.length > 0 && <FixesCard fixes={ok.fixes} onUndo={(entry) => setPending({ kind: "undo", entry })} />}
            </>
          )
        )}
        <TemplateCard data={data} isAdmin={isAdmin} onSaved={load} />
      </div>
    );
  }

  return (
    <>
      <Header title="Campaign Audit" subtitle="Google Ads settings checked against the team's audit list" onExport={ok ? exportCsv : undefined} />
      <main className="flex-1 px-4 py-6 sm:px-6" inert={pending !== null}>
        {data && "account" in data && (
          <div className="mb-6 flex flex-wrap items-center gap-3">
            {data.accounts.length > 1 && (
              <select value={data.account} onChange={(e) => setAccount(e.target.value)} className={selectClass} aria-label="Google Ads account">
                {data.accounts.map((a) => (
                  <option key={a.customerId} value={a.customerId}>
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
      {pending && <ConfirmDialog pending={pending} busy={applying} onCancel={() => setPending(null)} onConfirm={confirmPending} />}
    </>
  );
}

function ConfirmDialog({ pending, busy, onCancel, onConfirm }: { pending: Pending; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  useEscape(onCancel, !busy);
  const title =
    pending.kind === "fix"
      ? `Change the ${FIX_LABEL[pending.fix].toLowerCase()} in ${pending.campaigns.length === 1 ? "1 campaign" : `${pending.campaigns.length} campaigns`}?`
      : `Undo this change?`;
  const lines =
    pending.kind === "fix"
      ? pending.campaigns.map((c) => ({ key: c.id, name: c.name, change: `${c.from} to ${c.to}` }))
      : [{ key: pending.entry.id, name: pending.entry.campaign, change: `${pending.entry.to} back to ${pending.entry.from}` }];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-lg">
        <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
        <p className="mt-1 text-sm text-zinc-600">This changes the live campaign in the client&apos;s Google Ads account. Nothing else is changed.</p>
        <ul className="mt-3 divide-y divide-zinc-100 rounded-md border border-zinc-200">
          {lines.map((l) => (
            <li key={l.key} className="px-3 py-2 text-sm">
              <span className="block font-medium text-zinc-900">{l.name}</span>
              <span className="block break-all text-xs text-zinc-600">
                {pending.kind === "fix" ? FIX_LABEL[pending.fix] : pending.entry.setting}: {l.change}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className={secondary}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} className={primary}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            {pending.kind === "fix" ? "Change in Google Ads" : "Undo in Google Ads"}
          </button>
        </div>
      </div>
    </div>
  );
}

function FixesCard({ fixes, onUndo }: { fixes: FixEntry[]; onUndo: (f: FixEntry) => void }) {
  return (
    <Card title="Changes made from this page" description="Each Fix, newest first. Undo puts the old setting back.">
      <ul className="divide-y divide-zinc-100">
        {fixes.map((f) => (
          <li key={f.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2 text-sm first:pt-0 last:pb-0">
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-zinc-900">{f.campaign}</span>
              <span className="block break-all text-xs text-zinc-600">
                {f.setting}: {f.from} to {f.to}
              </span>
              <span className="block text-xs text-zinc-400">
                {[f.by, formatWhen(f.at)].filter(Boolean).join(", ")}
                {f.status === "undone" ? `. Undone${f.undoneBy ? ` by ${f.undoneBy}` : ""}${f.undoneAt ? `, ${formatWhen(f.undoneAt)}` : ""}` : ""}
              </span>
            </span>
            {f.status === "applied" && (
              <button type="button" onClick={() => onUndo(f)} className={secondary}>
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AccountTable({ rows }: { rows: AccountCheck[] }) {
  return (
    <Card>
      <ul className="divide-y divide-zinc-100">
        {rows.map((r) => (
          <li key={r.check} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-4">
            <span className="text-sm font-medium text-zinc-900 sm:w-64 sm:shrink-0">{r.check}</span>
            <span className="sm:w-72 sm:shrink-0">
              <Chip c={r.cell} />
            </span>
            {r.note && <span className="text-xs text-zinc-500">{r.note}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function CampaignTable({
  rows,
  fixable,
  onFix,
}: {
  rows: CampaignRow[];
  fixable?: Record<string, Partial<Record<FixKind, { from: string; to: string }>>>;
  onFix: (fix: FixKind, campaignId: string) => void;
}) {
  if (!rows.length) return <Card><p className="text-sm text-zinc-500">No enabled campaigns.</p></Card>;
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs uppercase tracking-wide text-zinc-500">
              <th className="sticky left-0 z-10 bg-white py-2 pr-4 font-medium">Campaign</th>
              {CAMPAIGN_COLUMNS.map((c) => (
                <th key={c} className="whitespace-nowrap px-2 py-2 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-zinc-100 last:border-0">
                <td className="sticky left-0 z-10 max-w-[16rem] bg-white py-2 pr-4">
                  <span className="block truncate font-medium text-zinc-900" title={r.name}>
                    {r.name}
                  </span>
                  <span className="text-xs text-zinc-500">
                    {[plain(r.channel), r.kind !== "other" ? r.kind : null].filter(Boolean).join(", ")}
                  </span>
                </td>
                {CAMPAIGN_COLUMNS.map((c) => {
                  const fix = (["presence", "tracking"] as const).find((f) => FIX_COLUMN[f] === c && fixable?.[r.id]?.[f]);
                  return (
                    <td key={c} className="whitespace-nowrap px-2 py-2">
                      <Chip c={r.cells[c]} />
                      {fix && (
                        <button type="button" onClick={() => onFix(fix, r.id)} className="ml-1 text-xs font-medium text-green-700 underline">
                          Fix
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-zinc-500">
        Brand, non-brand and competitor campaigns are told apart by name (&quot;brand&quot;, &quot;non-brand&quot; or &quot;nb&quot;, &quot;competitor&quot; or
        &quot;comp&quot;). Search partners should be on for brand and off for non-brand campaigns.
      </p>
    </Card>
  );
}

function TemplateCard({ data, isAdmin, onSaved }: { data: Exclude<Data, { state: "setup" }>; isAdmin: boolean; onSaved: () => void }) {
  const [value, setValue] = useState(data.expected ?? "");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save(template: string) {
    setSaving(true);
    setMsg(null);
    try {
      await fetch(api("/api/google-ads/audit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "template", template }),
      }).then(readJson);
      setValue(template.trim());
      setMsg("Saved.");
      onSaved();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't save it.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="Expected tracking template" description="The account tracking template check passes when the account uses this one.">
      {isAdmin ? (
        <div className="space-y-3">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={MAX_TEMPLATE_CHARS}
            placeholder={data.defaultTemplate}
            aria-label="Expected tracking template"
            className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-green-500 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => save(value)} disabled={saving} className={primary}>
              Save
            </button>
            {data.expected && (
              <button type="button" onClick={() => save("")} disabled={saving} className={secondary}>
                Use the default
              </button>
            )}
            {msg && <span className="text-sm text-zinc-600">{msg}</span>}
          </div>
          <p className="text-xs text-zinc-500">Left blank, the default is used: {data.defaultTemplate}</p>
        </div>
      ) : (
        <p className="break-all font-mono text-xs text-zinc-700">{data.expected ?? `${data.defaultTemplate} (default)`}</p>
      )}
    </Card>
  );
}
