-- Billing: each account's VizionIQ subscription in Stripe (lib/billing-store.ts).
-- The Stripe webhook keeps it current; the proxy reads it to decide what the
-- account can do (lib/billing.ts).
--
-- RLS enabled with no policies: server-only access via the service role.
create table if not exists public.billing_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text,
  status text,
  price_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  trial_end timestamptz,
  past_due_since timestamptz,
  -- Free access without a subscription: accounts from before billing, or set by hand.
  comped boolean not null default false,
  -- The plan agreed in a demo, set by hand: only then can the owner subscribe, and only to it.
  offered_plan text check (offered_plan in ('business', 'agency')),
  updated_at timestamptz not null default now()
);
alter table public.billing_accounts enable row level security;

-- Stripe events already handled, so a resent event is applied once.
create table if not exists public.billing_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.billing_events enable row level security;

-- The account a signed-in person acts on (theirs, or their team owner's) and
-- its billing, in one read: the proxy calls it on page loads and API writes.
create or replace function public.billing_access(p_user uuid)
returns table (
  account_id uuid,
  status text,
  comped boolean,
  past_due_since timestamptz,
  current_period_end timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with acct as (
    select coalesce(
      (select t.owner_id from public.team_members t where t.member_user_id = p_user limit 1),
      p_user
    ) as id
  )
  select acct.id, b.status, coalesce(b.comped, false), b.past_due_since, b.current_period_end
  from acct
  left join public.billing_accounts b on b.user_id = acct.id;
$$;
revoke all on function public.billing_access(uuid) from public, anon, authenticated;
grant execute on function public.billing_access(uuid) to service_role;

-- Accounts from before the free trial, and those given a plan by hand, keep
-- working for free (comped). Untick comped for an account to ask it to
-- subscribe. Trial accounts are left out, so they subscribe like any new
-- sign-up: the same rule as the app's (getPlanInfo, and TRIAL_START in
-- src/lib/trial.ts, which a test keeps equal to the date here).
insert into public.billing_accounts (user_id, comped)
select u.id, true
from auth.users u
left join public.user_plans p on p.user_id = u.id
where coalesce(p.plan <> 'trial', u.created_at < '2026-12-17T00:00:00Z', true)
on conflict (user_id) do nothing;
