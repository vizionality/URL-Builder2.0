---
paths:
  - "src/lib/billing.ts"
  - "src/lib/billing-store.ts"
  - "src/lib/stripe.ts"
  - "src/app/api/billing/**"
  - "src/app/**/account/billing/**"
  - "src/components/billing/**"
  - "src/lib/supabase/middleware.ts"
  - "supabase/migrations/20270109_billing.sql"
---
<!-- Spec for Billing; loads when this code is read or edited. -->

## Billing (Stripe subscriptions)
- Per account, monthly or yearly: the owner pays and team members are covered. Two plans are paid in the app
  (`lib/plans.ts`): Essentials and Pro, each with a monthly and a yearly Stripe price (STRIPE_PRICE_ESSENTIALS_MONTHLY,
  STRIPE_PRICE_ESSENTIALS_YEARLY, STRIPE_PRICE_PRO_MONTHLY, STRIPE_PRICE_PRO_YEARLY; `priceFor`, `priceInfo`). Managed
  is custom and invoiced, set by hand in `user_plans`. The webhook writes `user_plans.plan` from the subscription's
  price; an unknown price leaves the plan as it was. Customers can also pay by invoice: then set the plan by hand
  (SQL in `clients.md`) and leave billing off for them (comped).
- Off until STRIPE_SECRET_KEY is set, and until the migration `20270109_billing.sql` has run: nothing is gated then,
  and the Billing page says billing isn't set up. The migration marks accounts from before the free trial
  (TRIAL_START), and any given a plan by hand, as `comped` (free, full access), never a trial
  account; untick `billing_accounts.comped` to ask one to subscribe.
- Tables (RLS, no policies, only `lib/billing-store.ts` queries them): `billing_accounts` (one row per account:
  Stripe customer and subscription ids, status, price, period end, cancel at period end, trial end, `past_due_since`,
  `comped`, `offered_plan`) and `billing_events` (Stripe event ids already handled). `billing_access(user)` (security definer,
  service role only) gives the account a signed-in person acts on (theirs, or their team owner's) and its billing in
  one read.
- Access (`billingAccess`, `lib/billing.ts`, unit-tested): comped, active or trialing is full; past_due is a grace
  period of GRACE_DAYS (7) from `past_due_since`, with a banner on every app page; anything else (canceled, unpaid,
  incomplete, paused, or never subscribed) is locked.
- The free trial comes first (`accessFor`, `lib/billing-store.ts`): an account that has never subscribed and is on the
  trial, or past it, is never locked by billing; `lib/tiers.ts` decides what it opens (see Free trial in
  `clients.md`), with Billing and its API routes always open so it can subscribe. Once it has subscribed, its plan
  comes from the price and only billing decides.
- A locked account (`lockedGate`, the proxy in `lib/supabase/middleware.ts`): app pages redirect to
  `/account/billing` (Account, the welcome step, sign-out and invites stay open); API writes answer 402
  `code: "billing"` (paying and accepting an invite stay open); API reads stay open, since every page that shows them
  redirects. The proxy keeps an open answer a minute per server instance and never keeps a locked one; a failed read
  lets the request through. The nightly jobs (Google Ads, Meta Ads, donations and forms, competitors, the daily
  email) skip locked accounts (`billingFilter`), and client portal links show "This report is paused" (`accountPaused`
  in `requestUser` and the portal page). Nothing is deleted.
- Pricing is covered by a rep in a live demo, so nobody subscribes before one: after it, the agreed plan is set by hand
  in `billing_accounts.offered_plan` (SQL in `docs/billing-setup.md`). `openPlan` (`lib/billing.ts`, unit-tested) is that
  plan, or the one a lapsed account paid for before, so it can start again; checkout refuses any other (403
  `demo_first`).
- Billing page (`/account/billing`, `components/billing/BillingClient.tsx`, linked from Account): plan, status,
  renewal or trial end; for the owner, Manage billing (a Stripe customer exists) and, with no subscription running,
  Subscribe to the plan opened for the account, or Book a demo while none is. Others see that only the owner can change billing. No prices in the app: Checkout shows
  them.
- `GET /api/billing`: the page's data. With `?session_id=` (back from Checkout) it reads that Checkout Session,
  and when this account started it, stores its subscription at once, so the account opens without waiting for the
  webhook.
- `POST /api/billing/checkout` (owner, JSON `{ plan }`, the opened plan only, 10 a minute): Stripe Checkout in subscription mode for the
  account's customer (made on first use with only `metadata.account_id`; Checkout asks for the email and card),
  `client_reference_id` the account, promotion codes allowed, STRIPE_TRIAL_DAYS of trial for an account that never
  had a subscription; 409 while one is running.
- `POST /api/billing/portal` (owner, JSON): the Customer Portal for card, invoices, plan changes and cancelling, with
  VizionIQ's own portal settings (STRIPE_PORTAL_CONFIGURATION, `portalConfiguration`), since the Stripe account is shared
  with Beauty Match; blank uses the account's default portal. A plan change is charged or credited at once.
- `POST /api/billing/webhook` (public in the proxy; signature checked with STRIPE_WEBHOOK_SECRET on the raw body):
  `BILLING_EVENTS` (checkout.session.completed, customer.subscription.created / updated / deleted, invoice.paid,
  invoice.payment_failed). Each event is claimed once in `billing_events` (released when handling fails, so Stripe's
  retry runs it), then `syncSubscription` reads the subscription again from Stripe, so order doesn't matter. The
  account is the one whose stored customer matches; `shouldApply` keeps a late event about an older, ended
  subscription from replacing a running one.
- Owner setup steps: `docs/billing-setup.md`.
