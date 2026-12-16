-- Competitor Ads: the competitors a team follows for a client (a Facebook page
-- in the Meta Ad Library and/or an advertiser in the Google Ads Transparency
-- Center) and the active ads the last Refresh read through SearchApi, kept as
-- one compact list per competitor (replaced each refresh; a failed refresh
-- keeps the last list with its error).
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/competitors-store.ts queries it). Until this runs, the page says to run it.
create table if not exists public.competitors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  meta_page_id text check (meta_page_id ~ '^[0-9]{1,30}$'),
  meta_page_name text,
  google_advertiser_id text check (google_advertiser_id ~ '^AR[0-9]{5,30}$'),
  google_domain text check (char_length(google_domain) <= 253),
  ads jsonb,
  fetched_at timestamptz,
  fetch_error text,
  added_by_email text,
  created_at timestamptz not null default now(),
  check (meta_page_id is not null or google_advertiser_id is not null or google_domain is not null)
);
create index if not exists competitors_client on public.competitors (owner_id, client_id, created_at);
alter table public.competitors enable row level security;
