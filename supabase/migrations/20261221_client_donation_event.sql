-- Onboarding part 2: the GA4 key event that counts as a donation for a client
-- whose main type is Nonprofit (picked on the Onboarding page). It sets the
-- main result (donations) on the dashboard's Main result card and in Monthly
-- goals; without it a nonprofit's main result stays leads (all key events).
-- clients keeps RLS enabled with no policies: server-only access via the
-- service role.
alter table public.clients add column if not exists donation_event text;
