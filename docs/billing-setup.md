# Billing setup (Stripe)

What to create in Stripe and add in Vercel so VizionIQ takes subscriptions. Until then, customers pay by invoice:
open their plan by hand after the demo (the `user_plans` SQL at the end). Plans and prices: Essentials $50 a month or
$500 a year, Pro $150 a month or $1,500 a year, Managed custom (always invoiced). Do it all in test mode first, check it,
then repeat in live mode with the live keys. Keys go only into Vercel (and your own `.env.local`), never into chat,
code or commits.

## 1. In Stripe (Product catalog)
1. Product **VizionIQ Essentials**: two recurring prices, $50 monthly and $500 yearly. Copy both price IDs (`price_...`).
2. Product **VizionIQ Pro**: two recurring prices, $150 monthly and $1,500 yearly. Copy both price IDs.

## 2. Customer Portal (Settings, Billing, Customer portal)
- Turn on: update payment methods, view invoice history, cancel subscriptions (at the end of the billing period).
- Subscriptions, switch plans: on, with both products' four prices listed.
- When customers change plans: prorate and invoice right away, so an upgrade is paid for when it happens.
- Business information: add the terms and privacy links (`https://app.vizionality.com/terms`, `/privacy`).
- The Stripe account is shared with Beauty Match, so VizionIQ has its own portal settings, named VizionIQ (live:
  `bpc_1UpJoQLAsaTxCPJzJwERtpoJ`). Put that ID in Vercel as `STRIPE_PORTAL_CONFIGURATION`. The default portal is used
  while it's blank.

## 3. Failed payments (Settings, Billing, Subscriptions and emails)
- Smart Retries on. If all retries fail: cancel the subscription (or mark it unpaid). VizionIQ pauses the account
  7 days after the first failed payment either way.
- Optional: turn on Stripe's emails for failed payments and expiring cards.

## 4. Webhook (Developers, Webhooks, Add endpoint)
- URL: `https://app.vizionality.com/api/billing/webhook`
- Events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
  `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`.
- Copy its signing secret (`whsec_...`).

## 5. In Vercel (Settings, Environment Variables, Production)
| Name | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | Developers, API keys, secret key |
| `STRIPE_WEBHOOK_SECRET` | the endpoint's signing secret |
| `STRIPE_PRICE_ESSENTIALS_MONTHLY` | Essentials monthly price ID |
| `STRIPE_PRICE_ESSENTIALS_YEARLY` | Essentials yearly price ID |
| `STRIPE_PRICE_PRO_MONTHLY` | Pro monthly price ID |
| `STRIPE_PRICE_PRO_YEARLY` | Pro yearly price ID |
| `STRIPE_PORTAL_CONFIGURATION` | optional: VizionIQ's portal settings, `bpc_...` (blank = the default portal) |
| `STRIPE_TRIAL_DAYS` | optional: days of free trial (blank = none) |

Then redeploy.

## 6. In Supabase
Run `supabase/migrations/20270109_billing.sql`, then `20270110_tiers.sql`, in the SQL editor **before** adding
`STRIPE_SECRET_KEY`. It marks
accounts from before the free trial (December 17, 2026), and any you gave a plan by hand, as free (comped), so nobody
is locked out. Trial accounts aren't marked: like new sign-ups, they lock after their 30 days until they have a plan.

## Subscribing
The account owner can subscribe to Essentials or Pro on their own, from the plans page (the sidebar's trial box, or
any locked page) or from Billing. Managed isn't sold in the app: set it up by hand after a demo (below). Free (comped)
accounts and accounts on Managed (or the old Business and Agency plans) can't start a subscription, since it would
replace the plan they have.

### Optional: suggest a plan after a demo
This only marks the plan you agreed on their Billing page; it isn't needed to subscribe. Run it in Supabase's SQL
editor with their sign-in email and the plan (`essentials` or `pro`), then send them `https://app.vizionality.com/account/billing`:

```sql
insert into public.billing_accounts (user_id, offered_plan)
select id, 'essentials' from auth.users where email = lower('customer@example.com')
on conflict (user_id) do update set offered_plan = excluded.offered_plan, updated_at = now()
returning user_id, offered_plan;
```

It should return one row; none means no account has that email. A free (comped) account also needs `comped = false`
before it can subscribe.

## Local test (test mode)
1. Put the test secret key and test price IDs in `.env.local`.
2. Install the Stripe CLI and run `stripe listen --forward-to localhost:3000/api/billing/webhook`; put the
   `whsec_...` it prints in `.env.local` as `STRIPE_WEBHOOK_SECRET`.
3. `npm run dev`, sign in with a trial account that isn't comped, open the plans page or Billing, and subscribe
   with card `4242 4242 4242 4242`.

## Paying by invoice instead
For Managed, and for anyone you invoice: open the plan by hand (with their sign-in email), and mark them free in
billing so Stripe never locks them.

```sql
insert into public.user_plans (user_id, plan)
select id, 'pro' from auth.users where email = lower('customer@example.com')
on conflict (user_id) do update set plan = excluded.plan
returning user_id, plan;
```

Use `'essentials'`, `'pro'` or `'managed'`. Once Stripe is on, also run
`update public.billing_accounts set comped = true where user_id = '<the id it returned>';` (insert the row first if it
has none). If they stop paying, set the plan back to `'trial'` and the account locks (its data is kept).

