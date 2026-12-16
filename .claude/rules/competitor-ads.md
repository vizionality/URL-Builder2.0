---
paths:
  - "src/lib/competitor-ads.ts"
  - "src/lib/competitors-store.ts"
  - "src/lib/searchapi.ts"
  - "src/components/competitor-ads/**"
  - "src/app/**/competitor-ads/**"
  - "src/app/api/competitors/**"
---

### Competitor Ads (/competitor-ads)
- Page `/c/<slug>/competitor-ads` (sidebar, Plan and build, every role; `/competitor-ads` redirects to the client;
  `components/competitor-ads/CompetitorAds.tsx`): the competitors a team follows for a client and the ads each one
  runs now, from the public Meta Ad Library and Google Ads Transparency Center, read through SearchApi
  (`lib/searchapi.ts`, `SEARCHAPI_API_KEY`, sent as a Bearer header in a JSON POST, 25-second timeout; errors become
  plain messages, `searchApiMessage`). SearchApi gets only the competitor's page ID, advertiser ID, website or the
  name typed in a search, and, for suggestions, the searches and area the team sends (see below). Checks never call it: tests use shaped fixtures.
- Data (migration `20261223_competitors.sql`, RLS-no-policies, only `lib/competitors-store.ts` queries it):
  `competitors` per owner + client (up to 20): the name, a Facebook page (id, name) and/or a Google advertiser ID or
  website, and the last refresh's ads (compact `CompetitorAd` list, at most 300) with when and any error. Until the
  migration runs, the page says to run it.
- `GET /api/competitors` (any team member, not share links; never a SearchApi request): the list with each one's
  summary. `POST /api/competitors` (JSON only, analyst+): `add` (name plus a valid page ID, advertiser ID `AR...` or
  domain, `cleanDomain`), `remove`, `refresh` (6 a minute per person): Meta ads by page ID, active, all countries, up
  to 3 pages; Google creatives by advertiser ID (or domain) shown in the last 30 days, up to 100. A library that
  fails keeps its ads from the last refresh; when every one fails the list stays as it was, with the error. Activity
  `clients.competitor_added` / `clients.competitor_removed`. `GET /api/competitors/search?kind=meta|google&q=`
  (analyst+, 20 a minute): pages from `meta_ad_library_page_search`, advertisers and websites from
  `google_ads_transparency_center_advertiser_search`, to pick when adding.
- Weekly watch (migration `20261225_competitor_watch.sql`, RLS-no-policies, only `lib/competitors-store.ts` queries
  it; until it runs the switch says to run it, and refreshes still save): admins turn it on per client with "Watch
  these competitors weekly" (`POST /api/competitors` action `watch`, `competitor_watch` row per client, activity
  `clients.competitor_watch_on` / `_off`). Vercel Cron calls `/api/cron/competitors` daily at 11:00 UTC (before the
  daily email) with `CRON_SECRET`: every watched client's competitors last read 6.5 days ago or more, oldest first,
  are read again (`refreshCompetitor` in `lib/competitor-refresh.ts`, shared with Refresh) until 30 seconds in; the
  rest wait a day. Every read (Refresh or the watch) keeps the ads that are new since the read before
  (`newLaunches`: not in it, and started no earlier than 2 days before it; none on a first read) in
  `competitors.new_ads` / `new_ads_on` (`saveNewAds`, skipped before the migration). `runAnomalyChecks` turns reads
  of the last 7 days with launches into one info alert per competitor and read (`launchAnomalies` in
  `lib/competitor-alerts.ts`, kind `competitor_new_ads`, source and platform `competitors`, ackable, linking to the
  page), so the Anomalies tab and the daily email list them like other alerts.
- `lib/competitor-ads.ts` (pure, unit-tested): `metaAd` / `googleAd` keep id, first and last shown dates, days,
  active, format, placements, text, headline, button, landing page, image and the library link (web addresses only);
  `mergeAds`, `isLongRunning` (active 90+ days: a sign it works, as the libraries show no spend or results),
  `isNew` (first shown in the last 14 days), `summarize` (counts, formats, what they don't run: Meta placements and
  formats, Google formats, a library with no ads) and `adsCsv`. The page: competitor chips, Add (search both
  libraries or type a website), Refresh and Remove (analysts and up), scorecards, what they don't run, filters
  (library, long-running, new), sort (longest running, newest) and ad cards with the image, days and links;
  Export (CSV) writes the ads shown.
- Suggest competitors (in Add; `lib/competitor-suggest.ts`, pure, unit-tested; `/api/competitors/suggest`, analyst+):
  GET (6 a minute, no SearchApi request) lists up to 5 searches: the client's top non-brand Google Ads search terms
  of the last 30 days (`seedPhrases`: clicks plus 5 per conversion, two words or more first, `brandWords` from the
  client's name and domain), or without any, one Claude call (effort low, the shared AI budget, ai_usage feature
  `competitor_phrases`; `PHRASES_SYSTEM`, `phrasesAnswer`) with the client's name, domain, sector and its homepage's
  title and description (`pageSummary`, read in one pass; fetched over https from the client's own domain, 6
  seconds, 300 KB). The team edits them and adds an optional area. POST (JSON only, 4 a minute) runs each search,
  up to 5, on Google through SearchApi (engine `google`, `optimization_strategy=ads`, `location` = the area) and
  ranks the advertisers in `ads[]` by how many searches they showed on (`advertisersFrom`; the client's own site and
  followed websites left out). Use fills the name and website. Ticking several (up to 10, Select all) and Add
  selected sends `add_many` (`POST /api/competitors`: each by name and website only, Google ads; already followed
  websites skipped, the 20 cap kept, one activity entry each), then the page refreshes them one at a time and stops
  at the first problem (such as the refresh limit), saying how many are left. "Use areas from my campaigns" (`GET
  /api/competitors/areas`, analyst+, 4 a minute) reads, for up to 3 linked accounts, the places enabled campaigns
  target (`readCampaignAreas` in `lib/google-ads.ts`: two SELECT-only reads, call kind `audit`, interactive budget;
  `AREAS_QUERY`, `areaTargets`, `geoNamesQuery`, `campaignAreas`: location targets only, by Google's canonical
  name, which SearchApi takes as `location`; countries last) as chips that fill the area. The privacy policy says the
  searches and area go to SearchApi (the panel no longer says it, at the owner's request). Not yet: TikTok and LinkedIn, Google ad images, a Google Sheets export.
