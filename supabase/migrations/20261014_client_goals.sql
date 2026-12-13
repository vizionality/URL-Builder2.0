-- Monthly goals per client: leads (GA4 key events), sessions, Google Ads spend
-- and Google Ads cost per lead. A row holds the goals from its month on: each
-- month uses the latest row at or before it, so goals carry over until someone
-- changes them, and a row whose goals are all empty ends them. Progress is
-- computed on read from GA4 and the synced Google Ads rows, never stored.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/goals-store.ts queries it).
create table if not exists public.client_goals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  -- The first day of the month these goals start in.
  month date not null check (extract(day from month) = 1),
  leads bigint check (leads is null or leads between 1 and 1000000000000),
  sessions bigint check (sessions is null or sessions between 1 and 1000000000000),
  -- Money goals, in `currency` (the client's Google Ads accounts' currency when
  -- they were saved; null when no accounts were linked).
  ads_spend numeric(15, 2) check (ads_spend is null or ads_spend between 0.01 and 1000000000000),
  ads_cpl numeric(15, 2) check (ads_cpl is null or ads_cpl between 0.01 and 1000000000000),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  -- Who saved them (email).
  updated_by text check (updated_by is null or char_length(updated_by) <= 320),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (client_id, month)
);
alter table public.client_goals enable row level security;
