-- VizionIQ tiers (lib/plans.ts): Essentials ($50 a month), Pro ($150 a month) and Managed (custom, set by hand), next
-- to the trial and the plans from before the tiers (business, agency), which keep everything they had.

alter table public.user_plans drop constraint if exists user_plans_plan_check;
alter table public.user_plans
  add constraint user_plans_plan_check check (plan in ('trial', 'essentials', 'pro', 'managed', 'business', 'agency'));

-- The plan opened after a demo is now Essentials or Pro (Managed is invoiced, not paid in the app). A Business or
-- Agency offer from before the tiers is cleared: open the new plan for that customer again.
do $$
begin
  if to_regclass('public.billing_accounts') is not null then
    update public.billing_accounts set offered_plan = null where offered_plan not in ('essentials', 'pro');
    alter table public.billing_accounts drop constraint if exists billing_accounts_offered_plan_check;
    alter table public.billing_accounts
      add constraint billing_accounts_offered_plan_check check (offered_plan in ('essentials', 'pro'));
  end if;
end $$;
