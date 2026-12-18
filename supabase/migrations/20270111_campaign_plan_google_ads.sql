-- Campaign plans: Create in Google Ads. The Launch tab's button creates a
-- plan's new Google Search campaigns in a client's linked Google Ads account,
-- paused, after an admin confirms (lib/campaign-plan-google-ads.ts builds the
-- request). Each campaign it created is kept here, so the tab links to it and
-- the same campaign isn't created twice. Removing a row (Forget on the tab)
-- lets it be created again, for one deleted in Google Ads.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/campaign-plan-google-ads-store.ts queries this table).
create table if not exists public.campaign_plan_google_ads (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.campaign_plans (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- The plan's campaign, and the campaign it became in Google Ads.
  plan_campaign_id text not null check (plan_campaign_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  customer_id text not null check (customer_id ~ '^\d{10}$'),
  google_campaign_id text not null check (google_campaign_id ~ '^\d{1,20}$'),
  campaign_name text not null check (char_length(campaign_name) between 1 and 300),
  created_by text check (created_by is null or char_length(created_by) <= 320),
  created_by_id uuid,
  created_at timestamptz not null default now(),
  unique (plan_id, plan_campaign_id)
);

create index if not exists campaign_plan_google_ads_owner_idx on public.campaign_plan_google_ads (owner_id, plan_id);

alter table public.campaign_plan_google_ads enable row level security;
