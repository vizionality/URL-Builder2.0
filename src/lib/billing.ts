// Billing: what an account's Stripe subscription lets it do. Pure and
// unit-tested; Stripe calls are in lib/stripe.ts and the table in
// lib/billing-store.ts.
import { parsePaidPlan, type Interval, type PaidPlan, type Plan } from "@/lib/plans";

// A card that fails keeps the account open this long while Stripe retries.
export const GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

// What's stored for an account (billing_accounts), as the gate reads it.
export type BillingState = {
  status: string | null; // Stripe's subscription status; null = never subscribed
  comped: boolean; // free: accounts from before billing, or set by hand
  pastDueSince: string | null; // when the status turned past_due
  currentPeriodEnd: string | null;
};

export type AccessLevel = "full" | "grace" | "locked";
export type Access = { level: AccessLevel; graceEndsAt: string | null };

const LIVE = new Set(["active", "trialing", "past_due"]);

// Whether a subscription in this status is still running (paid, on trial, or
// retrying a failed card).
export function isLiveStatus(status: string | null | undefined): boolean {
  return Boolean(status && LIVE.has(status));
}

// Full access while paid or on trial, a grace period while a failed card is
// retried, locked otherwise (never subscribed, cancelled, unpaid, paused or
// the first payment not made).
export function billingAccess(state: BillingState | null, now: number): Access {
  if (state?.comped) return { level: "full", graceEndsAt: null };
  const status = state?.status ?? null;
  if (status === "active" || status === "trialing") return { level: "full", graceEndsAt: null };
  if (status === "past_due") {
    const since = state?.pastDueSince ? Date.parse(state.pastDueSince) : NaN;
    const ends = (Number.isFinite(since) ? since : now) + GRACE_DAYS * DAY_MS;
    return { level: now < ends ? "grace" : "locked", graceEndsAt: new Date(ends).toISOString() };
  }
  return { level: "locked", graceEndsAt: null };
}

// When the past_due grace period started: kept while it stays past_due,
// started now when it turns past_due, cleared otherwise.
export function nextPastDueSince(prevStatus: string | null, prevSince: string | null, status: string, now: number): string | null {
  if (status !== "past_due") return null;
  if (prevStatus === "past_due" && prevSince) return prevSince;
  return new Date(now).toISOString();
}

// The Stripe price ids of each paid plan, monthly and yearly, from the env (STRIPE_PRICE_ESSENTIALS_MONTHLY,
// STRIPE_PRICE_ESSENTIALS_YEARLY, STRIPE_PRICE_PRO_MONTHLY, STRIPE_PRICE_PRO_YEARLY).
export type PriceKey = `${PaidPlan}_${Interval}`;
export type PlanPrices = Partial<Record<PriceKey, string>>;

const PRICE_KEYS: { key: PriceKey; plan: PaidPlan; interval: Interval }[] = [
  { key: "essentials_month", plan: "essentials", interval: "month" },
  { key: "essentials_year", plan: "essentials", interval: "year" },
  { key: "pro_month", plan: "pro", interval: "month" },
  { key: "pro_year", plan: "pro", interval: "year" },
];

export function priceFor(plan: PaidPlan, interval: Interval, prices: PlanPrices): string | null {
  return prices[`${plan}_${interval}`] ?? null;
}

// The plan and billing interval a Stripe price is for, or null for a price that isn't VizionIQ's.
export function priceInfo(priceId: string | null | undefined, prices: PlanPrices): { plan: PaidPlan; interval: Interval } | null {
  if (!priceId) return null;
  const hit = PRICE_KEYS.find((k) => prices[k.key] && prices[k.key] === priceId);
  return hit ? { plan: hit.plan, interval: hit.interval } : null;
}

export function planForPrice(priceId: string | null | undefined, prices: PlanPrices): PaidPlan | null {
  return priceInfo(priceId, prices)?.plan ?? null;
}

export function parsePlanChoice(v: unknown): PaidPlan | null {
  return parsePaidPlan(v);
}

// The plan an account may subscribe to itself: the one agreed in a demo
// (offered_plan, set by hand), or the one it paid for before, so a lapsed
// customer can start again. Null until then: a rep covers pricing first.
export function openPlan(offered: string | null, lastPriceId: string | null, prices: PlanPrices): PaidPlan | null {
  return parsePlanChoice(offered) ?? planForPrice(lastPriceId, prices);
}

// Whether a subscription's news should change the account's row. A new
// subscription that is running replaces the stored one; news about another,
// older subscription that has ended is ignored, so a late "deleted" for an old
// one never locks an account that has since subscribed again.
export function shouldApply(storedSubId: string | null, storedStatus: string | null, subId: string, status: string): boolean {
  if (!storedSubId || storedSubId === subId) return true;
  if (isLiveStatus(status)) return true;
  return !isLiveStatus(storedStatus);
}

// A free trial only for an account that has never had a subscription.
export function trialDaysFor(envValue: string | undefined, hadSubscription: boolean): number | null {
  if (hadSubscription) return null;
  const n = Number.parseInt(envValue ?? "", 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 730) : null;
}

// The subscription as stored, from what Stripe sends.
export type SubscriptionFacts = {
  id: string;
  customerId: string;
  status: string;
  priceId: string | null;
  periodEnds: number[]; // each item's current_period_end, seconds
  cancelAtPeriodEnd: boolean;
  trialEnd: number | null; // seconds
};

export type BillingRow = {
  stripe_customer_id: string;
  stripe_subscription_id: string;
  status: string;
  price_id: string | null;
  plan: Plan | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  trial_end: string | null;
  past_due_since: string | null;
};

const iso = (seconds: number | null | undefined) =>
  typeof seconds === "number" && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;

export function billingRow(
  sub: SubscriptionFacts,
  prices: PlanPrices,
  prev: { status: string | null; pastDueSince: string | null } | null,
  now: number
): BillingRow {
  const end = sub.periodEnds.length ? Math.max(...sub.periodEnds) : null;
  return {
    stripe_customer_id: sub.customerId,
    stripe_subscription_id: sub.id,
    status: sub.status,
    price_id: sub.priceId,
    plan: planForPrice(sub.priceId, prices),
    current_period_end: iso(end),
    cancel_at_period_end: sub.cancelAtPeriodEnd,
    trial_end: iso(sub.trialEnd),
    past_due_since: nextPastDueSince(prev?.status ?? null, prev?.pastDueSince ?? null, sub.status, now),
  };
}

// The Stripe events the webhook acts on, and where each names its
// subscription. The webhook always reads the subscription again from Stripe,
// so events that arrive out of order still end with the latest state.
export const BILLING_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
] as const;

type IdOrObject = string | { id: string } | null | undefined;
const idOf = (v: IdOrObject) => (typeof v === "string" ? v : (v?.id ?? null));

export function subscriptionIdOfEvent(event: { type: string; data: { object: unknown } }): string | null {
  const o = event.data.object as Record<string, unknown>;
  switch (event.type) {
    case "checkout.session.completed":
      return o.mode === "subscription" ? idOf(o.subscription as IdOrObject) : null;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return typeof o.id === "string" ? o.id : null;
    case "invoice.paid":
    case "invoice.payment_failed": {
      const parent = o.parent as { subscription_details?: { subscription?: IdOrObject } | null } | null | undefined;
      return idOf(parent?.subscription_details?.subscription);
    }
    default:
      return null;
  }
}

// Pages and API writes a locked account still reaches: its Account and Billing
// pages, signing out, the welcome step, accepting an invite, and paying.
const OPEN_PAGES = ["/account", "/welcome", "/auth", "/sign-out", "/invite"];
const OPEN_WRITES = ["/api/billing", "/api/team/accept"];

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

// What the proxy does for a locked account: "page" sends the page to
// Billing, "api" refuses the write (402), null lets it through. Reads from the
// API stay open (the sidebar's lists), since every page that shows them is
// sent to Billing.
export function lockedGate(method: string, pathname: string): "page" | "api" | null {
  if (pathname.startsWith("/api/")) {
    const m = method.toUpperCase();
    if (m === "GET" || m === "HEAD" || m === "OPTIONS") return null;
    return OPEN_WRITES.some((p) => under(pathname, p)) ? null : "api";
  }
  if (OPEN_PAGES.some((p) => under(pathname, p))) return null;
  return "page";
}

export const BILLING_PATH = "/account/billing";

// Who may start Checkout on their own: a trial, or an Essentials or Pro account (paying, or lapsed and coming back).
// Free (comped) accounts and plans set up by hand after a demo (Managed, and the old Business and Agency) are not:
// a subscription would replace the plan they have.
export function canSelfServe(plan: string | null | undefined, comped: boolean): boolean {
  return !comped && (plan === "trial" || plan === "essentials" || plan === "pro");
}
export const LOCKED_MESSAGE = "This account's VizionIQ subscription isn't active. The account owner can restart it on the Billing page.";

// The subscription's status in plain words, for the Billing page.
export function statusLabel(status: string | null, comped: boolean): string {
  if (comped) return "Free (included)";
  switch (status) {
    case "active":
      return "Active";
    case "trialing":
      return "Free trial";
    case "past_due":
      return "Payment failed";
    case "unpaid":
      return "Unpaid";
    case "canceled":
      return "Cancelled";
    case "paused":
      return "Paused";
    case "incomplete":
      return "Waiting for the first payment";
    case "incomplete_expired":
      return "First payment not made";
    case null:
    case undefined:
      return "No subscription";
    default:
      return status;
  }
}
