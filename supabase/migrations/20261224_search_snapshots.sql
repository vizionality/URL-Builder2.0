-- SearchApi reads kept per client until the next refresh: who ranks on Google
-- for the client's top Search Console queries (SEO tab), and the client's
-- place in Google Maps results against nearby businesses (Reports). Home
-- services clients only. One row per owner + client + kind, replaced each
-- refresh; a failed refresh keeps the last data with its error.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/search-snapshots-store.ts queries it). Until this runs, the cards say to run it.
create table if not exists public.search_snapshots (
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('seo_competitors', 'local_rankings')),
  data jsonb,
  area text,
  fetched_at timestamptz,
  error text,
  primary key (owner_id, client_id, kind)
);
alter table public.search_snapshots enable row level security;
