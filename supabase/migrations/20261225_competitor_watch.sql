-- Competitor Ads' weekly watch: the clients whose competitors are read again
-- every Monday (an admin turns it on per client; a row means on), and each
-- competitor's ads that appeared since the read before (new launches), which
-- the Anomalies tab and the daily email list.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/competitors-store.ts queries these). Until this runs, the page says to run it.
create table if not exists public.competitor_watch (
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  enabled_by_email text,
  enabled_at timestamptz not null default now(),
  primary key (owner_id, client_id)
);
alter table public.competitor_watch enable row level security;

alter table public.competitors add column if not exists new_ads jsonb;
alter table public.competitors add column if not exists new_ads_on date;
