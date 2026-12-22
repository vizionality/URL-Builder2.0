"use client";

import { useState } from "react";
import Link from "next/link";
import { PlanCards } from "@/components/billing/PlanCards";
import { BILLING_PATH } from "@/lib/billing";
import { priceLabel, type Interval, type PaidPlan } from "@/lib/plans";

export type CheckoutMode =
  | "subscribe" // the owner can start Checkout for Essentials or Pro
  | "change" // already subscribed: plan changes happen on Billing, through Stripe's portal
  | "owner" // a team member: only the owner pays
  | "demo"; // billing isn't on, or the plan is set up by hand: every card books a demo

// The plans page's cards. Essentials and Pro get a Subscribe button that opens Stripe Checkout; Managed always books
// a demo.
export function PlanCheckoutCards({
  mode,
  ready,
  highlight,
  current,
  nonprofit = false,
}: {
  mode: CheckoutMode;
  ready: Partial<Record<PaidPlan, Record<Interval, boolean>>>;
  highlight?: PaidPlan | "managed" | null;
  current?: string | null;
  nonprofit?: boolean;
}) {
  const [busy, setBusy] = useState<PaidPlan | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function subscribe(plan: PaidPlan, interval: Interval) {
    setBusy(plan);
    setError(null);
    try {
      const r = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, interval }),
      });
      const d = (await r.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!r.ok || !d?.url) throw new Error(d?.error ?? "Checkout couldn't start. Try again.");
      window.location.assign(d.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout couldn't start. Try again.");
      setBusy(null);
    }
  }

  const action =
    mode === "demo"
      ? undefined
      : (plan: PaidPlan, interval: Interval) => {
          if (mode === "owner") {
            return <p className="text-center text-sm text-zinc-500">Ask your account owner to subscribe.</p>;
          }
          if (mode === "change") {
            return current === plan ? (
              <p className="text-center text-sm text-zinc-500">Your current plan</p>
            ) : (
              <Link
                href={BILLING_PATH}
                className="inline-flex w-full items-center justify-center rounded-lg border border-zinc-200 px-4 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                Change plan in Billing
              </Link>
            );
          }
          const available = Boolean(ready[plan]?.[interval]);
          return (
            <>
              <button
                type="button"
                onClick={() => subscribe(plan, interval)}
                disabled={busy !== null || !available}
                className="inline-flex w-full items-center justify-center rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60"
              >
                {busy === plan ? "Opening checkout…" : `Subscribe: ${priceLabel(plan, interval)}`}
              </button>
              {!available && <p className="mt-2 text-xs text-zinc-500">This price isn&apos;t available yet.</p>}
            </>
          );
        };

  return (
    <div>
      <PlanCards highlight={highlight} current={current} nonprofit={nonprofit} action={action} />
      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-center text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
