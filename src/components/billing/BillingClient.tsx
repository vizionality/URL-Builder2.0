"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { statusLabel, isLiveStatus, type Access } from "@/lib/billing";
import { planName, priceLabel, type Interval, type PaidPlan, type Plan } from "@/lib/plans";
import { PlanCards } from "@/components/billing/PlanCards";

type Billing = {
  configured: boolean;
  canPay: boolean;
  role: string;
  plan?: Plan;
  nonprofit?: boolean; // the account has a nonprofit client: the plan cards name the nonprofit tools
  access?: Access;
  account?: {
    status: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    trialEnd: string | null;
    comped: boolean;
    hasCustomer: boolean;
  } | null;
  openPlan?: PaidPlan | null; // the plan suggested for this account (offered after a demo, or the one it had)
  canSubscribe?: boolean; // Checkout will take it: Essentials or Pro, not free or set up by hand
  plansReady?: Partial<Record<PaidPlan, Record<Interval, boolean>>>;
  interval?: Interval | null; // how the current subscription is billed
  error?: string;
};

const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : null;

const button =
  "inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60";

export function BillingClient() {
  const params = useSearchParams();
  const checkout = params.get("checkout");
  const sessionId = params.get("session_id");
  const [data, setData] = useState<Billing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const q = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
    fetch(`/api/billing${q}`)
      .then(async (r) => {
        const d = (await r.json().catch(() => null)) as Billing | null;
        if (!r.ok || !d) throw new Error(d?.error ?? "Billing couldn't be read.");
        setData(d);
        // Back from Checkout: drop the session id from the address.
        if (sessionId) window.history.replaceState(null, "", window.location.pathname + "?checkout=success");
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : "Billing couldn't be read."));
  }, [sessionId]);

  async function go(path: string, body: object, key: string) {
    setBusy(key);
    setActionError(null);
    try {
      const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = (await r.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!r.ok || !d?.url) throw new Error(d?.error ?? "That didn't work. Try again.");
      window.location.assign(d.url);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "That didn't work. Try again.");
      setBusy(null);
    }
  }

  const account = data?.account ?? null;
  const live = isLiveStatus(account?.status);
  const locked = data?.access?.level === "locked";
  const open = data?.openPlan ?? null;
  // The plans: for a trial, an account that's paused, and Essentials (to see Pro). Free accounts and the bigger plans
  // don't need them.
  const showPlans = Boolean(data && !account?.comped && (locked || data.plan === "trial" || data.plan === "essentials"));

  return (
    <>
      <Header title="Billing" subtitle="Your VizionIQ plan and payments" />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        {checkout === "success" && data && !locked && (
          <p className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            Thanks: your subscription is set up.{" "}
            <Link href="/dashboard" className="font-medium underline">Go to the dashboard</Link>
          </p>
        )}
        {checkout === "success" && data && locked && (
          <p className="rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
            Your payment is being confirmed. This page updates in a moment; reload it if it doesn&apos;t.
          </p>
        )}
        {checkout === "cancelled" && (
          <p className="rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-700">Checkout was cancelled. Nothing was charged.</p>
        )}
        {loadError && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</p>}
        {!data && !loadError && <p className="text-sm text-zinc-500">Loading…</p>}

        {data && !data.configured && (
          <Card title="Your plan" description={data.error ?? "We set your plan up after a demo and send you an invoice. Questions about it? Book a demo or reply to your invoice."}>
            <p className="text-sm font-medium text-zinc-900">{data.plan ? planName(data.plan) : "Loading…"}</p>
          </Card>
        )}

        {data?.configured && locked && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-medium">Your account is paused</p>
            <p className="mt-1">
              {data.canPay
                ? `${data.canSubscribe ? "Subscribe below" : "Book a demo or reply to your invoice"} to open VizionIQ again. Your clients, dashboards and settings are all kept.`
                : "The account owner needs to restart the subscription. Your clients, dashboards and settings are all kept."}
            </p>
          </div>
        )}

        {data?.configured && data.access?.level === "grace" && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-medium">The last payment failed</p>
            <p className="mt-1">
              Update the card by {day(data.access.graceEndsAt)} to keep VizionIQ open.
            </p>
          </div>
        )}

        {data?.configured && (
          <Card title="Your plan">
            <dl className="grid gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-zinc-500">Plan</dt>
                <dd className="mt-1 font-medium text-zinc-900">
                  {data.plan ? planName(data.plan) : ""}
                  {data.interval && (data.plan === "essentials" || data.plan === "pro") ? `, ${priceLabel(data.plan, data.interval)}` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Status</dt>
                <dd className="mt-1 font-medium text-zinc-900">{statusLabel(account?.status ?? null, Boolean(account?.comped))}</dd>
              </div>
              {live && account?.currentPeriodEnd && (
                <div>
                  <dt className="text-zinc-500">
                    {account.cancelAtPeriodEnd ? "Ends on" : account.status === "trialing" ? "Trial ends" : "Renews on"}
                  </dt>
                  <dd className="mt-1 font-medium text-zinc-900">
                    {day(account.status === "trialing" && account.trialEnd ? account.trialEnd : account.currentPeriodEnd)}
                  </dd>
                </div>
              )}
            </dl>
            {account?.comped && (
              <p className="mt-4 text-sm text-zinc-500">This account was set up before billing started, so it&apos;s included free.</p>
            )}
            {data.canPay && account?.hasCustomer && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => go("/api/billing/portal", {}, "portal")}
                  disabled={busy !== null}
                  className={`${button} border border-zinc-200 text-zinc-700 hover:bg-zinc-50`}
                >
                  {busy === "portal" ? "Opening…" : "Manage billing"}
                </button>
                <p className="mt-2 text-xs text-zinc-500">Change your card or plan, see invoices, or cancel, on Stripe&apos;s secure page.</p>
              </div>
            )}
            {!data.canPay && (
              <p className="mt-4 text-sm text-zinc-500">Only the account owner can change billing.</p>
            )}
          </Card>
        )}

        {showPlans && (
          <PlanCards
            highlight={open}
            current={data?.plan ?? null}
            nonprofit={data?.nonprofit === true}
            action={(plan, interval) =>
              data?.configured && data.canSubscribe ? (
                <>
                  <button
                    type="button"
                    onClick={() => go("/api/billing/checkout", { plan, interval }, plan)}
                    disabled={busy !== null || !data.plansReady?.[plan]?.[interval]}
                    className={`${button} w-full justify-center bg-green-600 text-white hover:bg-green-700`}
                  >
                    {busy === plan ? "Opening checkout…" : `Subscribe: ${priceLabel(plan, interval)}`}
                  </button>
                  {!data.plansReady?.[plan]?.[interval] && <p className="mt-2 text-xs text-zinc-500">This price isn&apos;t available yet.</p>}
                </>
              ) : null
            }
          />
        )}

        {actionError && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{actionError}</p>}

        {locked && (
          <Card title="Sign out" description="Sign out of VizionIQ on this device.">
            <SignOutButton className={`${button} border border-zinc-200 text-zinc-700 hover:bg-zinc-50`} />
          </Card>
        )}
      </main>
    </>
  );
}
