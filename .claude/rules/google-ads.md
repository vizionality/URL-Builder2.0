---
paths:
  - "src/lib/google-ads*.ts"
  - "src/lib/ad-grants*.ts"
  - "src/lib/search-term-waste.ts"
  - "src/lib/campaign-audit.ts"
  - "src/components/campaign-audit/**"
  - "src/app/**/campaign-audit/**"
  - "src/components/ad-grants/**"
  - "src/components/search-terms/**"
  - "src/app/**/ad-grants/**"
  - "src/app/**/search-terms/**"
  - "src/app/api/google-ads/**"
  - "src/app/api/cron/google-ads/**"
  - "scripts/google-ads-check.mjs"
  - "supabase/migrations/*google_ads*.sql"
  - "supabase/migrations/*ad_grants*.sql"
  - "supabase/migrations/*campaign_audit*.sql"
---
<!-- Spec for Google Ads, the Search Terms page and Ad Grants Health, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Google Ads (read-only except Pause on the Search Terms page and Fix on the Campaign Audit)
- Direct Google Ads API v26 over REST (`lib/google-ads.ts`; pure helpers in `lib/google-ads-core.ts`, unit-tested).
  Read-only except Pause on the Search Terms page and Fix on the Campaign Audit: otherwise only listAccessibleCustomers
  and searchStream. The writes, one operation a request, through `mutateAds` with the account's own login, never
  retried after an outage: campaignCriteria:mutate (`addNegativeKeyword` / `removeNegativeKeyword`, called only from
  `/api/google-ads/negatives`), sent only when an analyst or admin clicks Pause or Undo there and confirms it in a
  dialog: it adds one negative keyword per campaign, or removes one the app added; and campaigns:mutate
  (`updateCampaignSetting`, called only from `POST /api/google-ads/audit` action fix), sent only when an admin
  clicks Fix on the Campaign Audit and confirms it (see Campaign Audit). Nothing is ever changed
  automatically (no auto-pause, no writes from the sync or cron), and nothing else in an Ads account is ever created
  or changed. The route takes JSON requests only, so other sites can't trigger it.
  No developer token (Google retired them on 2026-09-09): access comes from the Cloud project that owns the OAuth
  client (Explorer access: 2,880 operations a day; `GOOGLE_ADS_DAILY_OPS` raises the app's budget after an upgrade).
- OAuth: the adwords scope is asked for only from the Google Ads page (`/api/ga4/oauth/start?ads=1`, incremental via
  include_granted_scopes; `ads=all` reconnects a revoked login; `login_hint` preselects the login).
  `google_accounts.scopes` records the granted scopes (callback and each token refresh); `needs_reconnect_at` is set
  when Google answers invalid_grant. A login that only granted Ads never becomes the default GA4 connection.
- Setup page (`/c/<slug>/integrations/google-ads`): each linked account's status (Up to date / Waiting for first sync /
  Needs attention with the reason), Sync now, requests used in the last 24 hours; admins pick the Google login and
  Load Ads accounts (walks manager accounts through the top manager as `login-customer-id`, at most 40 reads), grouped
  by manager, with the accounts linked to the client's GA4 property pre-ticked; up to 25 per client.
  `GET/PUT /api/google-ads/accounts` (admin), `GET /api/google-ads/status`, `POST /api/google-ads/sync` (admin).
- Data (migration `20261005_google_ads.sql`, RLS-no-policies): `google_ads_accounts` (one row per owner + customer ID,
  shared by every client that shows it: login, manager, currency, time zone, status, sync times),
  `google_ads_client_links`, `google_ads_campaign_daily` (campaign x day: cost_micros, impressions, clicks,
  conversions, conversions_value, in the account's own time zone and currency), `google_ads_api_calls` (one row per
  request, never tokens; the budget counts the last 24 hours, the nightly cron deletes rows older than 30 days).
  Only `lib/google-ads-store.ts` queries these tables, always with the service role. updated_at has no trigger:
  every write that changes a row sets it.
- Search terms (migration `20261009_google_ads_search_terms.sql`, RLS-no-policies): `google_ads_search_terms` (day x
  campaign x ad group x term x match type, with Google's term status; Performance Max rows have ad_group_id '') and
  `google_ads_negatives` (negatives added from the Search Terms page: keyword, EXACT / PHRASE, source term / pattern, the
  criterion resource name Undo removes, status active / existing (already in Google Ads, never removed) / removed,
  who and when; one live row per campaign + keyword + match type). `google_ads_accounts` gains terms_backfilled_at,
  terms_deep_synced_at, terms_synced_at and terms_error.
- Sync: Vercel Cron (`vercel.json`, 10:00 UTC) calls `/api/cron/google-ads` with `CRON_SECRET`. Accounts whose owner's free
  trial has ended are skipped (`lib/trial-syncs.ts`), as the Meta Ads sync skips them. One searchStream per
  account: 90 days the first time, 30 days once a week (late conversions), otherwise the last 3 days; those days are
  replaced: the new rows are written first (`upsertInChunks`), then the rows of those days the run didn't write are
  deleted, so a run cut short keeps the earlier rows instead of leaving days empty (search terms and images too,
  unit-tested). The nightly run stops 480 operations short of the daily limit, setup screens 80 short. Rate limits and
  outages retry with backoff (3 tries); quota, project-not-approved and API-disabled stop the run. Errors become
  statuses with plain-language messages (`adsStatusMessage`).
  After the campaigns, the same sync reads search terms on their own 90 / 30 / 3 day schedule: `search_term_view`
  (Search and Shopping) and `campaign_search_term_view` for Performance Max, each part skipped when the account had
  no clicks in that kind of campaign and replaced on its own. A failure is saved in terms_error and never fails the
  campaign sync. Search terms are kept 120 days (the nightly cron deletes older rows).
  Then the Media Library's images, read-only, on their own 90 / 30 / 3 day schedule (see Media Library).
- Google Ads tab (/dashboard/ads, after Attribution, `?account=<customer ID>` opens one account; `components/dashboard/GoogleAdsReport.tsx`): `GET /api/google-ads/report`
  reads the synced rows only (never Google Ads; `reportRows` pages through them). Scorecards (spend, impressions, clicks,
  CTR, avg. CPC, conversions, cost per conversion, ROAS) with %Δ vs the previous period, a Day/Week/Month/Quarter trend
  with a metric picker, a sortable campaigns table, an account filter and Export (campaigns CSV). Totals never add up
  different currencies: one account, or all accounts in one currency (default: the currency most accounts use). Days
  before the first sync's 90-day window are left out and a previous period that reaches before it isn't compared.
  Sums, derived metrics (ratios from sums, cost in micros until then), buckets, sorting and formats live in
  `lib/google-ads-report.ts` (unit-tested).
- Ad Grants Health (`/c/<slug>/ad-grants`, sidebar, Google Ads, every role; `/ad-grants` redirects to the client;
  `lib/ad-grants.ts`, pure, unit-tested; `components/ad-grants/AdGrantsReport.tsx`): admins mark a
  linked account as an Ad Grants account on the setup page (`google_ads_accounts.ad_grants`, migration
  `20261216_ad_grants.sql`; `PATCH /api/google-ads/accounts` with `customerId` and `adGrants`, JSON only; activity
  `sources.ad_grants`; only the app's own row changes). Until the migration runs, the setup page and the page say to
  run it. Without a marked account the page links to the setup page; `?account=` picks one when there are several.
  It reads `GET /api/google-ads/grants` (any team member, not share
  links; synced rows only, never a Google Ads request): the current month and the 12 before, calendar months in the
  account's time zone, counting only complete days (through the day before the last sync) and leaving months before
  the synced data unknown, not zero (`grantCheck`). Google's rules (checked December 2026, links in `GRANT_LINKS`):
  account CTR of 5% each month, Smart campaigns left out (On target, At risk this month, Under 5% last month, Under
  5% two months in a row: Google can deactivate it until fixed); at least 1 conversion a month (None last month,
  None yet this month); up to $329 a day in US dollars, so spend against $329 x the month's days, the month's pace
  and what goes unused (only for accounts in USD). Then the rules the data can't check (`MANUAL_RULES`: the yearly
  survey, keeping the account active, the website rules, conversions that mean something), each linked to Google's
  policy. Account structure (`lib/ad-grants-structure.ts`, pure, unit-tested): for marked accounts only, each sync
  (after search terms) reads the enabled Search campaigns, ad groups, ads, keywords, sitelinks (campaign and account)
  and location targeting, 7 SELECT-only reads (`STRUCTURE_QUERIES`, call kind `grants`), into one snapshot per
  account in `google_ads_grant_structure` (migration `20261217_ad_grants_structure.sql`, RLS-no-policies, only
  `lib/google-ads-store.ts` queries it; replaced each read, a failed read keeps the last snapshot with its error;
  never fails the campaign sync; until the migration runs the reads are skipped and the page says to run it). The
  checks on read (`structureChecks`): Quality Score 1 or 2 (no score is exempt), single-word keywords (own brand
  names allowed), 2+ ad groups a campaign, 2+ sitelinks counting the account's, location targeting, the $2.00 max CPC
  under manual bidding and Maximize clicks (USD accounts only; lifted for conversion-based bidding), and 2+ ads an ad
  group as advice; each lists up to 100 lines to fix. The hand rules (`MANUAL_RULES`, each with how often it's due:
  survey yearly, account activity monthly, website every 6 months, conversions every 3) are a checklist: analysts tick
  one as checked today (`POST /api/google-ads/grants`, JSON only, `{ customerId, rule }`; activity `ads.grants_checked`)
  into `google_ads_grant_checklist` (migration `20261218_ad_grants_checklist.sql`, RLS-no-policies, the last tick per
  account and rule with who and when; until it runs the rules show without ticks). Alerts (`lib/ad-grants-alerts.ts`,
  unit-tested; read by `lib/ad-grants-data.ts`, shared with the page): `runAnomalyChecks` adds, for each marked account,
  the CTR status (at risk this month: warning; under 5% last month or two in a row: critical), no conversions last month
  (critical) or none yet after 14 counted days (warning), each failing structure rule (warning) and each checklist rule
  due (info), on the Anomalies tab (kinds `grants_*`, acknowledgeable, linking to the page), so the daily email lists
  each once like the other alerts.
- Campaign Audit (`/c/<slug>/campaign-audit`, sidebar, Google Ads, every client; `/campaign-audit` redirects to the
  client; `lib/campaign-audit.ts`, pure, unit-tested; `components/campaign-audit/CampaignAudit.tsx`): each linked
  account that isn't marked as an Ad Grants account, scored against the agency's audit list (from its audit script).
  Each sync (after the Ad Grants structure) reads it, 10 SELECT-only reads (`AUDIT_QUERIES`, call kind `audit`; the
  campaign dates read again as start_date / end_date when Google rejects start_date_time / end_date_time,
  `AUDIT_FALLBACKS`): the account's settings, enabled campaigns with their dates, languages, locations and ad
  schedule, ad groups with their keywords (match types, lowest Quality Score) and audiences, ads (headline and
  description counts, ad strength, approval), asset field types by campaign and account, and conversion actions. Kept
  as one compact snapshot per account (`auditSnapshot`) in `google_ads_audit` (migration
  `20261221_campaign_audit.sql`, RLS-no-policies, only `lib/google-ads-store.ts` queries it; replaced each read, a
  failed read keeps the last snapshot with its error; never fails the campaign sync; until the migration runs the
  reads are skipped and the page says to run it). Admins run Audit now (`POST /api/google-ads/audit`, JSON only,
  `{ action: "run", customerId }`, the interactive budget). Scored on read (`GET /api/google-ads/audit`, any team
  member, not share links; never a Google Ads request): the Account tab (`accountChecks`: auto-tagging, call
  reporting, the tracking template against the client's expected one, optimization score 80%+, enhanced conversions
  to check by hand, business logo and name (pass on the account, review when only some campaigns have it), one enabled
  primary conversion action, each primary action's windows; Google's hidden conversion actions are left out; the
  tracking template is review instead of fail when final URL suffixes carry UTMs) and the Campaigns tab
  (`campaignRows`, enabled campaigns: underscores in the name, Search partners on for brand and off for non-brand,
  Display off and optimized ad rotation on Search, no end date, presence for locations (Google no longer offers the
  exclusion option), automated bidding (named as Google Ads names it, `biddingName`), tracking (a template or UTMs in
  the final URL suffix, on the campaign or account; then every `{_name}` custom parameter the template or suffix uses
  must be set on the campaign or on all its ad groups, `usedParams` / `paramGaps`, from `campaign.url_custom_parameters`
  and `ad_group.url_custom_parameters`: fail when it isn't, review when only some ad groups set it; snapshots read
  before this skip the check), no ad schedule, languages, and locations counted with radius
  targets, or those on its ad groups when the campaign has none, as Demand Gen sets them). Brand,
  non-brand and competitor by name (`NAMING`, `campaignKind`). Results Pass, Fail, Review, N/A; totals; Export (CSV
  of the tab shown). The expected tracking template is per client (`clients.audit_tracking_template`, null for
  `DEFAULT_TRACKING_TEMPLATE`; the page has no control for it since Dec 16, 2026, so it's the default unless set
  in the database; older activity entries `sources.audit_template`). Fix (admins; `fixFor`, `campaignUpdate`, `withFix`, unit-tested): a failing "Location:
  presence" sets the campaign's location option to Presence, a failing "Tracking set" sets its tracking template to the
  client's expected one (not on Video campaigns, which Google doesn't let apps change: MUTATE_NOT_ALLOWED, so their
  failing cells say to change it in Google Ads, `canFixCampaign`); per cell or Fix all (up to 20 campaigns a request), each after a confirm listing every
  campaign with its old and new value. Each change is one campaigns:mutate update with its field mask, recorded in
  `google_ads_audit_fixes` (migration `20261222_campaign_audit_fixes.sql`, RLS-no-policies, only
  `lib/google-ads-store.ts` queries it: the campaign, old and new value, who and when) and applied to the stored
  snapshot so the page shows it at once; activity `ads.audit_fixed`. The page lists no past changes and has no Undo
  (removed on the owner's request; the table's undone columns stay unused). Until the migration runs, no Fix buttons show. Not yet: the ad group, ad, asset and conversion scorecards (the snapshot already holds
  their data).
- Search Terms page (`/c/<slug>/search-terms`, sidebar, Google Ads; called the Campaigns page before; `components/search-terms/SearchTermsReport.tsx`):
  `GET /api/google-ads/search-terms` reads the synced terms only (never Google Ads; same account / currency scope as the
  Google Ads tab) and applies `lib/search-term-waste.ts` (pure, unit-tested). A term is flagged with 3+ clicks and
  either no conversions on spend of at least the usual cost per conversion, or a cost per conversion and spend of at
  least 2x it (the usual: the campaign's when it has 5+ conversions, else the account's); nothing is flagged in a
  range without conversions. Waste patterns: one- and two-word phrases that pass the same tests across 2+ terms against
  the overall cost per conversion (low-intent ones such as free, jobs, how to, diy from one term with half that spend),
  pruned so a pair and a word covering the same terms show once, with cautions when a pattern would also block
  converting terms or covers 25%+ of spend.
  Scorecards, the patterns list and a To review / All terms / Paused table (search, channel and campaign filters,
  sortable; stacked rows on phones), Copy in Google Ads' paste format (`[exact]`, `"phrase"`) and Export (CSV).
  Pause adds an exact match negative for a term in its campaign, or a phrase match negative for a pattern in each
  Search / Shopping campaign where it spent; Undo removes only negatives the page added. Both open a confirm dialog
  listing the campaigns first (the page behind it is inert while it's open). `POST/DELETE
  /api/google-ads/negatives` (analyst+, up to 20 campaigns a request, only accounts linked to the client and terms the
  synced data has in that campaign). Performance Max takes negatives only in Google Ads itself, so its terms get Copy
  only. Viewers see the page without Pause / Undo.
- Platform tabs: the Search Terms page and Campaign Audit have Google Ads / Meta tabs under the header
  (`components/PlatformTabs.tsx`, `SEARCH_TERMS_TABS`, `AUDIT_TABS`; more platforms later); the sidebar section is
  called Paid ads.
- Campaign Audit, Meta tab (`/c/<slug>/campaign-audit/meta`, `components/campaign-audit/MetaAudit.tsx`): read-only,
  no Fix. Each nightly Meta sync (after the breakdowns) and an admin's Audit now (`POST /api/meta/audit`, JSON only,
  `{ account }`, 3 a minute) read the ad account's active campaigns, ad sets and ads and each ad set's last 7 days
  (`lib/meta-audit-read.ts`, 4 GET reads, up to 5 pages each) into one compact snapshot (`parseCampaign`,
  `parseAdSet`, `parseAd`) in `meta_ads_audit` (migration `20261230_meta_ads_audit.sql`, RLS-no-policies, only
  `lib/meta-store.ts` queries it; replaced each read, a failed read keeps the last snapshot with Meta's code; never
  fails the sync; deleted once no client shows the account). `GET /api/meta/audit?account=` (any team member, not
  share links; never a Meta request) scores it with `metaAuditChecks` (`lib/meta-audit.ts`, pure, unit-tested), in
  four groups: Tracking and UTMs (UTMs in each running ad's URL parameters or link: fail; a pixel or dataset on ad
  sets optimizing for website conversions: fail), Structure (3 to 6 running ads per ad set, Learning limited:
  review; campaign names with underscores: fail, as on Google Ads), Delivery and approval (disapproved or with
  issues: fail; 7-day frequency over 4, active ad sets with no spend in 7 days: review) and Settings (attribution
  other than 7-day click, 1-day view; manual placements; a special ad category missing for finance and real estate
  clients; an end date: review). Results Pass, Fail, Review, N/A with totals, each with the ads, ad sets or
  campaigns to look at (up to 50), Export (CSV).
- Search Terms, Meta tab (`/c/<slug>/search-terms/meta`, `components/search-terms/MetaWhereWho.tsx`): Meta has no
  search terms, so it shows where the ads ran and who they reached. The nightly Meta sync (after the campaigns, same
  90 / 30 / 7 day window, GET only, level=account, time_increment=1) reads three breakdowns
  (`fetchBreakdownDaily`: placement = publisher_platform + platform_position, age + gender, region) into
  `meta_ads_breakdown_daily` (migration `20261229_meta_ads_breakdowns.sql`, RLS-no-policies, only `lib/meta-store.ts`
  queries it; kept 120 days, rows of unlinked accounts deleted; a failure is saved in `meta_ads_sync.breakdowns_error`
  and never fails the campaign sync; until the migration runs it's skipped). `GET /api/meta/where-who` (any team
  member, not share links; synced rows only, up to 120 days, same account / currency scope as the Meta Ads tab) and
  `lib/meta-where-who.ts` (pure, unit-tested): each segment's spend, share, link clicks, results (leads, or purchases
  when the range has more of them) and cost per result, flagged when it spent at least the range's usual cost per
  result with 3+ link clicks and no results, or got results at 2x or more of it. Nothing is flagged without results.
  A summary lists the flagged ones, then Placements, Age and gender and Regions tables (sortable, top 15 then Show
  all), Export (CSV). Read-only: it says to change placements or audiences in Meta Ads Manager.
- Local check: `node --env-file=.env.local scripts/google-ads-check.mjs you@example.com [customer-id]`.
