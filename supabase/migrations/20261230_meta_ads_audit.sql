-- Meta Campaign Audit: one compact snapshot per linked ad account of its active
-- campaigns, ad sets and ads (settings only, read with GET requests at each
-- nightly sync and by an admin's Audit now), scored on read against the team's
-- audit list. Replaced each read; a failed read keeps the last snapshot with
-- its error. Deleted with the account's other Meta data once no client shows it.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/meta-store.ts queries it). Until this runs, the reads are skipped and the
-- page says to run it.
create table if not exists public.meta_ads_audit (
  owner_id uuid not null,
  ad_account_id text not null check (ad_account_id ~ '^[0-9]{1,30}$'),
  read_at timestamptz,
  snapshot jsonb check (snapshot is null or (jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 2000000)),
  error text check (char_length(error) <= 40),
  updated_at timestamptz not null default now(),
  primary key (owner_id, ad_account_id)
);
alter table public.meta_ads_audit enable row level security;
