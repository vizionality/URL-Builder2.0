---
paths:
  - "src/lib/audience*.ts"
  - "src/lib/ads-audiences.ts"
  - "src/components/audiences/**"
  - "src/app/**/audiences/**"
  - "src/app/api/audiences/**"
---
<!-- Spec for Audiences, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Audiences (/c/<slug>/audiences)
- Who visits and converts, for "who gives, and how do we find more like them" (sidebar, Reporting, after Campaign Performance,
  every role; `/audiences` redirects to the client). `components/audiences/Audiences.tsx`; pure helpers in
  `lib/audiences.ts` (unit-tested). `GET /api/audiences` (any team member, not share links; up to 3 years; computed on
  read, never stored): GA4 with the client's bot filter, the dates and the same number of days before
  (`previousRange`), users, sessions, engaged sessions, key events and revenue for the property's own audiences
  (`audienceName`, up to 200), age, gender and interests (`userAgeBracket`, `userGender`, `brandingInterest`, top 50),
  plus the totals. GA4's placeholders ("(other)", "unknown") list last. Audiences count only from the day they were
  made in GA4, and a visitor can be in several (the page says both). Age, gender and interests need Google signals and
  GA4 hides small groups: with nothing but placeholders the page says so (`hasDemographics`). Export (CSV, every
  breakdown, Google Ads too).
- Google Ads audiences (`lib/ads-audiences.ts`, pure, unit-tested): each sync, after search terms, reads per account
  (SELECT only, call kind `audiences`, on the search terms' 90 / 30 / 3 day schedule with its own
  `audiences_*` timestamps and error on `google_ads_accounts`) audiences added to ad groups and to campaigns
  (`ad_group_audience_view`, `campaign_audience_view`: remarketing and customer lists, interest and in-market, custom
  and combined segments), `age_range_view` and `gender_view` (each part saved on its own, tried once in a plainer form,
  the window advancing only once every part loaded; never fails the campaign sync), then the account's lists
  (`user_list`, up to 2,000, replaced each time). Tables (migration `20261220_ads_audiences.sql`, RLS-no-policies, only
  `lib/google-ads-store.ts` queries them): `google_ads_audience_daily` (part x day x campaign x ad group x criterion,
  kept 120 days, the nightly cron deletes older) and `google_ads_user_lists`. The page's Google Ads card
  (`readAdsAudiences`, `lib/campaign-data.ts`; synced rows only, the accounts in the currency most use, the days every
  one has results for): each audience summed across campaigns by type and name (`adsAudienceRows`) with spend, clicks,
  CTR, conversions, cost per conversion and ROAS (when there's conversion value), and age and gender; notes for Ad Grants
  spend being the grant and for Performance Max and Smart campaigns giving no results per audience.
- Both together (`lib/audience-suggestions.ts`, pure, unit-tested): each GA4 audience says whether the ads use it
  (`adsUse`, by name: Used in ads, In Google Ads not used yet (one of the accounts' lists), Not in Google Ads), with
  its name to copy into a plan's audience field. Suggestions on top, by rules from the client's numbers (`RULES`), each
  with the numbers behind it: Grow (a GA4 audience with 100+ sessions and 5+ key events whose key event rate's 95%
  Wilson lower bound is 1.2x the site's, or revenue per session 1.5x, that the ads don't use; what to do depends on
  whether it's a list already), Bid up and Cut back (Google Ads audiences against the account, whose baseline is the
  age rows: ROAS when there are conversion values, else cost per conversion, Ad Grants by conversions per click; 5+
  conversions to call one better, spend of 2 conversions at the account's cost to call one worse), Find more like the
  best one, or "No suggestions yet". Nothing is ever changed in an Ads account.
