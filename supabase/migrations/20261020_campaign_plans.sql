-- Campaign plans: the campaigns a client will run (Google Ads, Meta, LinkedIn,
-- Microsoft Ads and others) with their settings, budgets, ad groups or ad sets,
-- keywords and ad text, written here before they go live. The plan itself is
-- `content` (cleaned by lib/campaign-plans.ts); the columns beside it are its
-- summary for the list. Nothing here is ever sent to an ad platform.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/campaign-plan-store.ts queries these tables). updated_at has no trigger:
-- every write sets it, and edits only go through while it is as last read.
create table if not exists public.campaign_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'draft'
    check (status in ('draft', 'with_client', 'changes_requested', 'approved', 'live', 'ended')),
  -- The plan's dates: its own, else its campaigns' first start and last end.
  start_date date,
  end_date date,
  -- Campaigns per platform: [{ "platform": "google", "count": 2 }, ...].
  channels jsonb not null default '[]'::jsonb check (jsonb_typeof(channels) = 'array'),
  campaign_count integer not null default 0 check (campaign_count between 0 and 1000),
  -- What the campaigns with a budget spend in an average month, and over their
  -- dates, in `currency`.
  budget_monthly numeric(15, 2) check (budget_monthly is null or budget_monthly >= 0),
  budget_flight numeric(15, 2) check (budget_flight is null or budget_flight >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  content jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
  -- Who made it and who last changed it (email).
  created_by text check (created_by is null or char_length(created_by) <= 320),
  updated_by text check (updated_by is null or char_length(updated_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists campaign_plans_list_idx on public.campaign_plans (owner_id, client_id, updated_at desc);
-- For deleting a client's plans with the client.
create index if not exists campaign_plans_client_idx on public.campaign_plans (client_id);
alter table public.campaign_plans enable row level security;

-- Each plan's steps: made (or copied from another plan) and status changes.
create table if not exists public.campaign_plan_events (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.campaign_plans (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('created', 'status')),
  from_status text,
  to_status text,
  note text check (note is null or char_length(note) <= 2000),
  -- Who (their user id, and their email then).
  actor_id uuid,
  actor_email text check (actor_email is null or char_length(actor_email) <= 320),
  created_at timestamptz not null default now()
);
create index if not exists campaign_plan_events_plan_idx on public.campaign_plan_events (plan_id, created_at);
create index if not exists campaign_plan_events_owner_idx on public.campaign_plan_events (owner_id);
alter table public.campaign_plan_events enable row level security;
