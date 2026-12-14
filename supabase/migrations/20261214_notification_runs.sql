-- Notifications: how far the daily email's runs got with each account (owner),
-- so each run starts with the accounts that waited longest, checks the clients
-- whose alerts waited longest first, and a second run the same day only does
-- what the first didn't reach. One small row an account, kept while the
-- account exists. Until this runs, the daily email goes through the accounts
-- in a fixed order, as before.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/notifications-store.ts queries this table). updated_at has no trigger:
-- each write sets it.
create table if not exists public.notification_runs (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  -- The last day (UTC) every email its people were due was dealt with (sent,
  -- nothing new to send, or another run had it) with nothing left out.
  reached_on date,
  -- When each client's alert checks last finished in time: client id to an
  -- ISO time. Clients no longer in the account are dropped on each save.
  checked jsonb not null default '{}'::jsonb
    check (jsonb_typeof(checked) = 'object' and octet_length(checked::text) <= 500000),
  updated_at timestamptz not null default now()
);
alter table public.notification_runs enable row level security;
