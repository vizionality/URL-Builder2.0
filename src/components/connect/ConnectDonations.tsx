"use client";

import { useState } from "react";
import { CheckCircle2, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { SITE_NAME } from "@/lib/site";
import { PLATFORM_INFO, credentialsProblem, type Platform } from "@/lib/donations";

// The page a key request link opens: short steps to create the platform's API
// key and a box to paste it (with the login email for Donorbox). The key goes to the server once and isn't shown
// again.
export function ConnectDonations({ token, clientName, expiresAt, platform }: { token: string; clientName: string; expiresAt: string; platform: Platform }) {
  const info = PLATFORM_INFO[platform];
  const [key, setKey] = useState("");
  const [login, setLogin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ count: number | null } | null>(null);
  const forms = info.kind === "forms";
  const things = (n: number) => (forms ? `form submission${n === 1 ? "" : "s"}` : `donation${n === 1 ? "" : "s"}`);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const apiKey = key.trim();
    const problem = credentialsProblem(platform, { apiKey, login });
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/connect/donations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t: token, apiKey, ...(info.needsLogin ? { login: login.trim() } : {}) }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string; count?: number | null };
      if (!r.ok) throw new Error(typeof d.error === "string" ? d.error : "Something went wrong. Try again in a minute.");
      setKey("");
      setLogin("");
      setDone({ count: typeof d.count === "number" ? d.count : null });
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
            <h1 className="mt-2 text-lg font-semibold text-zinc-900">{info.name} is connected</h1>
            <p className="mt-1 text-sm text-zinc-600">
              {done.count !== null
                ? `We read ${done.count.toLocaleString("en-US")} ${things(done.count)} so far. `
                : "The first read runs shortly. "}
              Your team will see them in their reports. You can close this page; the link no longer works.
            </p>
          </div>
        ) : (
          <>
            <h1 className="mt-6 text-lg font-semibold text-zinc-900">
              Connect {clientName}&apos;s {info.name}
            </h1>
            <p className="mt-1 text-sm text-zinc-600">
              Your team uses {SITE_NAME} to show which campaigns bring in {forms ? "sign-ups and actions" : "donations"}. Paste your {info.name}{" "}
              {info.keyLabel ?? "API key"} below so it can read your {forms ? "form submissions" : "donations"}.
            </p>
            <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-700">
              {info.keySteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
              <li>Paste it below and click Connect.</li>
            </ol>
            <form onSubmit={submit} className="mt-5">
              {info.needsLogin && (
                <div className="mb-3">
                  <label htmlFor="platform-login" className="text-sm font-medium text-zinc-800">
                    {info.loginLabel ?? `The email you sign in to ${info.name} with`}
                  </label>
                  <input
                    id="platform-login"
                    type={info.loginKind === "name" ? "text" : "email"}
                    autoComplete="off"
                    value={login}
                    maxLength={320}
                    onChange={(e) => setLogin(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-green-500"
                    placeholder={info.loginKind === "name" ? "Application name" : "you@yourorganization.org"}
                  />
                </div>
              )}
              <label htmlFor="platform-key" className="text-sm font-medium text-zinc-800">
                {info.name} {info.keyLabel ?? "API key"}
              </label>
              <div className="mt-1 flex items-center gap-2 rounded-lg border border-zinc-200 px-3 focus-within:border-green-500">
                <KeyRound size={16} className="shrink-0 text-zinc-400" aria-hidden />
                <input
                  id="platform-key"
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
                disabled={busy || !key.trim() || (info.needsLogin && !login.trim())}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : null} {busy ? "Checking the key…" : "Connect"}
              </button>
            </form>
            <p className="mt-5 flex items-start gap-2 text-xs text-zinc-500">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
              <span>
                Read-only: nothing is changed in {info.name}. The key is checked, stored encrypted and never shown again, and{" "}
                {forms ? "supporters'" : "donors'"} names, emails and addresses aren&apos;t kept. This link works once, until {until}. You can delete the key
                in {info.name} at any time to stop access.
              </span>
            </p>
          </>
        )}
      </div>
    </main>
  );
}
