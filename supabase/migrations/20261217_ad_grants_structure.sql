-- Google Ad Grants structure checks: one snapshot per Ad Grants account of its
-- enabled Search campaigns' structure (ad groups, ads, keywords with a Quality
-- Score of 1 or 2 or of one word, sitelinks, location targeting, bids), read
-- read-only by the nightly sync and replaced each time. Ad Grants Health
-- checks it against the program's rules on read. Nothing is ever changed in
-- the Ads account.
-- RLS enabled with no policies: server-only access via the service role
-- (only lib/google-ads-store.ts queries it). updated_at has no trigger: the app
-- sets it on every write. Until this runs, the page says to run it and the
-- sync skips the structure read.
create table if not exists public.google_ads_grant_structure (
  owner_id uuid not null,
  customer_id text not null,
  snapshot jsonb,
  read_at timestamptz,
  error text,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_grant_structure enable row level security;
