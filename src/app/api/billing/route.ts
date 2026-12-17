import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { getPlan } from "@/lib/google-accounts";
import { accessOf, BillingSetupError, getBilling, syncSubscription } from "@/lib/billing-store";
import { openPlan } from "@/lib/billing";
import { billingConfigured, planPrices, stripe } from "@/lib/stripe";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// The account's plan and subscription for the Billing page. Back from
// Checkout (?session_id=), it reads the new subscription from Stripe straight
// away, so the account opens without waiting for the webhook.
export async function GET(request: Request) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const canPay = me.role === "owner";
  if (!billingConfigured()) return NextResponse.json({ configured: false, canPay, role: me.role });
  try {
    const sessionId = new URL(request.url).searchParams.get("session_id");
    if (sessionId && canPay && /^cs_[A-Za-z0-9_]{1,200}$/.test(sessionId) && rateLimit(`billing-sync:${me.id}`, 10, 60_000).allowed) {
      const session = await stripe().checkout.sessions.retrieve(sessionId);
      const subId = typeof session.subscription === "string" ? session.subscription : (session.subscription?.id ?? null);
      // Only a Checkout this account started.
      if (session.client_reference_id === me.id && subId) await syncSubscription(subId);
    }
    const [account, plan] = await Promise.all([getBilling(me.id), getPlan(me.id).catch(() => "business" as const)]);
    const prices = planPrices();
    return NextResponse.json({
      configured: true,
      canPay,
      role: me.role,
      plan,
      access: await accessOf(me.id, account),
      account: account && {
        status: account.status,
        currentPeriodEnd: account.currentPeriodEnd,
        cancelAtPeriodEnd: account.cancelAtPeriodEnd,
        trialEnd: account.trialEnd,
        comped: account.comped,
        hasCustomer: Boolean(account.customerId),
      },
      openPlan: openPlan(account?.offeredPlan ?? null, account?.priceId ?? null, prices),
      plansReady: { business: Boolean(prices.business), agency: Boolean(prices.agency) },
    });
  } catch (e) {
    if (e instanceof BillingSetupError) return NextResponse.json({ configured: false, canPay, role: me.role, error: e.message });
    console.error("billing status failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Billing couldn't be read. Try again in a minute." }, { status: 500 });
  }
}
