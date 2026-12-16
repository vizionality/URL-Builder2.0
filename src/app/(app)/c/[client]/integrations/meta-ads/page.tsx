"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Plug, RefreshCw } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { BackToIntegrations } from "@/components/integrations/IntegrationIcons";
import { api } from "@/lib/client-scope";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";
import { metaResultMessage } from "@/lib/meta-core";
import { useInBrowser } from "@/lib/use-in-browser";
import { formatWhen } from "@/lib/dates";

type SyncInfo = { status: string; syncedAt: string | null; code: string | null } | null;
type Linked = { id: string; name: string | null; currency: string | null; timeZone: string | null; sync?: SyncInfo };
type Found = { id: string; name: string; currency: string | null; timeZone: string | null; business: string | null; active: boolean };

type Status = {
  configured: boolean;
  connected: boolean;
  needsReconnect: boolean;
  login: string | null;
  daysLeft: number | null;
  linked: Linked[];
  state?: "ok" | "needs_reconnect" | "error";
  accounts?: Found[];
  truncated?: boolean;
  error?: string;
};

async function readJson(r: Response) {
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong.");
  return d;
}

// Meta Ads setup: the account's Meta login (used read-only) and which ad
// accounts this client shows. Nothing is ever changed in Meta.
export default function MetaAdsIntegrationPage() {
  const me = useMe();
  const isAdmin = me ? atLeast(me.role, "admin") : false;
  // Back from Meta: ?meta= says how it went (read once hydrated: the server
  // renders without it).
  const inBrowser = useInBrowser();
  const banner = inBrowser ? metaResultMessage(new URLSearchParams(window.location.search).get("meta")) : null;
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [loading, setLoading] = useState(true);

  // Callers that reload set loading themselves (the first load starts with it).
  const load = useCallback((discover: boolean) => {
    fetch(api(`/api/meta/accounts${discover ? "?discover=1" : ""}`))
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (d.code === "setup") {
          setSetupNeeded(true);
          return;
        }
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load.");
        setError(null);
        setStatus({ ...(d as Status), linked: Array.isArray(d.linked) ? d.linked : [] });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load."))
      .finally(() => setLoading(false));
  }, []);
  // Admins see the ad accounts straight away; others only the status.
  useEffect(() => {
    if (me) load(isAdmin);
  }, [me, isAdmin, load]);
  const reload = useCallback(
    (discover: boolean) => {
      setLoading(true);
      load(discover);
    },
    [load]
  );

  return (
    <>
      <Header title="Meta Ads" subtitle="Integration setup" />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        <BackToIntegrations />
        {banner && (
          <p className={`rounded-md px-3 py-2 text-sm ${banner.ok ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{banner.text}</p>
        )}
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {setupNeeded ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Meta Ads isn&apos;t set up in the database yet. Run supabase/migrations/20261227_meta_ads.sql and 20261228_meta_ads_sync.sql in Supabase, then refresh.
          </p>
        ) : !status ? (
          !error && (
            <p className="flex items-center gap-2 text-sm text-zinc-400">
              <Loader2 size={14} className="animate-spin" /> Loading…
            </p>
          )
        ) : (
          <>
            <Connection status={status} isAdmin={isAdmin} everyClient={me?.clients === null} onChange={() => reload(isAdmin)} />
            {isAdmin && status.connected && !status.needsReconnect ? (
              <Picker status={status} loading={loading} onRefresh={() => reload(true)} onSaved={(linked) => setStatus({ ...status, linked })} />
            ) : (
              <LinkedList linked={status.linked} />
            )}
          </>
        )}
      </main>
    </>
  );
}

function Connection({
  status,
  isAdmin,
  everyClient,
  onChange,
}: {
  status: Status;
  isAdmin: boolean;
  everyClient: boolean;
  onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function disconnect() {
    if (!window.confirm("Disconnect Meta? Meta ad results stop updating for every client until someone connects again.")) return;
    setBusy(true);
    setNote(null);
    try {
      await fetch(api("/api/meta/accounts"), { method: "DELETE" }).then(readJson);
      onChange();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn't disconnect.");
    } finally {
      setBusy(false);
    }
  }

  const connectHref = api("/api/meta/oauth/start");
  return (
    <Card title="Meta login">
      <div className="space-y-3 text-sm text-zinc-600">
        <p>
          The app reads ad spend and results with one Meta login for your account. Meta asks the login to allow reading and
          managing ads, but the app only reads: it never creates, changes or deletes ads.
        </p>
        {!status.configured ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
            Meta isn&apos;t set up on the server yet: add META_APP_ID, META_APP_SECRET, META_CONFIG_ID and META_TOKEN_KEY in
            Vercel, then redeploy.
          </p>
        ) : !status.connected ? (
          <p>Not connected.</p>
        ) : status.needsReconnect ? (
          <p className="flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-amber-800">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            Meta stopped accepting this login (it expired, was removed or the password changed). Reconnect Meta to keep the
            results updating.
          </p>
        ) : (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-green-700">
            <CheckCircle2 size={16} />
            Connected{status.login ? ` as ${status.login}` : ""}
            {status.daysLeft !== null && (
              <span className="text-zinc-500">
                {" "}
                (reconnect within {Math.max(status.daysLeft, 0)} {status.daysLeft === 1 ? "day" : "days"})
              </span>
            )}
          </p>
        )}
        {isAdmin && status.configured && (
          <div className="flex flex-wrap gap-2">
            <a
              href={connectHref}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-1.5 font-medium text-white hover:bg-green-700"
            >
              <Plug size={14} /> {status.connected ? "Reconnect Meta" : "Connect Meta"}
            </a>
            {status.connected && everyClient && (
              <button
                type="button"
                onClick={disconnect}
                disabled={busy}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                Disconnect
              </button>
            )}
          </div>
        )}
        {!isAdmin && !status.connected && <p>Ask an admin to connect Meta.</p>}
        {note && <p className="text-red-700">{note}</p>}
      </div>
    </Card>
  );
}

// How an account's nightly sync is going, under its name.
function SyncNote({ sync }: { sync: SyncInfo | undefined }) {
  if (!sync) return null;
  const when = formatWhen(sync.syncedAt);
  const [text, warn] =
    sync.status === "ok"
      ? [`Synced ${when}`, false]
      : sync.status === "pending"
        ? ["Waiting for the first sync (tonight, or right after Save)", false]
        : sync.status === "reconnect"
          ? ["Not syncing: reconnect Meta", true]
          : sync.status === "no_access"
            ? ["Not syncing: this Meta login can't read its results", true]
            : sync.status === "rate_limited"
              ? ["Meta asked us to slow down; tries again tonight", true]
              : [`Last sync failed${sync.code ? ` (code ${sync.code})` : ""}; tries again tonight`, true];
  return <span className={`block text-xs ${warn ? "text-amber-700" : "text-zinc-500"}`}>{text}</span>;
}

function LinkedList({ linked }: { linked: Linked[] }) {
  return (
    <Card title="This client's ad accounts">
      {linked.length === 0 ? (
        <p className="text-sm text-zinc-500">None linked yet.</p>
      ) : (
        <ul className="divide-y divide-zinc-100 text-sm">
          {linked.map((a) => (
            <li key={a.id} className="py-2">
              <span className="font-medium text-zinc-800">{a.name ?? `Ad account ${a.id}`}</span>{" "}
              <span className="text-zinc-500">({a.id})</span>
              <SyncNote sync={a.sync} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Picker({
  status,
  loading,
  onRefresh,
  onSaved,
}: {
  status: Status;
  loading: boolean;
  onRefresh: () => void;
  onSaved: (linked: Linked[]) => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(status.linked.map((a) => a.id)));
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const accounts = status.accounts ?? [];
  const q = query.trim().toLowerCase();
  const shown = q
    ? accounts.filter((a) => a.name.toLowerCase().includes(q) || a.id.includes(q) || (a.business ?? "").toLowerCase().includes(q))
    : accounts;
  // Linked accounts this login can no longer read stay listed so they can be unticked.
  const gone = status.linked.filter((l) => !accounts.some((a) => a.id === l.id));
  const changed =
    chosen.size !== status.linked.length || status.linked.some((a) => !chosen.has(a.id));

  function toggle(id: string) {
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setNote(null);
    try {
      const d = await fetch(api("/api/meta/accounts"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accounts: [...chosen] }),
      }).then(readJson);
      onSaved(d.linked ?? []);
      setNote({ ok: true, text: "Saved. New accounts are filled with the last 90 days." });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't save." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="This client's ad accounts">
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or ID"
            className="min-w-0 flex-1 rounded-lg border border-zinc-200 px-3 py-1.5 sm:max-w-xs"
          />
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh list
          </button>
        </div>
        {status.state === "error" && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">{status.error}</p>}
        {status.state === "ok" && accounts.length === 0 && (
          <p className="text-zinc-500">
            This Meta login can&apos;t see any ad accounts. Give it access in Meta Business Settings, then refresh.
          </p>
        )}
        {status.truncated && <p className="text-zinc-500">Showing the first 1,000 ad accounts.</p>}
        <ul className="max-h-96 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
          {gone.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" checked={chosen.has(a.id)} onChange={() => toggle(a.id)} aria-label={`Link ${a.name ?? a.id}`} />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-zinc-800">{a.name ?? `Ad account ${a.id}`}</span>{" "}
                <span className="text-zinc-500">({a.id})</span>
                <span className="ml-2 text-xs text-amber-700">This login can no longer read it</span>
                <SyncNote sync={a.sync} />
              </span>
            </li>
          ))}
          {shown.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" checked={chosen.has(a.id)} onChange={() => toggle(a.id)} aria-label={`Link ${a.name}`} />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-zinc-800">{a.name}</span> <span className="text-zinc-500">({a.id})</span>
                <span className="block text-xs text-zinc-500">
                  {[a.business, a.currency, a.timeZone, a.active ? null : "Not active"].filter(Boolean).join(" · ")}
                </span>
                <SyncNote sync={status.linked.find((l) => l.id === a.id)?.sync} />
              </span>
            </li>
          ))}
          {loading && accounts.length === 0 && (
            <li className="flex items-center gap-2 px-3 py-2 text-zinc-400">
              <Loader2 size={14} className="animate-spin" /> Reading ad accounts from Meta…
            </li>
          )}
        </ul>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={saving || !changed}
            className="rounded-lg bg-green-600 px-3 py-1.5 font-medium text-white hover:bg-green-700 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
          <span className="text-zinc-500">{chosen.size} selected</span>
          {note && <span className={note.ok ? "text-green-700" : "text-red-700"}>{note.text}</span>}
        </div>
      </div>
    </Card>
  );
}
