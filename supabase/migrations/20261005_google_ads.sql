-- Google Ads, read-only reporting.
--
-- google_accounts gains the OAuth scopes each login granted (Google Ads is only
-- called when the adwords scope is among them) and a reconnect marker set when
-- Google rejects its refresh token.
--
-- google_ads_accounts: the Ads accounts an owner has linked, one row per
-- account (shared by every client that shows it, so each is synced once), with
-- the login that reads it, the manager it is reached through, its currency and
-- time zone, and its sync state.
-- google_ads_client_links: which Ads accounts each client's dashboard shows.
-- google_ads_campaign_daily: daily campaign metrics per account, in the
-- account's own time zone and currency (cost kept exact in micros).
-- google_ads_api_calls: one row per Google Ads API request (never tokens), to
-- stay under the Cloud project's daily operation limit (a sliding 24 hours).
--
-- RLS enabled with no policies: server-only access via the service role.
-- updated_at has no trigger: the app sets it on every write that changes a row.
-- google_ads_api_calls keeps 30 days: the nightly cron deletes older rows.

alter table public.google_accounts add column if not exists scopes text[];
alter table public.google_accounts add column if not exists needs_reconnect_at timestamptz;
alter table public.google_accounts add column if not exists last_error text;

create table if not exists public.google_ads_accounts (
  owner_id uuid not null references auth.users (id) on delete cascade,
  customer_id text not null check (customer_id ~ '^[0-9]{10}$'),
  google_account_id uuid references public.google_accounts (id) on delete set null,
  login_customer_id text check (login_customer_id ~ '^[0-9]{10}$'),
  name text,
  currency_code text,
  time_zone text,
  status text not null default 'ok',
  last_error text,
  backfilled_at timestamptz,
  deep_synced_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id)
);
alter table public.google_ads_accounts enable row level security;

create table if not exists public.google_ads_client_links (
  client_id uuid not null references public.clients (id) on delete cascade,
  owner_id uuid not null,
  customer_id text not null,
  created_at timestamptz not null default now(),
  primary key (client_id, customer_id),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_client_links enable row level security;

create table if not exists public.google_ads_campaign_daily (
  owner_id uuid not null,
  customer_id text not null,
  date date not null,
  campaign_id text not null,
  campaign_name text not null,
  campaign_status text,
  channel_type text,
  cost_micros bigint not null default 0,
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  conversions numeric not null default 0,
  conversions_value numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, date, campaign_id),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_campaign_daily enable row level security;

create table if not exists public.google_ads_api_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  owner_id uuid,
  customer_id text,
  http_status int,
  error_code text,
  request_id text
);
create index if not exists google_ads_api_calls_at on public.google_ads_api_calls (at);
alter table public.google_ads_api_calls enable row level security;
