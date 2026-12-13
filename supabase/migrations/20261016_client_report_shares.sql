-- Monthly reports shown in a client's portal links: one row per client and
-- month someone shared from the Reports page. A month without a row never
-- shows in the portal; stopping sharing deletes its row. The report's numbers
-- are still computed on read, and the summary stays in client_reports.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/client-report-store.ts queries it).
create table if not exists public.client_report_shares (
  client_id uuid not null references public.clients (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- The first day of the shared month.
  month date not null check (extract(day from month) = 1),
  -- Who shared it (their email), and when.
  shared_by text check (shared_by is null or char_length(shared_by) <= 320),
  shared_at timestamptz not null default now(),
  primary key (client_id, month)
);
alter table public.client_report_shares enable row level security;
