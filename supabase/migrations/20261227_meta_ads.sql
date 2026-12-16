-- Meta Ads, part 1 (connect): the account's Meta login and which Meta ad
-- accounts each client shows. Read-only: the login is asked only for ads_read.
-- The token is encrypted by the server (AES-256-GCM with META_TOKEN_KEY) before
-- it is stored, so this table never holds it in plain text.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/meta-store.ts queries these). Until this runs, the setup page says to run it.
create table if not exists public.meta_connections (
  owner_id uuid primary key,
  meta_user_id text not null check (meta_user_id ~ '^[0-9]{1,30}$'),
  meta_user_name text check (char_length(meta_user_name) <= 200),
  token_encrypted text not null check (char_length(token_encrypted) <= 4000),
  token_expires_at timestamptz,
  connected_by uuid not null,
  connected_at timestamptz not null default now(),
  -- Set when Meta refuses the token (expired, revoked or password changed).
  needs_reconnect_at timestamptz
);
alter table public.meta_connections enable row level security;

create table if not exists public.meta_ad_account_links (
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  ad_account_id text not null check (ad_account_id ~ '^[0-9]{1,30}$'),
  name text check (char_length(name) <= 200),
  currency text check (currency ~ '^[A-Z]{3}$'),
  time_zone text check (char_length(time_zone) <= 64),
  created_at timestamptz not null default now(),
  primary key (owner_id, client_id, ad_account_id)
);
alter table public.meta_ad_account_links enable row level security;
