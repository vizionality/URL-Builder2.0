"use client";

import { useState } from "react";
import { CheckCircle2, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { SITE_NAME } from "@/lib/site";
import { API_KEY_RE } from "@/lib/donations";

// The page a key request link opens: short steps to create a Givebutter API
// key and a box to paste it. The key goes to the server once and isn't shown
// again.
export function ConnectDonations({ token, clientName, expiresAt }: { token: string; clientName: string; expiresAt: string }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ donations: number | null } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const apiKey = key.trim();
    if (!API_KEY_RE.test(apiKey)) return setError("That doesn't look like a Givebutter API key. Copy the whole key and paste it again.");
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/connect/donations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t: token, apiKey }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string; donations?: number | null };
      if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong. Try again in a minute.");
      setKey("");
      setDone({ donations: typeof d.donations === "number" ? d.donations : null });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  const until = new Date(expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 py-10">
      <div className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-600 text-sm font-bold text-white">V</span>
          <span className="font-semibold text-zinc-900">{SITE_NAME}</span>
        </div>
        {done ? (
          <div className="mt-6">
            <CheckCircle2 className="h-7 w-7 text-green-600" aria-hidden />
            <h1 className="mt-2 text-lg font-semibold text-zinc-900">Givebutter is connected</h1>
            <p className="mt-1 text-sm text-zinc-600">
              {done.donations !== null
                ? `We read ${done.donations.toLocaleString("en-US")} donation${done.donations === 1 ? "" : "s"} so far. `
                : "The first read runs shortly. "}
              Your team will see them in their reports. You can close this page; the link no longer works.
            </p>
          </div>
        ) : (
          <>
            <h1 className="mt-6 text-lg font-semibold text-zinc-900">Connect {clientName}&apos;s Givebutter</h1>
            <p className="mt-1 text-sm text-zinc-600">
              Your team uses {SITE_NAME} to show which campaigns bring in donations. Paste a Givebutter API key below so it can read your donations.
            </p>
            <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-700">
              <li>Sign in to Givebutter.</li>
              <li>Go to Settings, then Integrations, then API.</li>
              <li>
                Create a new API key, name it &quot;{SITE_NAME}&quot;, and copy it.
              </li>
              <li>Paste it below and click Connect.</li>
            </ol>
            <form onSubmit={submit} className="mt-5">
              <label htmlFor="givebutter-key" className="text-sm font-medium text-zinc-800">
                Givebutter API key
              </label>
              <div className="mt-1 flex items-center gap-2 rounded-lg border border-zinc-200 px-3 focus-within:border-green-500">
                <KeyRound size={16} className="shrink-0 text-zinc-400" aria-hidden />
                <input
                  id="givebutter-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={key}
                  maxLength={400}
                  onChange={(e) => setKey(e.target.value)}
                  className="min-w-0 flex-1 py-2 text-sm outline-none"
                  placeholder="Paste the key here"
                />
              </div>
              {error && (
                <p role="alert" className="mt-2 text-sm text-rose-700">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || !key.trim()}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : null} {busy ? "Checking the key…" : "Connect"}
              </button>
            </form>
            <p className="mt-5 flex items-start gap-2 text-xs text-zinc-500">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
              <span>
                Read-only: nothing is changed in Givebutter. The key is checked, stored encrypted and never shown again, and donors&apos; names,
                emails and addresses aren&apos;t kept. This link works once, until {until}. You can delete the key in Givebutter at any time to stop access.
              </span>
            </p>
          </>
        )}
      </div>
    </main>
  );
}
