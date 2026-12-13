-- Monthly client reports: the summary at the top of each month's report,
-- written by Claude from the month's numbers or by a person, and editable.
-- The numbers themselves (GA4, Search Console, the synced Google Ads rows,
-- the posts) are computed on read, never stored. One row per client and month.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/client-report-store.ts queries it). updated_at has no trigger: every
-- write sets it, and saves send the one they read so they never overwrite a
-- newer summary.
create table if not exists public.client_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  -- The first day of the report's month.
  month date not null check (extract(day from month) = 1),
  summary text not null check (char_length(summary) between 1 and 8000),
  -- The last day of data Claude wrote it from (the page says when the month
  -- has more data since).
  data_through date,
  -- Who had Claude write it, and when (null for a summary a person wrote).
  generated_by text check (generated_by is null or char_length(generated_by) <= 320),
  generated_at timestamptz,
  -- Who last edited it by hand, and when.
  edited_by text check (edited_by is null or char_length(edited_by) <= 320),
  edited_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (client_id, month)
);
alter table public.client_reports enable row level security;
