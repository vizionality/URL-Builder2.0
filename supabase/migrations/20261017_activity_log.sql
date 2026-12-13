-- The account's activity log: who changed what, for the Activity page. One row
-- per change the app made at someone's request (team access, Google logins and
-- data sources, clients, portal links and shared reports, the bot filter,
-- Google Ads pauses, goals, report summaries, the brand voice and the Media
-- Library), written once the change went through and never updated. Content
-- drafts and dashboard layouts keep their own history. The nightly cron
-- deletes rows older than 2 years.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/activity-store.ts queries it).
create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- The client it was about, as it was then (null for the account: the team
  -- and Google logins).
  client_slug text check (client_slug is null or char_length(client_slug) <= 48),
  client_name text check (client_name is null or char_length(client_name) <= 200),
  -- Who did it (a team member acts on the owner's account) and their email then.
  actor_id uuid,
  actor_email text check (actor_email is null or char_length(actor_email) <= 320),
  -- "<group>.<what>", e.g. "bots.rules_added" (lib/activity.ts lists them).
  action text not null check (char_length(action) <= 60 and action ~ '^[a-z]+\.[a-z0-9_]+$'),
  -- What changed (names and values, never tokens or passwords).
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 8000),
  created_at timestamptz not null default now(),
  -- What the page's search looks through.
  search text generated always as (
    lower(coalesce(actor_email, '') || ' ' || coalesce(client_name, '') || ' ' || action || ' ' || details::text)
  ) stored
);
create index if not exists activity_log_owner on public.activity_log (owner_id, id desc);
create index if not exists activity_log_client on public.activity_log (owner_id, client_slug, id desc);
alter table public.activity_log enable row level security;
