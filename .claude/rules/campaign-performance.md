---
paths:
  - "src/lib/campaign-performance.ts"
  - "src/lib/campaign-data.ts"
  - "src/components/campaigns/**"
  - "src/app/**/campaign-performance/**"
  - "src/app/**/campaign-sessions/**"
  - "src/app/api/campaigns/**"
---
<!-- Spec for Campaign Performance, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Campaign Performance (/campaign-performance)
- Each campaign's GA4 results next to its Google Ads spend, in a date range (default the last 28 days). It replaced
  Campaign Sessions: `/campaign-sessions` links redirect here, query kept. `components/campaigns/CampaignPerformance.tsx`;
  pure helpers in `lib/campaign-performance.ts` (unit-tested).
- `GET /api/campaigns/performance` (any team member, not share links; up to 3 years; computed on read, never stored):
  one GA4 report by sessionCampaignName (sessions, engaged sessions, key events, revenue; the client's bot filter; the
  10,000 campaigns with most sessions, and GA4's totals so the tiles count every campaign) and the client's synced
  Google Ads campaigns (never a Google Ads request; the accounts in the currency most of them use, as on the Google Ads
  tab). With `campaign` (repeated for each GA4 spelling of one name) it answers for that campaign instead: sessions by
  utm_content, source / medium, landing page and day, its Google Ads campaigns and their daily spend.
- One row per name, ignoring case and spaces at the ends (`campaignKey`): GA4's spellings of a name add up (flagged
  "N spellings", as GA4's own reports keep them apart), and a Google Ads campaign joins the row with its name (GA4
  reports auto-tagged traffic under it). GA4's placeholders such as "(direct)" and "(organic)" aren't campaigns. Built
  here: the Bulk Builder's rows (every project, Social posts too), UTM Options and posts marked as posted in Content.
- Page: tiles (campaign sessions and their share of all sessions, engagement rate, key events, revenue when there is
  any, campaigns built here with sessions, Google Ads spend), then the table, 25 a page: views All, Built here, Google
  Ads and Not built here (sessions under a name that wasn't built here and didn't spend in Google Ads: often a naming
  mismatch), search (names and spellings), sortable columns: sessions, engagement rate, key events, key event rate,
  revenue, spend and cost per key event (Google Ads spend per GA4 key event, only when the synced data covers every day
  of the dates: from their first day to their last, which needs the nightly sync to have filled it in; `adsComplete`).
  The key events numbers count the client's main result (`lib/main-result.ts`, from the Onboarding page) and are
  named for it on the page and in the CSV (`words` in the responses: "Purchases", "Cost / donation"; "Key events" for
  the lead types).
  Badges: Built here, Google Ads, No sessions yet, No GA4 sessions (spend without GA4 sessions: check auto-tagging and
  the GA4 link). Without GA4 the built campaigns and their spend still list. Notices for Google Ads data still
  syncing, starting after the first day or complete only up to a day before the last (`adsCoverage`; the spend tile
  says how far it goes), failing or in other currencies. Export (CSV) writes the rows shown.
- A campaign opens a side sheet: its numbers, a Day / Week / Month / Quarter chart (sessions, engaged sessions, key
  events or Google Ads spend), UTM Content and links (GA4 sessions per utm_content, with the links built here for the
  campaign: copy, Open in Content, Open in Bulk Builder for analyst+; a built link with no sessions yet still shows),
  Source / medium, Landing pages and its Google Ads campaigns (Open in the Google Ads tab).
