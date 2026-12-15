-- Campaign Plans: whether Claude may see a client's Google Ads images when it
-- picks images from the Media Library for a plan's ad groups. Off until an
-- admin turns it on for the client (the Write with Claude panel asks first and
-- says that small copies of the images go to Anthropic); uploads don't need it.
-- clients keeps RLS enabled with no policies: server-only access via the
-- service role. Until this runs, Claude picks from uploads only and the
-- switch says to run it.
alter table public.clients
  add column if not exists claude_ads_images boolean not null default false;
