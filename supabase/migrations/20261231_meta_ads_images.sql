-- Meta ad images, for Campaign Plans' Pick images: each linked ad account's image
-- library (name, Meta's image URL, size) and whether an active ad uses each one,
-- read with GET requests only at each nightly Meta sync and replaced each read.
-- Claude sees small copies only once an admin let it see the client's ad images
-- (clients.claude_ads_images). Deleted once no client shows the ad account.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/meta-store.ts queries it). Until this runs, the read is skipped.
create table if not exists public.meta_ads_images (
  owner_id uuid not null,
  ad_account_id text not null check (ad_account_id ~ '^[0-9]{1,30}$'),
  hash text not null check (hash ~ '^[0-9a-f]{16,64}$'),
  name text check (char_length(name) <= 400),
  url text check (char_length(url) <= 2000),
  width integer,
  height integer,
  running boolean not null default false,
  created_time timestamptz,
  updated_at timestamptz not null default now(),
  primary key (owner_id, ad_account_id, hash)
);
alter table public.meta_ads_images enable row level security;
