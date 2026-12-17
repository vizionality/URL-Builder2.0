import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { BILLING_EVENTS, subscriptionIdOfEvent } from "@/lib/billing";
import { BillingSetupError, claimEvent, releaseEvent, syncSubscription } from "@/lib/billing-store";
import { stripe } from "@/lib/stripe";

export const dynamic = "force-dynamic";

const HANDLED = new Set<string>(BILLING_EVENTS);

// Stripe's webhook: keeps billing_accounts current. Public (Stripe signs each
// event with STRIPE_WEBHOOK_SECRET; anything unsigned is refused). Each event
// is applied once, and always by reading the subscription again from Stripe.
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) return NextResponse.json({ error: "Billing isn't set up." }, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "No signature." }, { status: 400 });
  const payload = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(payload, signature, secret);
  } catch {
    return NextResponse.json({ error: "Bad signature." }, { status: 400 });
  }
  if (!HANDLED.has(event.type)) return NextResponse.json({ received: true, ignored: true });
  const subId = subscriptionIdOfEvent(event);
  if (!subId) return NextResponse.json({ received: true, ignored: true });
  try {
    if (!(await claimEvent(event.id, event.type))) return NextResponse.json({ received: true, duplicate: true });
  } catch (e) {
    if (e instanceof BillingSetupError) return NextResponse.json({ error: e.message }, { status: 503 });
    throw e;
  }
  try {
    await syncSubscription(subId);
    return NextResponse.json({ received: true });
  } catch (e) {
    await releaseEvent(event.id).catch(() => {});
    console.error("billing webhook failed:", event.type, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Not applied; Stripe will try again." }, { status: 500 });
  }
}
