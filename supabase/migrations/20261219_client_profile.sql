-- Onboarding: what kind of organization each client is, asked on the
-- Onboarding page (per client, as an agency's clients differ). org_types: the
-- types that fit (nonprofit, ecommerce, b2c, b2b, b2b_sales), main_org_type:
-- the main one, sector: one of lib/onboarding.ts's SECTORS. The answers shape
-- the setup checklist and what Claude suggests in Campaign Plans.
-- clients keeps RLS enabled with no policies: server-only access via the
-- service role. Until this runs, the page shows the checklist and says to run it.
alter table public.clients add column if not exists org_types text[] not null default '{}';
alter table public.clients add column if not exists main_org_type text;
alter table public.clients add column if not exists sector text;
