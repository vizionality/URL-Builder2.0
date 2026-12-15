-- Google Ad Grants checklist: the rules the synced data can't check (the
-- yearly survey, keeping the account active, the website rules, conversions
-- that mean something), ticked by the team on Ad Grants Health. One row per
-- Ad Grants account and rule: the last tick, who made it (user id and email
-- then) and when. Each rule is due again a set time after its last tick
-- (MANUAL_RULES in lib/ad-grants.ts); the Anomalies tab and the daily email
-- remind the team. Nothing is ever changed in the Ads account.
-- RLS enabled with no policies: server-only access via the service role
-- (only lib/google-ads-store.ts queries it). Until this runs, the page shows
-- the rules without ticks and says to run it.
create table if not exists public.google_ads_grant_checklist (
  owner_id uuid not null,
  customer_id text not null,
  rule text not null check (rule in ('survey', 'active', 'website', 'conversions')),
  done_on date not null,
  done_by uuid,
  done_by_email text,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, rule),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_grant_checklist enable row level security;
