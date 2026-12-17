-- Donations (nonprofit clients): what each client raised, matched to campaigns
-- by the UTM fields its donation forms saved. From a donation platform the
-- client connects (Givebutter first; read-only, nightly) or a CSV import.
-- Stored with as little donor data as the features need: no names, emails or
-- addresses. donor_key is a one-way code of the donor's email (HMAC-SHA256
-- with DONATIONS_KEY), so unique, first-time and returning donors can be
-- counted without keeping who they are.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/donations-store.ts queries these). Until this runs, the pages say to run it.
create table if not exists public.donation_connections (
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  platform text not null check (platform in ('givebutter')),
  -- The platform's API key, encrypted (AES-256-GCM with DONATIONS_KEY).
  key_encrypted text not null check (char_length(key_encrypted) <= 4000),
  connected_by uuid not null,
  connected_at timestamptz not null default now(),
  synced_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'ok', 'reconnect', 'error', 'rate_limited')),
  error_code text check (char_length(error_code) <= 40),
  primary key (owner_id, client_id, platform)
);
alter table public.donation_connections enable row level security;

create table if not exists public.donations (
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  -- givebutter, or csv for an import.
  source text not null check (source in ('givebutter', 'csv')),
  external_id text not null check (char_length(external_id) between 1 and 200),
  donated_at timestamptz not null,
  amount numeric(14, 2) not null check (amount >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  recurring boolean not null default false,
  donor_key text check (donor_key ~ '^[0-9a-f]{32}$'),
  -- The platform's own campaign (or appeal) name.
  campaign text check (char_length(campaign) <= 300),
  utm_source text check (char_length(utm_source) <= 300),
  utm_medium text check (char_length(utm_medium) <= 300),
  utm_campaign text check (char_length(utm_campaign) <= 300),
  utm_content text check (char_length(utm_content) <= 300),
  utm_term text check (char_length(utm_term) <= 300),
  updated_at timestamptz not null default now(),
  primary key (owner_id, client_id, source, external_id)
);
create index if not exists donations_client_day on public.donations (owner_id, client_id, donated_at);
alter table public.donations enable row level security;
