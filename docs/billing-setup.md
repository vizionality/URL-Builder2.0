# Billing setup (Stripe)

What to create in Stripe and add in Vercel so VizionIQ takes subscriptions. Do it all in test mode first, check it,
then repeat in live mode with the live keys. Keys go only into Vercel (and your own `.env.local`), never into chat,
code or commits.

## 1. In Stripe (Product catalog)
1. Product **VizionIQ Business**: one recurring price, monthly, in your currency. Copy its price ID (`price_...`).
2. Product **VizionIQ Agency**: one recurring price, monthly. Copy its price ID.

## 2. Customer Portal (Settings, Billing, Customer portal)
- Turn on: update payment methods, view invoice history, cancel subscriptions (at the end of the billing period).
- Subscriptions, switch plans: on, with both products' monthly prices listed.
- Business information: add the terms and privacy links (`https://app.vizionality.com/terms`, `/privacy`).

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
| `STRIPE_PRICE_BUSINESS` | Business price ID |
| `STRIPE_PRICE_AGENCY` | Agency price ID |
| `STRIPE_TRIAL_DAYS` | optional: days of free trial (blank = none) |

Then redeploy.

## 6. In Supabase
Run `supabase/migrations/20270109_billing.sql` in the SQL editor **before** adding `STRIPE_SECRET_KEY`. It marks
accounts from before the free trial (December 17, 2026), and any you gave a plan by hand, as free (comped), so nobody
is locked out. Trial accounts aren't marked: like new sign-ups, they keep the free plan after their 30 days until they
subscribe.

## After a demo: let a customer subscribe
Until you do this, their Billing page only offers Book a demo. Run this in Supabase's SQL editor with their sign-in
email and the plan you agreed (`business` or `agency`), then send them `https://app.vizionality.com/account/billing`:

```sql
insert into public.billing_accounts (user_id, offered_plan)
select id, 'business' from auth.users where email = lower('customer@example.com')
on conflict (user_id) do update set offered_plan = excluded.offered_plan, updated_at = now()
returning user_id, offered_plan;
```

It should return one row; none means no account has that email. A free (comped) account also needs `comped = false`
before it can subscribe.

## Local test (test mode)
1. Put the test secret key and test price IDs in `.env.local`.
2. Install the Stripe CLI and run `stripe listen --forward-to localhost:3000/api/billing/webhook`; put the
   `whsec_...` it prints in `.env.local` as `STRIPE_WEBHOOK_SECRET`.
3. `npm run dev`, sign in with an account that isn't comped, open a plan for it (the SQL above, on the
   test database), open Billing, subscribe with card `4242 4242 4242 4242`.
