import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { BILLING_PATH } from "@/lib/billing";
import { BillingSetupError, getBilling } from "@/lib/billing-store";
import { billingConfigured, portalConfiguration, stripe } from "@/lib/stripe";
import { absoluteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

// Opens Stripe's Customer Portal (card, invoices, plan, cancel) for the
// account owner, with VizionIQ's own portal settings when they're set.
export async function POST(request: Request) {
  if (!isJsonRequest(request)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (me.role !== "owner") return NextResponse.json({ error: "Only the account owner can manage billing.", code: "forbidden" }, { status: 403 });
  if (!billingConfigured()) return NextResponse.json({ error: "Billing isn't set up yet." }, { status: 503 });
  if (!rateLimit(`billing-portal:${me.id}`, 10, 60_000).allowed) {
    return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  }
  try {
    const account = await getBilling(me.id);
    if (!account?.customerId) return NextResponse.json({ error: "Subscribe first: there's nothing to manage yet." }, { status: 409 });
    const configuration = portalConfiguration();
    const session = await stripe().billingPortal.sessions.create({
      customer: account.customerId,
      ...(configuration ? { configuration } : {}),
      return_url: absoluteUrl(BILLING_PATH),
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    if (e instanceof BillingSetupError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error("billing portal failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Billing couldn't open. Try again in a minute." }, { status: 502 });
  }
}
