// The Stripe client, made on first use so builds without the key still work.
// Server-only: the secret key never reaches the browser (Checkout and the
// Customer Portal are Stripe's own pages, so no publishable key is needed).
import Stripe from "stripe";
import type { PlanPrices } from "@/lib/billing";

let client: Stripe | null = null;

// Billing is on once the secret key is set. Without it (local work, preview
// builds) nothing is gated and the Billing page says billing isn't set up.
export function billingConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set.");
  client ??= new Stripe(key, { maxNetworkRetries: 2, appInfo: { name: "VizionIQ" } });
  return client;
}

export function planPrices(): PlanPrices {
  return {
    essentials_month: process.env.STRIPE_PRICE_ESSENTIALS_MONTHLY || undefined,
    essentials_year: process.env.STRIPE_PRICE_ESSENTIALS_YEARLY || undefined,
    pro_month: process.env.STRIPE_PRICE_PRO_MONTHLY || undefined,
    pro_year: process.env.STRIPE_PRICE_PRO_YEARLY || undefined,
  };
}
