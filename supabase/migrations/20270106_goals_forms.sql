-- Monthly goals: two form goals for nonprofit clients, form submissions and
-- new supporters from forms (petitions, sign-ups and the like from the
-- client's CRM, see 20270105_form_submissions.sql), paced from the app's
-- stored submissions. Counts, so no currency.
alter table public.client_goals
  add column if not exists form_submissions bigint check (form_submissions is null or form_submissions between 1 and 1000000000000),
  add column if not exists new_supporters bigint check (new_supporters is null or new_supporters between 1 and 1000000000000);
