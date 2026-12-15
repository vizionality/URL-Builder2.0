-- Google Ad Grants: which linked Google Ads accounts are Ad Grants accounts.
-- An admin marks them on the Google Ads setup page; a marked account gets the
-- dashboard's Ad Grants tab, which checks the synced campaign rows against
-- the program's rules (read-only: nothing changes in the Ads account).
-- google_ads_accounts keeps RLS enabled with no policies: server-only access
-- via the service role. Until this runs, the switch says to run it and the
-- tab doesn't show.
alter table public.google_ads_accounts
  add column if not exists ad_grants boolean not null default false;
