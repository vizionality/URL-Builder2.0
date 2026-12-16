"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2, Plug, RefreshCw, Search } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { BackToIntegrations } from "@/components/integrations/IntegrationIcons";
import { api, useClientSlug } from "@/lib/client-scope";
import { useClientList } from "@/lib/use-client-list";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";
import { MAX_LINKED_ACCOUNTS, adsStatusMessage, formatCustomerId, isLinkable, type DiscoveredAccount } from "@/lib/google-ads-core";

type Usage = { used: number; limit: number };

type LinkedAccount = {
  customerId: string;
  name: string | null;
  currencyCode: string | null;
  timeZone: string | null;
  status: string;
  pending: boolean;
  lastSyncedAt: string | null;
  loginEmail: string | null;
  detail: string | null;
  // Marked as a Google Ad Grants account; null before the 20261216 migration.
  adGrants: boolean | null;
};

type Status = { accounts: LinkedAccount[]; usage: Usage | null; setupNeeded?: boolean };

type Login = { id: string; email: string; hasAds: boolean | null; needsReconnect: boolean };

type Picker = {
  state: "no_logins" | "needs_reconnect" | "error" | "needs_ads_scope" | "ready" | "ok";
  logins: Login[];
  loginId: string | null;
  linked: string[];
  accounts?: DiscoveredAccount[];
  managers?: { id: string; name: string }[];
  skipped?: string[];
  truncated?: boolean;
  suggested?: string[];
  usage?: Usage | null;
  error?: string;
};

// The nightly sync should have run within this long.
const STALE_MS = 48 * 3_600_000;

const BANNERS: Record<string, { text: string; ok: boolean }> = {
  connected: { text: "Google account connected. Load its Ads accounts below.", ok: true },
  norefresh: { text: "Google didn't return access. Try again and allow Google Ads on the consent screen.", ok: false },
  plan_limit: { text: "Your Business plan includes one Google login. Upgrade to Agency to connect another.", ok: false },
  error: { text: "Something went wrong connecting to Google. Try again.", ok: false },
  forbidden: { text: "Only an admin can connect a Google account.", ok: false },
};

const primaryClass =
  "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60";
const secondaryClass =
  "inline-flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60";
const inputClass =
  "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";

function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
  if (s < 129600) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} days ago`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "CANCELED" -> "Canceled"
const statusLabel = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

// Google consent for Google Ads: "1" adds it to a login, "all" reconnects a
// revoked login with everything. Lands back on this page.
function oauthUrl(ads: "1" | "all", email?: string): string {
  const p = new URLSearchParams({ ads, return: "google-ads" });
  if (email) p.set("login_hint", email);
  return `/api/ga4/oauth/start?${p}`;
}

async function readJson(res: Response) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || "Request failed.");
  return d;
}

function Badge({ tone = "zinc", children }: { tone?: "zinc" | "green" | "amber"; children: React.ReactNode }) {
  const tones = { zinc: "bg-zinc-100 text-zinc-600", green: "bg-green-100 text-green-700", amber: "bg-amber-100 text-amber-800" };
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

// Google Ads setup: which Ads accounts this client shows and how their nightly
// sync is going. Read-only: nothing is ever changed in Google Ads.
export default function GoogleAdsIntegrationPage() {
  const me = useMe();
  const isAdmin = me ? atLeast(me.role, "admin") : false;
  // Back from Google: ?ga4= says how it went and ?login= names the login that
  // was just connected.
  const [fromGoogle] = useState(() => {
    if (typeof window === "undefined") return { banner: null, login: null };
    const p = new URLSearchParams(window.location.search);
    const login = p.get("login");
    return { banner: BANNERS[p.get("ga4") ?? ""] ?? null, login: login && /^[0-9a-f-]{36}$/i.test(login) ? login : null };
  });
  const banner = fromGoogle.banner;
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  const show = useCallback((s: Status) => {
    setStatus(s);
    setNow(Date.now());
  }, []);
  const setUsage = useCallback((usage: Usage) => setStatus((s) => (s ? { ...s, usage } : s)), []);
  const loadStatus = useCallback(() => {
    fetch(api("/api/google-ads/status"))
      .then(readJson)
      .then((d) => show({ accounts: d.accounts ?? [], usage: d.usage ?? null, setupNeeded: d.setupNeeded }))
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load."));
  }, [show]);
  useEffect(loadStatus, [loadStatus]);

  return (
    <>
      <Header title="Google Ads" subtitle="Integration setup" />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        <BackToIntegrations />
        {banner && (
          <p className={`rounded-md px-3 py-2 text-sm ${banner.ok ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{banner.text}</p>
        )}
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {!status ? (
          !error && (
            <p className="flex items-center gap-2 text-sm text-zinc-400">
              <Loader2 size={14} className="animate-spin" /> Loading…
            </p>
          )
        ) : status.setupNeeded ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Google Ads isn&apos;t set up in the database yet. Run supabase/migrations/20261005_google_ads.sql in Supabase, then refresh.
          </p>
        ) : (
          <>
            <LinkedAccounts status={status} now={now} isAdmin={isAdmin} onChange={show} />
            {isAdmin && (
              // Just back from Google: open the login that was connected and
              // list its Ads accounts straight away.
              <AccountPicker
                linkedNow={status.accounts}
                onSaved={show}
                onUsage={setUsage}
                initialLogin={fromGoogle.login}
                initialDiscover={Boolean(banner?.ok && fromGoogle.login)}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}

function LinkedAccounts({
  status,
  now,
  isAdmin,
  onChange,
}: {
  status: Status;
  now: number;
  isAdmin: boolean;
  onChange: (s: Status) => void;
}) {
  const [syncing, setSyncing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [grantSaving, setGrantSaving] = useState<string | null>(null);
  // Ad Grants is for nonprofits: the box shows for them, or on an account already marked (to unmark it).
  const slug = useClientSlug();
  const list = useClientList();
  const nonprofit = list && "clients" in list ? list.clients.find((c) => c.slug === slug)?.nonprofit === true : false;
  const [grantError, setGrantError] = useState<string | null>(null);

  // Marks an account as a Google Ad Grants account (only the app's own record:
  // nothing is sent to Google Ads), which shows the dashboard's Ad Grants tab.
  async function setAdGrants(customerId: string, adGrants: boolean) {
    setGrantSaving(customerId);
    setGrantError(null);
    try {
      const d = await fetch(api("/api/google-ads/accounts"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, adGrants }),
      }).then(readJson);
      const accounts: LinkedAccount[] = d.accounts ?? [];
      onChange({ accounts, usage: status.usage });
    } catch (e) {
      setGrantError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setGrantSaving(null);
    }
  }

  async function syncNow() {
    setSyncing(true);
    setNote(null);
    try {
      const d = await fetch(api("/api/google-ads/sync"), { method: "POST" }).then(readJson);
      onChange({ accounts: d.accounts ?? [], usage: d.usage ?? null });
      setNote(d.remaining ? `${plural(d.remaining, "account")} didn't fit in this run and will sync tonight.` : "Sync finished.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Sync failed.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Card
      title="Linked Ads accounts"
      description="Campaign cost, clicks, impressions and conversions, refreshed every night. Read-only: the app never changes anything in Google Ads."
    >
      {status.accounts.length === 0 ? (
        <p className="text-sm text-zinc-500">
          No Ads accounts are linked to this client yet.{" "}
          {isAdmin ? "Pick them below." : "An admin can link them on this page."}
        </p>
      ) : (
        <ul className="divide-y divide-zinc-100">
          {status.accounts.map((a) => {
            const ok = a.status === "ok";
            const stale = ok && !a.pending && (!a.lastSyncedAt || now - Date.parse(a.lastSyncedAt) > STALE_MS);
            return (
              <li key={a.customerId} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-zinc-900">{a.name ?? formatCustomerId(a.customerId)}</span>
                  <span className="text-xs text-zinc-400">{formatCustomerId(a.customerId)}</span>
                  {!ok ? (
                    <Badge tone="amber">
                      <AlertTriangle size={12} /> Needs attention
                    </Badge>
                  ) : a.pending ? (
                    <Badge>
                      <Clock size={12} /> Waiting for first sync
                    </Badge>
                  ) : stale ? (
                    <Badge tone="amber">
                      <Clock size={12} /> Not synced recently
                    </Badge>
                  ) : (
                    <Badge tone="green">
                      <CheckCircle2 size={12} /> Up to date
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-sm text-zinc-500">
                  {!ok
                    ? adsStatusMessage(a.status, a.loginEmail)
                    : a.pending
                      ? `The first sync pulls the last 90 days. It runs tonight${isAdmin ? ", or now with Sync now" : ""}.`
                      : `Last synced ${ago(a.lastSyncedAt, now)}.${stale && isAdmin ? " If this persists, check that CRON_SECRET is set in Vercel." : ""}`}
                </p>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {[a.currencyCode, a.timeZone, a.loginEmail && `Read with ${a.loginEmail}`].filter(Boolean).join(" · ")}
                </p>
                {isAdmin && a.adGrants !== null && (nonprofit || a.adGrants) ? (
                  <label className="mt-2 inline-flex items-center gap-2 text-sm text-zinc-700">
                    <input
                      type="checkbox"
                      checked={a.adGrants}
                      disabled={grantSaving !== null}
                      onChange={(e) => setAdGrants(a.customerId, e.target.checked)}
                      className="h-4 w-4 rounded border-zinc-300 text-green-600 focus:ring-green-500"
                    />
                    Google Ad Grants account
                    {grantSaving === a.customerId && <Loader2 size={14} className="animate-spin text-zinc-400" />}
                  </label>
                ) : (
                  a.adGrants && (
                    <p className="mt-1">
                      <Badge tone="green">Google Ad Grants account</Badge>
                    </p>
                  )
                )}
                {isAdmin && !ok && a.detail && (
                  <p className="mt-1 break-words rounded bg-zinc-50 px-2 py-1 font-mono text-xs text-zinc-500">{a.detail}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {isAdmin && status.accounts.length > 0 && (nonprofit || status.accounts.some((a) => a.adGrants)) && (
        <p className="mt-3 text-xs text-zinc-500">
          {status.accounts.some((a) => a.adGrants === null)
            ? "To mark Google Ad Grants accounts, run supabase/migrations/20261216_ad_grants.sql in Supabase, then refresh."
            : "Mark a nonprofit's Google Ad Grants accounts to check them against the program's rules on the Ad Grants Health page."}
        </p>
      )}
      {grantError && <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{grantError}</p>}
      {isAdmin && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-100 pt-4">
          {status.accounts.length > 0 && (
            <button type="button" onClick={syncNow} disabled={syncing} className={secondaryClass}>
              <RefreshCw size={14} className={syncing ? "animate-spin" : undefined} />
              {syncing ? "Syncing…" : "Sync now"}
            </button>
          )}
          {note && <span className="text-sm text-zinc-600">{note}</span>}
          {status.usage && (
            <span className="ml-auto text-xs text-zinc-400">
              Google Ads requests in the last 24 hours: {status.usage.used.toLocaleString()} of {status.usage.limit.toLocaleString()}
            </span>
          )}
        </div>
      )}
    </Card>
  );
}

// Admins: pick the Google login and the Ads accounts this client shows.
function AccountPicker({
  linkedNow,
  onSaved,
  onUsage,
  initialLogin,
  initialDiscover,
}: {
  linkedNow: LinkedAccount[];
  onSaved: (s: Status) => void;
  onUsage: (u: Usage) => void;
  initialLogin: string | null;
  initialDiscover: boolean;
}) {
  const [picker, setPicker] = useState<Picker | null>(null);
  const [loading, setLoading] = useState<"login" | "discover" | null>(initialDiscover ? "discover" : "login");
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Linked accounts this login doesn't list (read with another login, or no
  // longer open to this one): ticked ones stay linked as they are.
  const [others, setOthers] = useState<string[]>([]);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const run = useCallback(
    (loginId: string | null, discover: boolean) => {
      const p = new URLSearchParams();
      if (loginId) p.set("login", loginId);
      if (discover) p.set("discover", "1");
      return fetch(api(`/api/google-ads/accounts?${p}`))
        .then(readJson)
        .then((d: Picker) => {
          setPicker(d);
          if (d.usage) onUsage(d.usage);
          if (d.state !== "ok") return;
          const list = d.accounts ?? [];
          const found = new Set(list.map((a) => a.id));
          // Linked accounts stay ticked; with none linked yet, the ones linked
          // to the client's GA4 property are suggested.
          const pre = d.linked.length
            ? d.linked.filter((id) => found.has(id))
            : list.filter((a) => isLinkable(a) && (d.suggested ?? []).includes(a.id)).map((a) => a.id);
          const rest = d.linked.filter((id) => !found.has(id));
          setSelected(new Set(pre));
          setOthers(rest);
          setKeep(new Set(rest));
          setQuery("");
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load."))
        .finally(() => setLoading(null));
    },
    [onUsage]
  );
  useEffect(() => {
    run(initialLogin, initialDiscover);
  }, [run, initialLogin, initialDiscover]);

  function reload(loginId: string | null, discover: boolean) {
    setLoading(discover ? "discover" : "login");
    setError(null);
    setSaved(null);
    run(loginId, discover);
  }

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const accounts = picker?.accounts ?? [];
  const login = picker?.logins.find((l) => l.id === picker.loginId) ?? null;

  async function save() {
    if (!picker?.loginId) return;
    const chosen = accounts.filter((a) => selected.has(a.id));
    const kept = others.filter((id) => keep.has(id));
    const removed = picker.linked.filter((id) => !selected.has(id) && !keep.has(id));
    if (
      removed.length &&
      !window.confirm(
        `Unlink ${plural(removed.length, "Ads account")} from this client? Data synced for ${removed.length === 1 ? "it" : "them"} is deleted unless another client shows ${removed.length === 1 ? "it" : "them"}.`
      )
    )
      return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const d = await fetch(api("/api/google-ads/accounts"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          loginId: picker.loginId,
          accounts: chosen.map((a) => ({
            customerId: a.id,
            loginCustomerId: a.loginCustomerId,
            name: a.name,
            currencyCode: a.currencyCode,
            timeZone: a.timeZone,
          })),
          keep: kept,
        }),
      }).then(readJson);
      onSaved({ accounts: d.accounts ?? [], usage: d.usage ?? null });
      setPicker((p) => (p ? { ...p, linked: [...chosen.map((a) => a.id), ...kept] } : p));
      setSaved(d.remaining ? `Saved. ${plural(d.remaining, "account")} will fill during tonight's sync.` : "Saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Saving failed.");
    } finally {
      setSaving(false);
    }
  }

  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/[\s-]/g, "");
  const visible = q ? accounts.filter((a) => a.name.toLowerCase().includes(q) || (qDigits !== "" && a.id.includes(qDigits))) : accounts;
  const managerNames = new Map((picker?.managers ?? []).map((m) => [m.id, m.name]));
  const groups = new Map<string, DiscoveredAccount[]>();
  for (const a of visible) {
    const key = a.loginCustomerId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const groupList = [...groups]
    .map(([key, list]) => ({
      key,
      label: key ? `${managerNames.get(key) ?? "Manager account"} (${formatCustomerId(key)})` : "Direct access",
      list,
    }))
    .sort((a, b) => (a.key === "" ? -1 : b.key === "" ? 1 : a.label.localeCompare(b.label)));
  const suggested = new Set(picker?.suggested ?? []);
  const skipped = picker?.skipped ?? [];
  const tooMany = selected.size + keep.size > MAX_LINKED_ACCOUNTS;
  const linkedNames = new Map(linkedNow.map((a) => [a.customerId, a]));

  return (
    <Card
      title="Choose Ads accounts"
      description="Pick the Google login that can open this client's Google Ads accounts, then the accounts to show on the dashboard."
    >
      {!picker ? (
        loading ? (
          <p className="flex items-center gap-2 text-sm text-zinc-400">
            <Loader2 size={14} className="animate-spin" /> Loading…
          </p>
        ) : (
          error && <p className="text-sm text-red-600">{error}</p>
        )
      ) : (
        <div className="space-y-4">
          {picker.logins.length > 0 && (
            <div>
              <label htmlFor="ads-login" className="mb-1 block text-sm font-medium text-zinc-700">
                Google login
              </label>
              <select
                id="ads-login"
                className={inputClass}
                value={picker.loginId ?? ""}
                disabled={loading !== null || saving}
                onChange={(e) => reload(e.target.value, false)}
              >
                {picker.logins.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.email}
                    {l.needsReconnect ? " (reconnect needed)" : l.hasAds === false ? " (Google Ads not allowed yet)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-zinc-400">
              <Loader2 size={14} className="animate-spin" />
              {loading === "discover" ? "Finding Ads accounts…" : "Loading…"}
            </p>
          ) : picker.state === "no_logins" ? (
            <div className="space-y-3">
              <p className="text-sm text-zinc-500">Connect the Google account that can open your Google Ads accounts.</p>
              <a href={oauthUrl("1")} className={primaryClass}>
                <Plug size={16} /> Connect Google account
              </a>
            </div>
          ) : picker.state === "needs_ads_scope" ? (
            <div className="space-y-3">
              <p className="text-sm text-zinc-500">{login?.email ?? "This login"} hasn&apos;t allowed Google Ads access yet.</p>
              <a href={oauthUrl("1", login?.email)} className={primaryClass}>
                <Plug size={16} /> Allow Google Ads access
              </a>
            </div>
          ) : picker.state === "needs_reconnect" ? (
            <div className="space-y-3">
              <p className="text-sm text-zinc-500">Google access for {login?.email ?? "this login"} expired or was revoked.</p>
              <a href={oauthUrl("all", login?.email)} className={primaryClass}>
                <Plug size={16} /> Reconnect
              </a>
            </div>
          ) : picker.state === "error" ? (
            <div className="space-y-3">
              <p className="text-sm text-red-600">{picker.error ?? "Something went wrong."}</p>
              <button type="button" onClick={() => reload(picker.loginId, false)} className={secondaryClass}>
                Try again
              </button>
            </div>
          ) : picker.state === "ready" ? (
            <div className="space-y-3">
              <p className="text-sm text-zinc-500">
                Lists every Ads account {login?.email ?? "this login"} can open, including the ones under its manager accounts.
              </p>
              <button type="button" onClick={() => reload(picker.loginId, true)} className={primaryClass}>
                Load Ads accounts
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {accounts.length === 0 ? (
                <p className="text-sm text-zinc-500">{login?.email ?? "This login"} can&apos;t open any Google Ads accounts.</p>
              ) : (
                <>
                  {accounts.length > 8 && (
                    <div className="relative">
                      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                      <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search by name or ID"
                        className={`${inputClass} pl-8`}
                      />
                    </div>
                  )}
                  <div className="max-h-[28rem] overflow-y-auto rounded-lg border border-zinc-200">
                    {groupList.length === 0 && <p className="px-3 py-4 text-sm text-zinc-400">No accounts match.</p>}
                    {groupList.map((g) => (
                      <div key={g.key || "direct"}>
                        <p className="sticky top-0 border-b border-zinc-100 bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-500">{g.label}</p>
                        {g.list.map((a) => {
                          const linkable = isLinkable(a);
                          const checked = selected.has(a.id);
                          return (
                            <label
                              key={a.id}
                              className={`flex items-start gap-3 border-b border-zinc-100 px-3 py-2 last:border-b-0 ${
                                linkable || checked ? "cursor-pointer hover:bg-zinc-50" : "cursor-not-allowed opacity-60"
                              }`}
                            >
                              <input
                                type="checkbox"
                                className="mt-0.5 h-4 w-4 accent-green-600"
                                checked={checked}
                                disabled={!linkable && !checked}
                                onChange={() => setSelected((s) => toggle(s, a.id))}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                  <span className="text-sm font-medium text-zinc-900">{a.name}</span>
                                  <span className="text-xs text-zinc-400">{formatCustomerId(a.id)}</span>
                                  {suggested.has(a.id) && <Badge tone="green">Linked in GA4</Badge>}
                                  {a.testAccount && <Badge>Test account</Badge>}
                                  {!linkable && <Badge>{statusLabel(a.status)}</Badge>}
                                </span>
                                <span className="mt-0.5 block text-xs text-zinc-400">
                                  {[a.via.length > 1 && `Via ${a.via.slice(1).join(" > ")}`, a.currencyCode, a.timeZone].filter(Boolean).join(" · ")}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {others.length > 0 && (
                <div className="rounded-lg border border-zinc-200">
                  <p className="border-b border-zinc-100 bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-500">
                    Already linked, not in this login&apos;s list
                  </p>
                  {others.map((id) => {
                    const a = linkedNames.get(id);
                    return (
                      <label key={id} className="flex cursor-pointer items-start gap-3 border-b border-zinc-100 px-3 py-2 last:border-b-0 hover:bg-zinc-50">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 accent-green-600"
                          checked={keep.has(id)}
                          onChange={() => setKeep((s) => toggle(s, id))}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="text-sm font-medium text-zinc-900">{a?.name ?? formatCustomerId(id)}</span>{" "}
                          <span className="text-xs text-zinc-400">{formatCustomerId(id)}</span>
                          {a?.loginEmail && <span className="mt-0.5 block text-xs text-zinc-400">Read with {a.loginEmail}</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              {picker.truncated && (
                <p className="text-xs text-amber-700">This login reaches more accounts than one load reads, so some may be missing from the list.</p>
              )}
              {skipped.length > 0 && (
                <p className="text-xs text-zinc-400">
                  Couldn&apos;t read {plural(skipped.length, "account")} (cancelled, or no access): {skipped.map(formatCustomerId).join(", ")}.
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={save} disabled={saving || tooMany} className={primaryClass}>
                  {saving ? (
                    <>
                      <Loader2 size={14} className="animate-spin" /> Saving and syncing…
                    </>
                  ) : (
                    "Save"
                  )}
                </button>
                <span className={`text-sm ${tooMany ? "text-red-600" : "text-zinc-500"}`}>
                  {tooMany ? `Pick up to ${MAX_LINKED_ACCOUNTS} accounts per client.` : `${selected.size + keep.size} selected`}
                </span>
                {saved && <span className="text-sm text-green-700">{saved}</span>}
              </div>
            </div>
          )}

          {picker.state !== "no_logins" && (
            <p className="border-t border-zinc-100 pt-3 text-sm text-zinc-500">
              Ads accounts under a different Google login?{" "}
              <a href={oauthUrl("1")} className="font-medium text-green-700 hover:underline">
                Connect another Google account
              </a>
            </p>
          )}
          <p className="text-xs text-zinc-400">
            Google&apos;s consent screen asks for full Google Ads access because Google Ads has no read-only permission. This app only reads
            reports and never changes anything in Google Ads.
          </p>
        </div>
      )}
    </Card>
  );
}
