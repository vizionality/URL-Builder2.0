-- Meta Ads, part 2 (nightly sync): daily campaign results per linked ad account
-- (in the ad account's time zone and currency), and each account's sync state.
-- Read from Meta with GET requests only. An ad account no client shows any more
-- has its rows deleted at the next sync.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/meta-store.ts queries these). Until this runs, the setup page says to run it.
create table if not exists public.meta_ads_campaign_daily (
  owner_id uuid not null,
  ad_account_id text not null check (ad_account_id ~ '^[0-9]{1,30}$'),
  date date not null,
  campaign_id text not null check (campaign_id ~ '^[0-9]{1,30}$'),
  campaign_name text not null check (char_length(campaign_name) <= 400),
  objective text check (char_length(objective) <= 64),
  spend numeric not null default 0,
  impressions bigint not null default 0,
  reach bigint not null default 0,
  clicks bigint not null default 0,
  link_clicks bigint not null default 0,
  leads numeric not null default 0,
  purchases numeric not null default 0,
  purchase_value numeric not null default 0,
  -- Every action Meta counted that day ({ action_type: count }), so reports can
  -- pick the result that fits each campaign's objective.
  actions jsonb not null default '{}'::jsonb check (jsonb_typeof(actions) = 'object' and octet_length(actions::text) <= 8000),
  updated_at timestamptz not null default now(),
  primary key (owner_id, ad_account_id, date, campaign_id)
);
create index if not exists meta_ads_campaign_daily_account on public.meta_ads_campaign_daily (owner_id, ad_account_id, date);
alter table public.meta_ads_campaign_daily enable row level security;

create table if not exists public.meta_ads_sync (
  owner_id uuid not null,
  ad_account_id text not null check (ad_account_id ~ '^[0-9]{1,30}$'),
  synced_at timestamptz,
  full_synced_at timestamptz,
  -- ok, reconnect (Meta refused the login), no_access (the login can't read the
  -- account), rate_limited or error.
  status text not null default 'pending' check (status in ('pending', 'ok', 'reconnect', 'no_access', 'rate_limited', 'error')),
  error_code text check (char_length(error_code) <= 40),
  primary key (owner_id, ad_account_id)
);
alter table public.meta_ads_sync enable row level security;
