// The billing_accounts and billing_events tables (migration 20270109_billing.sql)
// and the Stripe reads that fill them. Server-only; the only file that queries
// these tables.
import type Stripe from "stripe";
import { getPlanInfo } from "@/lib/google-accounts";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  billingAccess,
  billingRow,
  shouldApply,
  type Access,
  type BillingState,
  type SubscriptionFacts,
} from "@/lib/billing";
import { billingConfigured, planPrices, stripe } from "@/lib/stripe";

export const BILLING_MIGRATION = "20270109_billing.sql";

export class BillingSetupError extends Error {
  constructor() {
    super(`Billing isn't set up yet: run the migration ${BILLING_MIGRATION} in Supabase.`);
    this.name = "BillingSetupError";
  }
}

const SETUP_CODES = ["42P01", "PGRST205", "PGRST202", "PGRST204", "42703", "42883"];

function check(error: { code?: string; message: string } | null) {
  if (!error) return;
  if (SETUP_CODES.includes(error.code ?? "")) throw new BillingSetupError();
  throw new Error(`Billing read failed: ${error.message}`);
}

type Row = {
  user_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  status: string | null;
  price_id: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  trial_end: string | null;
  past_due_since: string | null;
  comped: boolean;
  offered_plan: string | null;
  updated_at: string;
};

export type BillingAccount = {
  customerId: string | null;
  subscriptionId: string | null;
  status: string | null;
  priceId: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  trialEnd: string | null;
  pastDueSince: string | null;
  comped: boolean;
  offeredPlan: string | null;
};

const toAccount = (r: Row | null): BillingAccount | null =>
  r && {
    customerId: r.stripe_customer_id,
    subscriptionId: r.stripe_subscription_id,
    status: r.status,
    priceId: r.price_id,
    currentPeriodEnd: r.current_period_end,
    cancelAtPeriodEnd: r.cancel_at_period_end,
    trialEnd: r.trial_end,
    pastDueSince: r.past_due_since,
    comped: r.comped,
    offeredPlan: r.offered_plan,
  };

const stateOf = (a: BillingAccount | null): BillingState | null =>
  a && { status: a.status, comped: a.comped, pastDueSince: a.pastDueSince, currentPeriodEnd: a.currentPeriodEnd };

export async function getBilling(ownerId: string): Promise<BillingAccount | null> {
  const { data, error } = await createAdminClient().from("billing_accounts").select("*").eq("user_id", ownerId).maybeSingle();
  check(error);
  return toAccount(data as Row | null);
}

// What billing lets an account do. One that has never subscribed and is on the
// free trial, or the free plan after it, isn't billing's to lock: lib/trial.ts
// decides what it opens. Once it has subscribed, only billing decides.
async function accessFor(ownerId: string, state: BillingState | null, now: number): Promise<Access> {
  const access = billingAccess(state, now);
  if (access.level !== "locked" || state?.status) return access;
  const { trial } = await getPlanInfo(ownerId, null, now);
  return trial ? { level: "full", graceEndsAt: null } : access;
}

export async function accessOf(ownerId: string, account: BillingAccount | null, now = Date.now()): Promise<Access> {
  return accessFor(ownerId, stateOf(account), now);
}

// What the signed-in person's account may do, in one read (theirs, or their
// team owner's). Null when billing is off: no Stripe key, or the migration
// hasn't run yet (nothing is gated then, so a deploy before the migration
// never locks anyone out).
export async function accessForSessionUser(sessionUserId: string, now = Date.now()): Promise<(Access & { accountId: string }) | null> {
  if (!billingConfigured()) return null;
  const { data, error } = await createAdminClient().rpc("billing_access", { p_user: sessionUserId });
  if (error) {
    if (SETUP_CODES.includes(error.code ?? "")) return null;
    throw new Error(`Billing read failed: ${error.message}`);
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | { account_id: string; status: string | null; comped: boolean; past_due_since: string | null; current_period_end: string | null }
    | undefined;
  if (!row) return null;
  const access = await accessFor(
    row.account_id,
    { status: row.status, comped: row.comped, pastDueSince: row.past_due_since, currentPeriodEnd: row.current_period_end },
    now
  );
  return { ...access, accountId: row.account_id };
}

// For the nightly jobs: whether each of these accounts may use them. Everyone
// when billing is off; otherwise accounts with full access, in their grace
// period or on the free trial or plan (lib/trial-syncs.ts skips ended trials).
// A failed plan read keeps the account in.
export async function billingFilter(ownerIds: Iterable<string>, now = Date.now()): Promise<(ownerId: string) => boolean> {
  if (!billingConfigured()) return () => true;
  const { data, error } = await createAdminClient()
    .from("billing_accounts")
    .select("user_id, status, comped, past_due_since, current_period_end")
    .limit(50000);
  if (error) {
    if (SETUP_CODES.includes(error.code ?? "")) return () => true;
    throw new Error(`Billing read failed: ${error.message}`);
  }
  const states = new Map(
    ((data ?? []) as Row[]).map((r): [string, BillingState] => [
      r.user_id,
      { status: r.status, comped: r.comped, pastDueSince: r.past_due_since, currentPeriodEnd: r.current_period_end },
    ])
  );
  const open = new Set<string>();
  await Promise.all(
    [...new Set(ownerIds)].map(async (id) => {
      const access = await accessFor(id, states.get(id) ?? null, now).catch(() => null);
      if (access?.level !== "locked") open.add(id);
    })
  );
  return (ownerId) => open.has(ownerId);
}

// The account's Stripe customer, made the first time it checks out. Only the
// account id goes to Stripe here; Checkout asks for the email and card itself.
export async function ensureCustomer(ownerId: string): Promise<string> {
  const db = createAdminClient();
  const existing = await getBilling(ownerId);
  if (existing?.customerId) return existing.customerId;
  const customer = await stripe().customers.create({ metadata: { account_id: ownerId } });
  const { error } = await db
    .from("billing_accounts")
    .upsert({ user_id: ownerId, updated_at: new Date().toISOString() }, { onConflict: "user_id", ignoreDuplicates: true });
  check(error);
  // Only set it when no other request set one first, then use whichever is stored.
  const { error: e2 } = await db
    .from("billing_accounts")
    .update({ stripe_customer_id: customer.id, updated_at: new Date().toISOString() })
    .eq("user_id", ownerId)
    .is("stripe_customer_id", null);
  check(e2);
  const stored = await getBilling(ownerId);
  return stored?.customerId ?? customer.id;
}

export function subscriptionFacts(sub: Stripe.Subscription): SubscriptionFacts {
  const items = sub.items?.data ?? [];
  return {
    id: sub.id,
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    status: sub.status,
    priceId: items[0]?.price?.id ?? null,
    periodEnds: items.map((i) => i.current_period_end).filter((n): n is number => typeof n === "number"),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    trialEnd: sub.trial_end ?? null,
  };
}

async function accountForCustomer(customerId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("billing_accounts")
    .select("user_id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  check(error);
  return (data?.user_id as string | undefined) ?? null;
}

// Reads the subscription again from Stripe and stores it on its account, with
// the plan it pays for. Returns the account id, or null when the subscription
// belongs to no account here (another product on the same Stripe account).
export async function syncSubscription(subscriptionId: string, now = Date.now()): Promise<string | null> {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const facts = subscriptionFacts(sub);
  const byCustomer = await accountForCustomer(facts.customerId);
  const fromMetadata = typeof sub.metadata?.account_id === "string" ? sub.metadata.account_id : null;
  // The customer we made for the account decides; metadata only when the
  // customer isn't stored yet, and never to take over another account's row.
  const accountId = byCustomer ?? fromMetadata;
  if (!accountId) return null;
  const prev = await getBilling(accountId);
  if (prev?.customerId && prev.customerId !== facts.customerId) {
    console.error("billing: a subscription's customer doesn't match its account; not applied.");
    return null;
  }
  if (!shouldApply(prev?.subscriptionId ?? null, prev?.status ?? null, facts.id, facts.status)) return accountId;
  const row = billingRow(facts, planPrices(), prev && { status: prev.status, pastDueSince: prev.pastDueSince }, now);
  const { plan, ...stored } = row;
  const db = createAdminClient();
  const { error } = await db
    .from("billing_accounts")
    .upsert({ user_id: accountId, ...stored, updated_at: new Date(now).toISOString() }, { onConflict: "user_id" });
  check(error);
  if (plan) {
    const { error: e2 } = await db
      .from("user_plans")
      .upsert({ user_id: accountId, plan, updated_at: new Date(now).toISOString() }, { onConflict: "user_id" });
    if (e2) console.error("billing: the plan couldn't be saved:", e2.message);
  } else if (facts.priceId) {
    console.error("billing: a subscription's price is neither STRIPE_PRICE_BUSINESS nor STRIPE_PRICE_AGENCY; the plan is unchanged.");
  }
  return accountId;
}

// Marks a Stripe event as handled. False when it already was (Stripe resends
// events), so each is applied once.
export async function claimEvent(id: string, type: string): Promise<boolean> {
  const { error } = await createAdminClient().from("billing_events").insert({ id, type });
  if (!error) return true;
  if (error.code === "23505") return false;
  check(error);
  return false;
}

// Lets Stripe's next try handle an event whose handling failed.
export async function releaseEvent(id: string): Promise<void> {
  await createAdminClient().from("billing_events").delete().eq("id", id);
}

// Whether an account's client portal links are paused: billing is on and the
// account is locked. A failed read leaves them working.
export async function accountPaused(ownerId: string, now = Date.now()): Promise<boolean> {
  if (!billingConfigured()) return false;
  try {
    return (await accessOf(ownerId, await getBilling(ownerId), now)).level === "locked";
  } catch {
    return false;
  }
}
