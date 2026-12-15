-- Campaign Audit: one snapshot per Google Ads account of its settings (the
-- account, its enabled campaigns with their criteria, ad groups, keywords,
-- ads, assets and conversion actions), read read-only by the nightly sync for
-- every linked account that isn't an Ad Grants account, and replaced each time.
-- The Campaign Audit page scores it on read. Nothing is ever changed in the
-- Ads account. Plus the tracking template each client expects its accounts to
-- use (null: the app's default).
-- RLS enabled with no policies: server-only access via the service role
-- (only lib/google-ads-store.ts queries the table). updated_at has no trigger:
-- the app sets it on every write. Until this runs, the page says to run it
-- and the sync skips the audit read.
create table if not exists public.google_ads_audit (
  owner_id uuid not null,
  customer_id text not null,
  snapshot jsonb,
  read_at timestamptz,
  error text,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_audit enable row level security;

alter table public.clients add column if not exists audit_tracking_template text;
