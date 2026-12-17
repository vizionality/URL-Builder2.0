"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { BackToIntegrations } from "@/components/integrations/IntegrationIcons";
import { api, useClientPath } from "@/lib/client-scope";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";
import { formatWhen } from "@/lib/dates";

type Status = {
  configured: boolean;
  givebutter: { status: string; syncedAt: string | null; connectedAt: string; errorCode: string | null } | null;
  counts: { givebutter: number; csv: number };
};

const primary = "inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
const secondary = "inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";

async function readJson(r: Response) {
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong.");
  return d;
}

// Donation sources: the client's Givebutter connection (read-only, an API key
// the client creates) and the CSV imports, for the Donations page.
export default function DonationsIntegrationPage() {
  const to = useClientPath();
  const me = useMe();
  const isAdmin = me ? atLeast(me.role, "admin") : false;
  const [status, setStatus] = useState<Status | null>(null);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    fetch(api("/api/donations/connection"))
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (d.code === "setup") return setSetupNeeded(true);
        if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Couldn't load.");
        setError(null);
        setStatus(d as Status);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load."));
  }, []);
  useEffect(() => load(), [load]);

  async function send(kind: "connect" | "sync") {
    setBusy(kind);
    setNote(null);
    try {
      const d = await fetch(api("/api/donations/connection"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "connect" ? { apiKey: key } : { action: "sync" }),
      }).then(readJson);
      setKey("");
      const r = d.read as { seen: number; donations: number; withUtm: number; truncated: boolean };
      setNote({
        ok: true,
        text: `Read ${r.seen.toLocaleString("en-US")} transactions: ${r.donations.toLocaleString("en-US")} donations in the window, ${r.withUtm.toLocaleString("en-US")} with UTM fields.${r.withUtm === 0 && r.donations > 0 ? " None carry UTMs yet, so they can't be matched to campaigns: tag the donation page links." : ""}${r.truncated ? " There are more than 5,000; the rest come in the nightly syncs." : ""}`,
      });
      load();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't connect." });
      load();
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect Givebutter? Its API key is deleted here; the donations already read stay.")) return;
    setBusy("disconnect");
    try {
      await fetch(api("/api/donations/connection"), { method: "DELETE" }).then(readJson);
      load();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't disconnect." });
    } finally {
      setBusy(null);
    }
  }

  const gb = status?.givebutter ?? null;
  return (
    <>
      <Header title="Donations" subtitle="Integration setup" />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        <BackToIntegrations />
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {setupNeeded ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Donations aren&apos;t set up in the database yet. Run supabase/migrations/20270101_donations.sql in Supabase, then refresh.
          </p>
        ) : !status ? (
          !error && (
            <p className="flex items-center gap-2 text-sm text-zinc-400">
              <Loader2 size={14} className="animate-spin" /> Loading…
            </p>
          )
        ) : (
          <>
            <Card title="Givebutter">
              <div className="space-y-3 text-sm text-zinc-600">
                <p>
                  Reads the client&apos;s donations every night, with the UTM fields Givebutter saves on each. Read-only: nothing is changed in Givebutter,
                  and names, emails and addresses aren&apos;t kept.
                </p>
                {!status.configured ? (
                  <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
                    Donations aren&apos;t set up on the server yet: add DONATIONS_KEY in Vercel (a 32-byte base64 key, like META_TOKEN_KEY), then redeploy.
                  </p>
                ) : gb ? (
                  gb.status === "reconnect" ? (
                    <p className="flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-amber-800">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0" /> Givebutter stopped accepting the API key. Paste a new one below.
                    </p>
                  ) : gb.status === "ok" ? (
                    <p className="flex items-center gap-2 text-green-700">
                      <CheckCircle2 size={16} /> Connected
                      {gb.syncedAt && <span className="text-zinc-500">{` · synced ${formatWhen(gb.syncedAt)}`}</span>}
                      <span className="text-zinc-500">{` · ${status.counts.givebutter.toLocaleString("en-US")} donations`}</span>
                    </p>
                  ) : (
                    <p className="text-amber-800">
                      {gb.status === "pending"
                        ? "Waiting for the first read."
                        : gb.status === "rate_limited"
                          ? "Givebutter asked us to slow down; it tries again tonight."
                          : `The last read failed${gb.errorCode ? ` (code ${gb.errorCode})` : ""}; it tries again tonight.`}
                    </p>
                  )
                ) : (
                  <p>Not connected.</p>
                )}
                {isAdmin && status.configured && (
                  <>
                    {(!gb || gb.status === "reconnect") && (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void send("connect");
                        }}
                      >
                        <input
                          type="password"
                          autoComplete="off"
                          value={key}
                          onChange={(e) => setKey(e.target.value)}
                          placeholder="Givebutter API key"
                          aria-label="Givebutter API key"
                          className="min-w-0 flex-1 rounded-lg border border-zinc-200 px-3 py-1.5 sm:max-w-sm"
                        />
                        <button type="submit" disabled={!key.trim() || busy !== null} className={primary}>
                          {busy === "connect" ? <Loader2 size={14} className="animate-spin" /> : null} Test and connect
                        </button>
                      </form>
                    )}
                    {!gb && <p className="text-xs text-zinc-500">The client creates the key in Givebutter: Settings, Integrations, API.</p>}
                    {gb && gb.status !== "reconnect" && (
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => void send("sync")} disabled={busy !== null} className={secondary}>
                          <RefreshCw size={14} className={busy === "sync" ? "animate-spin" : ""} /> Sync now
                        </button>
                        <button type="button" onClick={() => void disconnect()} disabled={busy !== null} className={secondary}>
                          Disconnect
                        </button>
                      </div>
                    )}
                  </>
                )}
                {!isAdmin && !gb && <p>Ask an admin to connect Givebutter.</p>}
                {note && <p className={note.ok ? "text-green-700" : "text-red-700"}>{note.text}</p>}
              </div>
            </Card>
            <Card title="CSV imports">
              <p className="text-sm text-zinc-600">
                {status.counts.csv
                  ? `${status.counts.csv.toLocaleString("en-US")} donations imported from CSV files. `
                  : "For Donorbox, Bloomerang or any other platform, import a CSV of donations on the Donations page. "}
                <Link href={to("/donations")} className="font-medium text-green-700 hover:underline">
                  Open Donations
                </Link>
              </p>
            </Card>
          </>
        )}
      </main>
    </>
  );
}
