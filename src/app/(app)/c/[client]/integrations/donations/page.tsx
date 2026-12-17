"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Copy, Link2, Loader2, RefreshCw } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { BackToIntegrations } from "@/components/integrations/IntegrationIcons";
import { api, useClientPath } from "@/lib/client-scope";
import { useMe } from "@/lib/use-me";
import { atLeast } from "@/lib/roles";
import { formatWhen } from "@/lib/dates";
import { copyText } from "@/lib/clipboard";
import { PLATFORMS, PLATFORM_INFO, type DonationSource, type Platform } from "@/lib/donations";

type Connection = { status: string; syncedAt: string | null; connectedAt: string; errorCode: string | null };
type KeyLink = { state: "active" | "used" | "cancelled" | "expired"; createdAt: string; expiresAt: string; usedAt: string | null };

type Status = {
  configured: boolean;
  // False until the key request links migration runs.
  linksReady: boolean;
  // False until the form submissions migration runs.
  formsReady?: boolean;
  platforms: Record<Platform, { connection: Connection | null; keyLink: KeyLink | null }>;
  counts: Record<DonationSource | "forms", number>;
};

const primary = "inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
const secondary = "inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
const input = "min-w-0 flex-1 rounded-lg border border-zinc-200 px-3 py-1.5 sm:max-w-sm";

async function readJson(r: Response) {
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong.");
  return d;
}

const DESCRIPTIONS: Record<Platform, string> = {
  givebutter: "Reads the client's Givebutter donations every night, with the UTM fields Givebutter saves on each.",
  donorbox:
    "Reads the client's Donorbox donations every night, with the UTM fields Donorbox saves on each. Donorbox's API is a paid add-on on the client's Donorbox account, and it signs in with their Donorbox login email and API key.",
  bloomerang:
    "Reads the client's Bloomerang gifts every night (donations, recurring and pledge payments). Bloomerang doesn't keep UTM fields, so gifts are grouped by their appeal, campaign or fund name.",
  engagingnetworks:
    "Reads the client's form submissions every night (petitions, messages and calls to officials, surveys, data capture forms, email sign-ups and e-cards), with the UTM fields Engaging Networks saves on each, for the Form submissions page. Engaging Networks keeps 31 days for this, so the first read reaches that far back.",
  actionnetwork:
    "Reads the client's form submissions, petition signatures, letter campaign messages and survey responses every night for the Form submissions page. Action Network keeps no UTM fields: each submission's source code (?source= on the link) is kept instead, so these can't be matched to ad campaigns by UTM. The first read reaches back 90 days. API keys are an Action Network partner feature.",
  everyaction:
    "Reads the client's online form submissions every night (petitions, advocacy, sign-ups, surveys and other forms; not contributions) for the Form submissions page. EveryAction prepares each export in the background, so new submissions can take until the next sync to show. The first read reaches back 90 days. The API key needs access to EveryAction's Changed Entity Export.",
};

function PlatformCard({ platform, status, isAdmin, reload }: { platform: Platform; status: Status; isAdmin: boolean; reload: () => void }) {
  const info = PLATFORM_INFO[platform];
  const { connection: conn, keyLink: link } = status.platforms[platform];
  const [key, setKey] = useState("");
  const [login, setLogin] = useState("");
  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | "link" | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  // The link just made: its address is shown only now (the server keeps a hash).
  const [newLink, setNewLink] = useState<string | null>(null);
  const [linkNote, setLinkNote] = useState<string | null>(null);

  async function send(kind: "connect" | "sync") {
    setBusy(kind);
    setNote(null);
    try {
      const d = await fetch(api("/api/donations/connection"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "connect" ? { platform, apiKey: key, ...(info.needsLogin ? { login } : {}) } : { platform, action: "sync" }),
      }).then(readJson);
      setKey("");
      const r = d.read as {
        seen: number;
        count: number;
        withUtm: number;
        truncated: boolean;
        utmColumns?: boolean;
        waiting?: boolean;
        columns?: { found: Record<string, string>; utm: boolean; missing: string[] };
      };
      const n = (v: number) => v.toLocaleString("en-US");
      const what = info.kind === "forms" ? "form submissions" : "donations";
      const cols = r.columns;
      const colText = cols
        ? ` ${info.name}'s export: ${[
            cols.found.formName ? `form names from ${cols.found.formName}` : "",
            cols.found.date ? `dates from ${cols.found.date}` : "",
            cols.found.formType ? `form types from ${cols.found.formType}` : "",
          ]
            .filter(Boolean)
            .join(", ")}${cols.utm ? ", with UTM columns" : ", no UTM columns (submissions can't be matched to campaigns by UTM)"}.${
            cols.missing.length ? ` It has no ${cols.missing.join(" or ")} column, so its submissions may not be read.` : ""
          }`
        : "";
      if (r.waiting) {
        setNote({ ok: true, text: `Connected. ${info.name} is preparing the export: it's collected at the next sync (tonight), or press Sync now in a few minutes.${colText}` });
        reload();
        return;
      }
      setNote({
        ok: true,
        text: `Read ${n(r.seen)} records: ${n(r.count)} ${what} in the window${info.utms ? `, ${n(r.withUtm)} with UTM fields` : ""}.${
          r.utmColumns === false
            ? " The export has no External Reference columns, so UTMs can't be read: turn them on in Engaging Networks under Data & Reports, API Options, File format."
            : info.utms && r.withUtm === 0 && r.count > 0
              ? ` None carry UTMs yet, so they can't be matched to campaigns: tag the ${info.kind === "forms" ? "page" : "donation page"} links.`
              : ""
        }${r.truncated ? " There are more than the read takes at once; the rest come in the nightly syncs." : ""}${colText}`,
      });
      reload();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't connect." });
      reload();
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!window.confirm(`Disconnect ${info.name}? Its API key is deleted here; the donations already read stay.`)) return;
    setBusy("disconnect");
    try {
      await fetch(api(`/api/donations/connection?platform=${platform}`), { method: "DELETE" }).then(readJson);
      reload();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't disconnect." });
    } finally {
      setBusy(null);
    }
  }

  async function makeLink() {
    setBusy("link");
    setLinkNote(null);
    try {
      const d = await fetch(api("/api/donations/key-link"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform }),
      }).then(readJson);
      setNewLink(`${window.location.origin}/connect/${d.token as string}`);
      reload();
    } catch (e) {
      setLinkNote(e instanceof Error ? e.message : "Couldn't make the link.");
    } finally {
      setBusy(null);
    }
  }

  async function cancelLink() {
    if (!window.confirm("Cancel the key request link? It stops working at once.")) return;
    setBusy("link");
    setLinkNote(null);
    try {
      await fetch(api(`/api/donations/key-link?platform=${platform}`), { method: "DELETE" }).then(readJson);
      setNewLink(null);
      reload();
    } catch (e) {
      setLinkNote(e instanceof Error ? e.message : "Couldn't cancel the link.");
    } finally {
      setBusy(null);
    }
  }

  const needsKey = !conn || conn.status === "reconnect";
  const keyWord = info.keyLabel ?? "API key";
  const linkOpen = link?.state === "active" || Boolean(newLink);
  return (
    <Card title={info.name}>
      <div className="space-y-3 text-sm text-zinc-600">
        <p>
          {DESCRIPTIONS[platform]} Read-only: nothing is changed in {info.name}, and names, emails and addresses aren&apos;t kept.
        </p>
        {info.kind === "forms" && status.formsReady === false && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
            Form submissions aren&apos;t set up in the database yet. Run supabase/migrations/20270105_form_submissions.sql in Supabase, then refresh.
          </p>
        )}
        {!status.configured ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
            Donations aren&apos;t set up on the server yet: add DONATIONS_KEY in Vercel (a 32-byte base64 key, like META_TOKEN_KEY), then redeploy.
          </p>
        ) : conn ? (
          conn.status === "reconnect" ? (
            <p className="flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-amber-800">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {info.name} stopped accepting the API key. Paste a new one below.
            </p>
          ) : conn.status === "ok" ? (
            <p className="flex flex-wrap items-center gap-x-2 text-green-700">
              <CheckCircle2 size={16} /> Connected
              {conn.syncedAt && <span className="text-zinc-500">{` · synced ${formatWhen(conn.syncedAt)}`}</span>}
              <span className="text-zinc-500">
                {info.kind === "forms"
                  ? ` · ${status.counts.forms.toLocaleString("en-US")} form submissions`
                  : ` · ${status.counts[platform as DonationSource].toLocaleString("en-US")} donations`}
              </span>
            </p>
          ) : (
            <p className="text-amber-800">
              {conn.status === "pending"
                ? "Waiting for the first read."
                : conn.status === "rate_limited"
                  ? `${info.name} asked us to slow down; it tries again tonight.`
                  : `The last read failed${conn.errorCode ? ` (code ${conn.errorCode})` : ""}; it tries again tonight.`}
            </p>
          )
        ) : (
          <p>Not connected.</p>
        )}
        {isAdmin && status.configured && (
          <>
            {needsKey && (
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send("connect");
                }}
              >
                {info.needsLogin && (
                  <input
                    type={info.loginKind === "name" ? "text" : "email"}
                    autoComplete="off"
                    value={login}
                    onChange={(e) => setLogin(e.target.value)}
                    placeholder={info.loginKind === "name" ? `${info.name} application name` : `${info.name} login email`}
                    aria-label={info.loginKind === "name" ? `${info.name} application name` : `${info.name} login email`}
                    className={input}
                  />
                )}
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={`${info.name} ${keyWord}`}
                  aria-label={`${info.name} ${keyWord}`}
                  className={input}
                />
                <button type="submit" disabled={!key.trim() || (info.needsLogin && !login.trim()) || busy !== null} className={primary}>
                  {busy === "connect" ? <Loader2 size={14} className="animate-spin" /> : null} Test and connect
                </button>
              </form>
            )}
            {!conn && <p className="text-xs text-zinc-500">The client creates the {keyWord} in {info.name}: {(info.kind === "forms" ? info.keySteps : info.keySteps.slice(1)).join(" ")}</p>}
            {conn && conn.status !== "reconnect" && (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void send("sync")} disabled={busy !== null} className={secondary}>
                  <RefreshCw size={14} className={busy === "sync" ? "animate-spin" : ""} /> Sync now
                </button>
                <button type="button" onClick={() => void disconnect()} disabled={busy !== null} className={secondary}>
                  Disconnect
                </button>
              </div>
            )}
            {needsKey && (
              <div className="space-y-2 rounded-lg border border-zinc-200 p-3">
                <p className="font-medium text-zinc-800">Or ask the client to paste it</p>
                <p className="text-xs text-zinc-500">
                  A private link you send them yourself. They open it without an account, paste their key, and it connects. It works once, for 7 days.
                </p>
                {!status.linksReady ? (
                  <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
                    Key request links aren&apos;t set up in the database yet. Run supabase/migrations/20270102_donation_key_requests.sql in Supabase, then refresh.
                  </p>
                ) : (
                  <>
                    {newLink ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <input
                            readOnly
                            value={newLink}
                            aria-label={`${info.name} key request link`}
                            className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs"
                            onFocus={(e) => e.target.select()}
                          />
                          <button type="button" onClick={() => void copyText(newLink).then(() => setLinkNote("Copied."))} className={secondary}>
                            <Copy size={14} /> Copy
                          </button>
                        </div>
                        <p className="text-xs text-zinc-500">Copy it now: it isn&apos;t shown again. If you lose it, make a new one.</p>
                      </div>
                    ) : link?.state === "active" ? (
                      <p className="text-zinc-600">
                        A link is waiting for the client, made {formatWhen(link.createdAt)}, until {formatWhen(link.expiresAt)}.
                      </p>
                    ) : link?.state === "expired" ? (
                      <p className="text-zinc-500">The last link expired without being used.</p>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => void makeLink()} disabled={busy !== null} className={secondary}>
                        {busy === "link" ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}{" "}
                        {linkOpen ? "Make a new link" : "Make a key request link"}
                      </button>
                      {linkOpen && (
                        <button type="button" onClick={() => void cancelLink()} disabled={busy !== null} className={secondary}>
                          Cancel link
                        </button>
                      )}
                    </div>
                    {linkOpen && <p className="text-xs text-zinc-500">A new link cancels the one before.</p>}
                  </>
                )}
                {linkNote && <p className="text-xs text-zinc-600">{linkNote}</p>}
              </div>
            )}
          </>
        )}
        {!isAdmin && !conn && <p>Ask an admin to connect {info.name}.</p>}
        {note && <p className={note.ok ? "text-green-700" : "text-red-700"}>{note.text}</p>}
      </div>
    </Card>
  );
}

// Donation and form sources: the client's Givebutter, Donorbox and Bloomerang
// connections (donations) and Engaging Networks (form submissions), read-only
// with a key the client creates, and the CSV imports.
export default function DonationsIntegrationPage() {
  const to = useClientPath();
  const me = useMe();
  const isAdmin = me ? atLeast(me.role, "admin") : false;
  const [status, setStatus] = useState<Status | null>(null);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <>
      <Header title="Donations and forms" subtitle="Integration setup" />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        <BackToIntegrations />
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {setupNeeded ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Donations aren&apos;t set up in the database yet. Run the donations migrations in supabase/migrations in Supabase, then refresh.
          </p>
        ) : !status ? (
          !error && (
            <p className="flex items-center gap-2 text-sm text-zinc-400">
              <Loader2 size={14} className="animate-spin" /> Loading…
            </p>
          )
        ) : (
          <>
            {PLATFORMS.map((p) => (
              <PlatformCard key={p} platform={p} status={status} isAdmin={isAdmin} reload={load} />
            ))}
            <Card title="CSV imports">
              <p className="text-sm text-zinc-600">
                {status.counts.csv
                  ? `${status.counts.csv.toLocaleString("en-US")} donations imported from CSV files. `
                  : "For any other platform, import a CSV of donations on the Donations page. "}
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
