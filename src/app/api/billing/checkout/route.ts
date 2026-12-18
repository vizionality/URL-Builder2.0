import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { canSelfServe, isLiveStatus, parsePlanChoice, priceFor, trialDaysFor, BILLING_PATH } from "@/lib/billing";
import { parseInterval, planName } from "@/lib/plans";
import { BillingSetupError, ensureCustomer, getBilling } from "@/lib/billing-store";
import { getPlan } from "@/lib/google-accounts";
import { billingConfigured, planPrices, stripe } from "@/lib/stripe";
import { absoluteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

// Starts Stripe Checkout for Essentials or Pro (the account owner only). JSON { plan, interval }. Managed is set up
// after a demo, so it isn't sold here, and accounts on it (or free) can't start a subscription that would replace it.
export async function POST(request: Request) {
  if (!isJsonRequest(request)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (me.role !== "owner") return NextResponse.json({ error: "Only the account owner can pay for VizionIQ.", code: "forbidden" }, { status: 403 });
  if (!billingConfigured()) return NextResponse.json({ error: "Billing isn't set up yet." }, { status: 503 });
  if (!rateLimit(`billing-checkout:${me.id}`, 10, 60_000).allowed) {
    return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as { plan?: unknown; interval?: unknown } | null;
  const plan = parsePlanChoice(body?.plan);
  if (!plan) return NextResponse.json({ error: "Pick Essentials or Pro." }, { status: 400 });
  const interval = parseInterval(body?.interval);
  const price = priceFor(plan, interval, planPrices());
  if (!price) return NextResponse.json({ error: `${planName(plan)}'s ${interval === "year" ? "yearly" : "monthly"} price isn't set up yet.` }, { status: 503 });
  try {
    const [account, current] = await Promise.all([getBilling(me.id), getPlan(me.id)]);
    if (isLiveStatus(account?.status)) {
      return NextResponse.json({ error: "This account already has a subscription. Use Manage billing to change it.", code: "subscribed" }, { status: 409 });
    }
    if (!canSelfServe(current, Boolean(account?.comped))) {
      return NextResponse.json({ error: "Your plan is set up by our team. Book a demo or reply to your invoice to change it.", code: "set_by_hand" }, { status: 409 });
    }
    const customer = await ensureCustomer(me.id);
    const trialDays = trialDaysFor(process.env.STRIPE_TRIAL_DAYS, Boolean(account?.subscriptionId));
    const session = await stripe().checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: me.id,
      line_items: [{ price, quantity: 1 }],
      allow_promotion_codes: true,
      subscription_data: {
        metadata: { account_id: me.id },
        ...(trialDays ? { trial_period_days: trialDays } : {}),
      },
      metadata: { account_id: me.id },
      success_url: `${absoluteUrl(BILLING_PATH)}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${absoluteUrl(BILLING_PATH)}?checkout=cancelled`,
    });
    if (!session.url) throw new Error("Checkout gave no address.");
    return NextResponse.json({ url: session.url });
  } catch (e) {
    if (e instanceof BillingSetupError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error("billing checkout failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Checkout couldn't start. Try again in a minute." }, { status: 502 });
  }
}
