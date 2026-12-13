"use client";

import { useState } from "react";
import Link from "next/link";
import { MailCheck, MailX } from "lucide-react";

// Asks before turning the daily email off (the /unsubscribe page).
export function UnsubscribeConfirm({ token }: { token: string }) {
  const [state, setState] = useState<"ask" | "busy" | "done">("ask");
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setState("busy");
    setError(null);
    const r = await fetch("/api/notifications/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { error?: string } | null;
    if (r?.ok) setState("done");
    else {
      setState("ask");
      setError(d?.error ?? "Couldn't unsubscribe. Check your connection and try again.");
    }
  }

  if (state === "done") {
    return (
      <>
        <MailCheck className="h-6 w-6 text-green-600" />
        <h1 className="mt-3 text-lg font-semibold text-zinc-900">You&apos;re unsubscribed</h1>
        <p className="mt-1 text-sm text-zinc-500">
          You won&apos;t get the daily email any more. To turn it back on, use the Daily email switch on your{" "}
          <Link href="/account" className="font-medium text-green-700 hover:underline">
            Account page
          </Link>
          .
        </p>
      </>
    );
  }

  return (
    <>
      <MailX className="h-6 w-6 text-green-600" />
      <h1 className="mt-3 text-lg font-semibold text-zinc-900">Stop the daily email?</h1>
      <p className="mt-1 text-sm text-zinc-500">
        You&apos;ll stop getting UTMBuilder&apos;s daily email about drafts, alerts and connections to fix. Everything still shows in the app.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={confirm}
        disabled={state === "busy"}
        className="mt-4 w-full rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
      >
        {state === "busy" ? "Unsubscribing…" : "Unsubscribe"}
      </button>
    </>
  );
}
