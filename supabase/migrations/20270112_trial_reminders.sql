-- Trial reminders: the emails sent before a free trial ends (a week before and on its last day), so each goes out once.
-- The end date is part of the key, so a trial that's extended gets its reminders again. Until this runs, none are sent.
--
-- RLS enabled with no policies: server-only access via the service role (only lib/trial-reminder-store.ts queries this
-- table). updated_at has no trigger: each write sets it.
create table if not exists public.trial_reminders (
  user_id uuid not null references auth.users (id) on delete cascade,
  trial_ends_at timestamptz not null,
  kind text not null check (kind in ('week', 'last_day')),
  status text not null check (status in ('sending', 'sent', 'failed')),
  message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, trial_ends_at, kind)
);
alter table public.trial_reminders enable row level security;
