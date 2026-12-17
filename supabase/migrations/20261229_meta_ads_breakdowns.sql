-- Meta Ads, where and who (the Search Terms page's Meta tab): each linked ad
-- account's daily results by placement (publisher platform and position), by
-- age and gender, and by region, read with GET requests only at each nightly
-- sync, on the campaigns' 90 / 30 / 7 day schedule. Kept 120 days; an ad account
-- no client shows has its rows deleted at the next sync.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/meta-store.ts queries it). Until this runs, the sync skips it and the page
-- says to run it.
create table if not exists public.meta_ads_breakdown_daily (
  owner_id uuid not null,
  ad_account_id text not null check (ad_account_id ~ '^[0-9]{1,30}$'),
  date date not null,
  kind text not null check (kind in ('placement', 'age_gender', 'region')),
  key text not null check (char_length(key) between 1 and 160),
  spend numeric not null default 0,
  impressions bigint not null default 0,
  link_clicks bigint not null default 0,
  leads numeric not null default 0,
  purchases numeric not null default 0,
  purchase_value numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner_id, ad_account_id, date, kind, key)
);
create index if not exists meta_ads_breakdown_daily_account on public.meta_ads_breakdown_daily (owner_id, ad_account_id, kind, date);
alter table public.meta_ads_breakdown_daily enable row level security;

alter table public.meta_ads_sync add column if not exists breakdowns_error text check (char_length(breakdowns_error) <= 40);
