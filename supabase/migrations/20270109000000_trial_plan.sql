-- The free trial (src/lib/trial.ts): user_plans can hold 'trial', with an optional end.
--
-- No row is needed for a trial: an account made since trials began (TRIAL_START) with no row is one, ending a
-- month after sign-up. A row decides instead: 'business' or 'agency' opens the account up, and 'trial' with
-- trial_ends_at sets its own end (for example, to give someone longer). The app reads the table with "*", so
-- it works before this runs; until then a row can't say 'trial'.
alter table public.user_plans drop constraint if exists user_plans_plan_check;
alter table public.user_plans add constraint user_plans_plan_check check (plan in ('trial', 'business', 'agency'));
alter table public.user_plans add column if not exists trial_ends_at timestamptz;
