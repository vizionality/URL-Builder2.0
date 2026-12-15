-- Google Ads audience results for the Audiences page, read-only by the nightly
-- sync: daily results per campaign, ad group and audience (remarketing and
-- customer lists, interest and in-market segments, custom and combined
-- audiences, added to ad groups or whole campaigns) and by age and gender,
-- plus each account's audience lists (used or not). Nothing is ever changed in
-- the Ads account.
-- google_ads_audience_daily: part (ad_group, campaign, age, gender) x day x
-- campaign x ad group ('' for campaign-level) x criterion; kept 120 days (the
-- nightly cron deletes older rows). google_ads_user_lists: replaced at each
-- sync. google_ads_accounts gains the audience sync's own timestamps and error.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/google-ads-store.ts queries them). updated_at has no trigger: the app
-- sets it on every write. Until this runs, the sync skips audiences and the
-- page says to run it.
alter table public.google_ads_accounts add column if not exists audiences_backfilled_at timestamptz;
alter table public.google_ads_accounts add column if not exists audiences_deep_synced_at timestamptz;
alter table public.google_ads_accounts add column if not exists audiences_synced_at timestamptz;
alter table public.google_ads_accounts add column if not exists audiences_error text;

create table if not exists public.google_ads_audience_daily (
  owner_id uuid not null,
  customer_id text not null,
  part text not null check (part in ('ad_group', 'campaign', 'age', 'gender')),
  date date not null,
  campaign_id text not null,
  campaign_name text,
  channel_type text,
  ad_group_id text not null default '',
  criterion_id text not null,
  criterion_type text,
  name text not null,
  cost_micros bigint not null default 0,
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  conversions double precision not null default 0,
  conversions_value double precision not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, part, date, campaign_id, ad_group_id, criterion_id),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
create index if not exists google_ads_audience_daily_date on public.google_ads_audience_daily (date);
alter table public.google_ads_audience_daily enable row level security;

create table if not exists public.google_ads_user_lists (
  owner_id uuid not null,
  customer_id text not null,
  list_id text not null,
  name text not null,
  list_type text,
  status text,
  size_search bigint,
  size_display bigint,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, list_id),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_user_lists enable row level security;
