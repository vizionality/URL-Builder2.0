-- Campaign plans: going live. The app lists the steps to set a plan's
-- campaigns up from the plan itself (import the Google Ads Editor file, set
-- each campaign up, put the tagged links on the Meta and LinkedIn ads, the
-- plan's own checklist) with dated reminders (turn a campaign on on its first
-- day, pause it after its last), and the team adds its own steps. Each tick
-- saves who and when. Nothing here is ever sent to an ad platform: people
-- import the Editor file and set the campaigns up themselves.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/campaign-plan-store.ts and lib/campaign-plan-launch-store.ts query these).

-- Each plan's dated reminders as the app works them out from the plan
-- ([{ key, date, text }], saved with each change to the plan; null until
-- worked out), so the sidebar and the daily email don't read whole plans.
alter table public.campaign_plans
  add column if not exists launch_reminders jsonb
    check (launch_reminders is null or jsonb_typeof(launch_reminders) = 'array');
create index if not exists campaign_plans_launch_idx on public.campaign_plans (owner_id, status)
  where status in ('approved', 'live');

-- What's saved for a step: its tick (who, when) and a note; for the team's own
-- steps (key own:<12 hex>) their title and day too. A row for one of the app's
-- steps (editor, check:<id>, setup:<id>, links:<id>, on:<id>, off:<id>) is
-- made the first time someone ticks it or adds a note. Up to 100 of the
-- team's own a plan.
create table if not exists public.campaign_plan_steps (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.campaign_plans (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (key ~ '^(editor|(check|setup|links|on|off):[A-Za-z0-9_-]{1,32}|own:[0-9a-f]{12})$'),
  title text check (title is null or char_length(title) between 1 and 300),
  due_date date,
  note text not null default '' check (char_length(note) <= 500),
  done_at timestamptz,
  done_by text check (done_by is null or char_length(done_by) <= 320),
  done_by_id uuid,
  created_by text check (created_by is null or char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plan_id, key),
  -- The team's own steps have a title; the app's take theirs from the plan.
  check ((key like 'own:%') = (title is not null)),
  check (key like 'own:%' or due_date is null)
);
create index if not exists campaign_plan_steps_owner_idx on public.campaign_plan_steps (owner_id);
alter table public.campaign_plan_steps enable row level security;
