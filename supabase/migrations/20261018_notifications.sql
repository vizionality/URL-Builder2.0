-- Notifications: the daily email digest. Each person's choice (on unless they
-- turn it off, from the Account page or the email's unsubscribe link) and a
-- row per digest sent, so nobody gets two in a day and an alert is only called
-- new once. The daily email's job (12:00 UTC) deletes digest rows older than
-- 90 days.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/notifications-store.ts queries these tables).
create table if not exists public.notification_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  digest boolean not null default true,
  -- In each email's unsubscribe link: turns the digest off without signing in.
  unsubscribe_token uuid not null default gen_random_uuid() unique,
  updated_at timestamptz not null default now()
);
alter table public.notification_settings enable row level security;

create table if not exists public.notification_digests (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- The account (owner) whose clients it covered.
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- One a day per person (UTC): claimed as "sending" before the email goes out.
  sent_on date not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  -- What it listed, by kind, and the alerts it reported ("<client>|<alert id>"),
  -- so later digests only call new alerts new.
  counts jsonb not null default '{}'::jsonb
    check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 2000),
  reported text[] not null default '{}' check (cardinality(reported) <= 1000),
  -- The email service's id for the message, or why sending failed (never a key).
  message_id text check (message_id is null or char_length(message_id) <= 200),
  error text check (error is null or char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, sent_on)
);
create index if not exists notification_digests_owner on public.notification_digests (owner_id, sent_on desc);
alter table public.notification_digests enable row level security;
