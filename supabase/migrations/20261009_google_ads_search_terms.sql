-- Campaigns page: Google Ads search terms, and the negative keywords people add
-- from it (Pause).
--
-- google_ads_search_terms: one row per account, day, campaign, ad group, search
-- term and match type, only for terms that got clicks (others cost nothing).
-- Filled by the nightly Google Ads sync like google_ads_campaign_daily (90 days
-- the first time, 30 days once a week, else the last 3); the nightly cron
-- deletes days older than 120. Performance Max terms have no ad group ('').
-- google_ads_negatives: every negative keyword someone added from the page, who
-- added it and its Google Ads resource name (so Undo removes exactly that one).
-- status: active (added by the app), existing (it was already in Google Ads, so
-- the app added nothing and won't remove it) or removed (undone). Kept when an
-- account is unlinked: it records changes made in a client's account.
-- google_ads_accounts gains the search-term sync state, kept apart from the
-- campaign sync so an account synced before this still gets its 90 days.
--
-- RLS enabled with no policies: server-only access via the service role.
-- updated_at has no trigger: the app sets it on every write that changes a row.

alter table public.google_ads_accounts add column if not exists terms_backfilled_at timestamptz;
alter table public.google_ads_accounts add column if not exists terms_deep_synced_at timestamptz;
alter table public.google_ads_accounts add column if not exists terms_synced_at timestamptz;
alter table public.google_ads_accounts add column if not exists terms_error text;

create table if not exists public.google_ads_search_terms (
  owner_id uuid not null,
  customer_id text not null,
  date date not null,
  campaign_id text not null,
  ad_group_id text not null default '',
  search_term text not null,
  match_type text not null default '',
  campaign_name text not null,
  channel_type text,
  term_status text,
  cost_micros bigint not null default 0,
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  conversions numeric not null default 0,
  conversions_value numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, date, campaign_id, ad_group_id, search_term, match_type),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
create index if not exists google_ads_search_terms_date on public.google_ads_search_terms (date);
alter table public.google_ads_search_terms enable row level security;

create table if not exists public.google_ads_negatives (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  customer_id text not null check (customer_id ~ '^[0-9]{10}$'),
  campaign_id text not null check (campaign_id ~ '^[0-9]+$'),
  campaign_name text,
  keyword text not null check (char_length(keyword) between 1 and 80),
  match_type text not null check (match_type in ('EXACT', 'PHRASE')),
  source text not null check (source in ('term', 'pattern')),
  resource_name text check (char_length(resource_name) <= 200),
  status text not null default 'active' check (status in ('active', 'existing', 'removed')),
  added_by text,
  added_at timestamptz not null default now(),
  removed_by text,
  removed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists google_ads_negatives_account on public.google_ads_negatives (owner_id, customer_id, campaign_id);
-- One live row per keyword: a second click can't add it twice.
create unique index if not exists google_ads_negatives_live
  on public.google_ads_negatives (owner_id, customer_id, campaign_id, match_type, keyword)
  where status <> 'removed';
alter table public.google_ads_negatives enable row level security;
