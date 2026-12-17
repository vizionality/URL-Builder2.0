-- Monthly goals: two donation goals for nonprofit clients, the amount raised
-- and new (first-time) donors, paced from the app's stored donations. The
-- raised goal is in `donations_currency` (the currency most of the client's
-- donations used when it was saved), apart from the Google Ads money goals'.
alter table public.client_goals
  add column if not exists raised numeric(15, 2) check (raised is null or raised between 0.01 and 1000000000000),
  add column if not exists new_donors bigint check (new_donors is null or new_donors between 1 and 1000000000000),
  add column if not exists donations_currency text check (donations_currency is null or donations_currency ~ '^[A-Z]{3}$');
