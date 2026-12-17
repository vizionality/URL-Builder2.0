---
paths:
  - "src/components/dashboard/**"
  - "src/lib/dashboard-*.ts"
  - "src/lib/chart-widgets.ts"
  - "src/lib/extra-widgets.ts"
  - "src/lib/report.ts"
  - "src/lib/multi-select.ts"
  - "src/lib/ga4-filters.ts"
  - "src/lib/explain*.ts"
  - "src/lib/ask-question.ts"
  - "src/lib/ai-answers-store.ts"
  - "src/lib/ai-budget.ts"
  - "src/lib/bot-*.ts"
  - "src/lib/key-event-suggestions.ts"
  - "src/lib/attribution.ts"
  - "src/lib/tracker-script.ts"
  - "src/lib/bigquery.ts"
  - "src/lib/gsc*.ts"
  - "src/lib/social-report.ts"
  - "src/app/**/dashboard/**"
  - "src/app/api/ga4/**"
  - "src/app/api/ai/**"
  - "src/app/api/dashboard/**"
  - "src/app/api/bot-filter/**"
  - "src/app/api/attribution/**"
  - "src/app/api/collect/**"
  - "src/app/api/gsc/**"
  - "src/app/api/social/**"
  - "src/app/t.js/**"
---
<!-- Spec for Dashboard (GA4 report, its tabs, Ask AI, bot detection, attribution, SEO, social), moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Dashboard (/dashboard)
- A GA4 report modeled on the Hearthside Looker Studio dashboard. Header: session medium
  and session campaign dropdowns plus a Looker-style date picker (presets with This/Last submenus, Include today, Start/End calendars; default This year to date).
- Tiles: seven summary scorecards (Views, Total users, New users, Sessions, Engagement rate,
  Avg session duration, Generate Lead) with %Δ vs the previous period; Total Users Overview
  (monthly, this year vs previous year; metric dropdown: total/new/returning users, sessions,
  engaged sessions); Channel Group pie; Top States bar; US Geo Map (metric dropdowns on the pie,
  on Top States shared with the map and its city view, and on Top Traffic Sources: total/new
  users, sessions, engaged sessions, key events; Top Traffic Sources omits key events)
  choropleth (react-simple-maps + us-atlas, bundled, no runtime fetch); Top Traffic Sources,
  Landing Pages, and Conversions (by default as separate 50/50 table and trend cards, `<section>.table` /
  `<section>.trend`; the combined full-width card stays in the catalog), each a paginated table plus a trend with a Day/Week/Month/Quarter
  grain (rolled up in the browser; total users is bucketed by GA4 since users can't be summed).
  Table headings sort (`SortHeader`, `lib/table-sort.ts`, unit-tested): numbers highest first, text A to Z, a second
  click flips it, missing values last, back to page one; also on the catalog's table cards. Chart cards (trends, time
  charts, pies) fill their card (`Card fill`) when a taller card in the row stretches it.
- Ecommerce summary: six scorecards in their own row titled "Ecommerce summary" (`group: "ecommerce"` in the
  catalog, under Conversions; `groupOf`, `GROUP_TITLES`; `layoutBlocks` and `packRows` keep one row per group, so they
  never join the Summary row): View item (`sc.itemViews`, GA4 `itemViewEvents`), Add to cart (`sc.addToCarts`,
  `addToCarts`), Begin checkout (`sc.checkouts`, `checkouts`), Purchase (`sc.purchases`, `ecommercePurchases`) and
  Purchase conversion rate (`sc.purchaseRate`: purchases per session), then Add to cart rate (`sc.addToCartRate`:
  add to carts per session), each with its change, served with the other
  extra scorecards by `/api/ga4/widgets`. Like the Summary's they drag, resize and have Ask AI (metrics `itemViews`,
  `addToCarts`, `checkouts`, `purchases`, `purchaseRate`, `addToCartRate` in `lib/explain.ts`; typed questions name them too). For a
  client whose Onboarding types include E-commerce, the default layout of the Google Analytics and AI Overview pages
  puts them right under the Summary and leaves out the Generate Lead scorecard (`defaultLayoutFor(page, { ecommerce
  })`, `ECOMMERCE_SCORECARDS`, `ecommerce` on `GET /api/clients`); a layout already saved keeps what it has (add them
  from Customize, or Reset to default).
- Monthly goals card (widget `goals`, after the scorecards in the Google Analytics page's default layout, not AI
  Overview's): the client's goals for a month and their pacing, with its own month picker (see Monthly goals). Not on
  share links, no Ask AI.
- Data: `/api/ga4/overview` (scorecards, monthly, channel, states, geo, filter options) and
  `/api/ga4/breakdowns` (sources, pages, conversions). Per-user OAuth, computed on read.
  Pure formatters live in `lib/report.ts` (unit-tested).
- Filters: search-and-select multi-selects (medium, channel: the session default channel group, campaign, source, page path)
  plus cross-filters set by clicking a chart (source/medium cells, landing page, channel slice, which ticks the
  channel group dropdown, Top States bar), shown as removable chips. Shared parsing in `lib/ga4-filters.ts`.
  The dropdown lists load with the report once per date range (`options=1`). A selected value a list doesn't
  have (set by clicking a chart, or not among the top values) stays listed and ticked, so opening and closing
  the dropdown keeps it (`lib/multi-select.ts`, unit-tested).
  Clicking a Geo Map state zooms in to a city heat map plus a ranked list (`/api/ga4/cities`).
  City coordinates come from `src/data/us-cities.json` and `src/data/ca-cities.json` (GeoNames,
  CC BY 4.0), server-side only. The World map's North America view shades US states and Canadian
  provinces (`src/data/canada-provinces.json`, Natural Earth, public domain) and drills into one for
  a city heat map (`/api/ga4/cities?country=`).
- Customizable layout: a "Customize" right sidebar lists the widget catalog (`lib/dashboard-widgets.ts`,
  unit-tested) with search, add/remove and Reset to default. The ordered widget ids save per user +
  property in `dashboard_layouts` (migration `20260925_dashboard_layouts.sql`, RLS-no-policies) via
  `GET/PUT/DELETE /api/dashboard/layout`. A layout that fails to load (the GET answers 503 on anything but a
  missing table) shows the default with a Try again notice and editing off, so no edit saves over the saved
  layout. The overview and breakdowns routes take `parts` so hidden
  widgets cost no GA4 requests. Drag and drop (@dnd-kit): grip handles reorder widgets, catalog items
  drag onto the dashboard, and widgets drag back to the sidebar to remove (`applyDrop`, unit-tested).
  Widths: a 12-column row; drag a widget's right edge to resize (25/33/50/75/100%, arrow keys too).
  Saved as "id|span" entries in the same `widgets` array. A non-full widget dropped on a full-width
  one pairs them 50/50 (`dropWithSpans`). All scorecards share one Summary row.
  Shrinking a widget leaves an empty slot ("gap:<n>|span", dashed "drag a widget here" box) instead of
  pulling the next widget up (`resizeWithGap`); dropping a widget on a slot fills it at its width.
  `normalizeLayout` keeps rows explicit after every change: unused row width is a slot, neighbouring
  slots merge, slot-only rows disappear. Moving a widget to another row or removing it leaves a slot.
  Any card fits anywhere: a scorecard dropped in a slot or beside a widget stands on its own (it gets a
  width, `inSummary` false); dropped on a Summary scorecard or added with Add, it joins the Summary row.
  Chart types: the Customize panel has a chart-type picker (number, line, area, bar, donut, pie, map,
  stacked area, horizontal bar, table). Picking one lists every card in that chart: metrics as numbers
  or over time, breakdowns (channel, source, device, country, ...) as donut/pie/bars/table, and US /
  world maps. Generated in `lib/chart-widgets.ts` (ids `c.<chart>.<subject>`, unit-tested), fetched via
  `/api/ga4/widgets` (request id `id~metric` for cards with a metric dropdown, `id@week` etc. for a time
  chart's grain, bucketed by GA4 date ranges so users and rates stay correct). World shapes: world-atlas.
  Undo/redo (buttons, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z) covers the last 50 layout changes this visit.
  Version history: `dashboard_layout_versions` (migration `20260926_dashboard_layout_versions.sql`,
  RLS-no-policies) snapshots each save, grouping edits within 10 minutes into one version and keeping
  the newest 30 per user + property. `GET /api/dashboard/layout/versions` lists them; the Customize
  panel's History tab restores one (a restore is saved as its own version and can be undone).
  Extra GA4 widgets (off by default): bounce rate, views per session, engaged sessions, event count,
  key events scorecards; device, new vs returning, browsers, countries, cities, sessions by hour;
  Top Pages and Campaigns tables. Specs in `lib/extra-widgets.ts` (unit-tested), served by
  `GET /api/ga4/widgets?ids=` (one report each, batched, only for widgets on the layout).
- No property connected -> a connect-GA4 prompt, not sample data.
- Pages: tabs under the header (`components/dashboard/DashboardTabs.tsx`): Google Analytics (/dashboard), AI
  Overview, Bot Detection, Attribution, Google Ads, Meta Ads, SEO Dashboard, Social Media, and a More menu for custom pages
  (/dashboard/p/[id]; names in the browser data key `dashboardPages`, synced per client like the other builder data;
  up to 20 per client; ids, keys and list changes in `lib/dashboard-pages.ts`, unit-tested). Analysts create, rename
  and delete them there (delete asks first). Each custom page is a Google Analytics page with cards of its own
  (`GaDashboard customPage`): it starts empty, with Add widgets and Copy the Google Analytics page (its cards and
  widths), and has the same catalog, Customize, drag, undo and History. Its layout saves under "client:<slug>:p:<id>"
  (`?page=p:<id>` on the layout and versions routes). A PUT needs the page in the client's saved list (404 `no_page`
  otherwise; the browser tries again 3 times, 1.5 seconds apart, as a new page's name may still be saving), and
  deleting a page deletes its layout and history. A page that isn't in the list says so, with a link back. Share links
  read only the Google Analytics page.
- Social Media (/dashboard/social, `components/dashboard/SocialReport.tsx`; pure helpers in `lib/social-report.ts`,
  unit-tested): `GET /api/social/report` (any team member, not share links; up to 3 years; computed on read, never
  stored) reads GA4 with the client's bot filter: the sessions GA4 files under its Organic Social and Paid Social
  channel groups (it may count YouTube as Organic Video, which isn't included), against the previous period, by
  network (`networkOf` groups session sources such as linkedin.com, lnkd.in, fb, ig and t.co; each network keeps its
  color) and landing page. Then the posts that went out: Content's posted drafts and the Bulk Builder's Social posts
  rows with a Posted date (`client_data`, read on the server by `lib/client-data-store.ts`, as Ask AI does), each with
  GA4 sessions, engaged sessions and key events by its utm_content from the day before it went out to today (the
  newest 250 with a tagged link). The browser puts each post on its own calendar. Page: scorecards (social sessions,
  engagement rate, key events, new users, share of all sessions, posts published) with the change vs the previous
  period, a bar chart stacked by network (sessions, engaged sessions or key events; Day / Week / Month / Quarter) with
  a diamond where posts went out, Networks and Top landing pages tables, and the posts (sort by sessions or key
  events; View post, Open in Content or in Social posts). Export (CSV) writes the posts. Without GA4 the posts still
  list. GA4 returns up to 100,000 rows a report: when the day by day report or the posts' results have more (its row
  count, `batchRunReportsWithMeta`), a notice says what leaves days out and to pick a shorter range (`cutNotice`).
- Meta Ads (/dashboard/meta, after Google Ads; `components/dashboard/MetaAdsReport.tsx`): `GET /api/meta/report`
  (any team member, not share links) reads the synced `meta_ads_campaign_daily` rows only (never Meta; 1,000 at a
  time, up to 100,000), for one ad account or every linked account in one currency (`pickScope`, default: the
  currency most accounts use). Scorecards with %Δ vs the previous period: spend, impressions, link clicks, link CTR,
  cost per link click, then CPM, leads and cost per lead, or, when the range or the one before has purchases, leads,
  purchases and ROAS (`metaScorecards`); a Day/Week/Month/Quarter trend with a metric picker; a sortable campaigns
  table (objective as Meta's goal: Leads, Sales, Traffic, ...) and Export (campaigns CSV). CTR and CPC use link
  clicks, as Ads Manager's link CTR and cost per link click do. Data starts at an account's first synced day; days
  before it are left out and a previous period that reaches before it isn't compared. Sums, ratios, buckets,
  sorting and formats live in `lib/meta-report.ts` (unit-tested). Ask AI: a sparkle button on each scorecard and
  beside the trend's metric picker opens a panel (`components/dashboard/MetaAskAi.tsx`: right side, a sheet on
  phones, Esc or a click outside closes it) for that metric and the tab's dates, account and currency, with three
  suggested questions (`metaSuggestions`) and a box to type one. `POST /api/ai/meta` (JSON only, any team member,
  not share links, 10 a minute, the shared AI budget, ai_usage feature `meta_explain`; never a Meta request) gathers
  the synced numbers (`metaExplainText`, `lib/meta-explain.ts`, pure, unit-tested: totals against the same number of
  days before, up to 31 days, the 8 campaigns that moved most, counts by their own change and ratios by spend, and
  the 6 placements, ages and regions that moved most when the breakdowns reach back that far) and sends them in
  `<meta_data>` with `META_SYSTEM_PROMPT` to Claude (effort low, server-side fallbacks), streaming JSON lines:
  `text` pieces, then `done` (the answer, the numbers for the "Numbers from Meta" fold, and for admins its cost and
  the month's spend) or `error`. A typed question carries the chat's last answer. Answers aren't saved: closing the
  panel ends the chat.
- SEO Dashboard (/dashboard/seo): Google Search Console via the same Google OAuth connection (scope
  webmasters.readonly; older connections reconnect once). Each client's site is picked on Integrations and saved in
  `clients.gsc_site_url`. `GET /api/gsc/sites`, `POST /api/gsc/site`,
  `GET /api/gsc/report` (totals + previous period, daily, queries, pages, countries, devices). Pure helpers
  in `lib/gsc-report.ts` (unit-tested), API calls in `lib/gsc.ts`.

- Who ranks for your searches (SEO tab, below the report, only for clients whose Onboarding sector is Home services,
  `homeServices` on the client list; not on share links; `components/dashboard/SeoCompetitors.tsx`): `GET
  /api/seo/competitors` (any team member; never a SearchApi request) reads the last refresh from `search_snapshots`
  (kind `seo_competitors`, migration `20261224_search_snapshots.sql`, RLS-no-policies, only
  `lib/search-snapshots-store.ts` queries it; until it runs, the card says to run it). `POST` (JSON only, analyst+,
  3 a minute) takes the top 5 non-brand Search Console queries of the 28 days ending 2 days ago (`topQueries`, by
  clicks then impressions, `brandWords`) and searches each on Google through SearchApi (engine `google`, `location`
  = the optional area, which "Use areas from my campaigns" can fill) and keeps each query's first 10 organic results
  (`rankingFor`, with where the client's own site shows). The card: the sites that show on the most searches
  (`rivals`: searches, best and average spot) and each query's top 5 with the client's spot and Search Console's
  average position. `lib/seo-competitors.ts` is pure and unit-tested. The privacy policy says what goes to SearchApi.
- Your place on Google Maps (SEO tab, under the card above, same clients; `components/dashboard/LocalRankings.tsx`):
  `GET /api/seo/local` reads `search_snapshots` kind `local_rankings`; `POST` (JSON only, analyst+, 3 a minute, an
  area required) searches the same top 5 queries on Google Maps through SearchApi (engine `google_maps`, the area
  in the search, `mapsQuery`) and keeps each one's first 20 places (`localRanking`: the client found by website,
  else by every word of its name; rating, reviews; top 5 kept) with `localSummary` (found on how many, best spot,
  rating and reviews). `lib/local-rankings.ts` is pure and unit-tested. The monthly report shows the latest read.
  The search (`mapsQuery`): "near me" and the like are taken out, and the area is added unless the search already
  names a place (`namesPlace`: it ends in a state's code, or has a word of the area in it). Your listing (analyst+;
  `/api/seo/local/listing`: GET finds candidates by name and the area on Maps, one SearchApi search, 6 a minute;
  POST saves the one picked as `search_snapshots` kind `local_listing`, migration `20261226_local_listing.sql`, or
  clears it): once picked, every read matches the client by Google's place ID (`listingFrom`, `cleanListing`),
  else by website or every word of its name. How to move up (`moveUpAdvice`, only what the read's numbers back,
  linked to Google's local ranking help, `LOCAL_GUIDE`): pick your listing; not in the first 20 anywhere (a profile
  checklist); reviews (the median of the top 3 where the client isn't in the top 3, when it has under 60% of it);
  rating (0.2 or more under their median); category (the type 3+ of the businesses above it share that its listing
  lacks); distance (10+ miles from those businesses' average location, with its best search); and service words
  (repair, replacement, installation and the like in searches where it isn't in the top 3, and not in any where it is).
- Key event suggestions: when Conversions is empty, the card lists the property's own events that look like
  conversions (`lib/key-event-suggestions.ts`, unit-tested rules) with a "Mark as key event" button.
  `GET /api/ga4/key-events` (events + suggestions), `POST` creates the key event via the Admin API (needs Editor
  access on the property and the analytics.edit scope). Connecting Google doesn't ask for analytics.edit: it's asked
  for alone, incrementally, the first time someone marks a key event. Without it the POST answers 403 `needs_edit`
  (with the login's address) and the card offers admins Allow in Google (`/api/ga4/oauth/start?edit=1&next=<this
  dashboard page>`, the client's GA4 login as `login_hint`; others are told an admin can). The callback saves the
  new token only for that login and only with the scope, then returns to the page with `?ga4=edit_allowed` (or
  `edit_missing`, `edit_other_login`, `edit_error`), which the card shows once and takes out of the address; the
  person clicks Mark again (nothing is marked from the address).
- Ask AI: a sparkle button on each Google Analytics dashboard card (beside the drag handle; bottom right on
  scorecards) opens a chat bubble next to it (`components/dashboard/AskAiChat.tsx`: right of the button, else
  left, below or above; a sheet from the bottom on phones; grows with the messages; Esc, a click outside or the
  button again closes it) about that card's metric (`askMetricFor`; the card's own breakdown first, `focusFor`).
  The app does the digging, not the AI. `GET /api/ga4/explain?mode=periods` suggests periods from the card's daily
  series (spike / drop days against the same weekday, the 7 days that moved most, last 7 days, whole range), shown
  as suggested questions. `GET /api/ga4/explain` compares a period with its baseline (up to 7 days: the same days
  of the 3 weeks before, leaving out a week far from the others; longer: the period before), split by up to 12
  breakdowns, ranks what moved (rates split mix-aware so the parts add up), flags bot-like segments, and adds
  synced Google Ads totals, the social posts that went live around then (Content's posted drafts, Social posts rows
  by their Posted date) and the UTM links built in the Bulk Builder (rows' `builtAt`): from 2 weeks before the period
  to its end, the newest 5 of each, each link once (`linksAround`), with their UTM Content
  (each answer's free "Numbers from GA4" fold). Pure
  logic in `lib/explain.ts` (unit-tested), GA4 reads in `lib/explain-ga4.ts`.
  Typed questions name their own dates and metric ("in October", "last week", "Q3", "leads"), read by
  `lib/ask-question.ts` (no AI, unit-tested); otherwise the chat's last dates, else the dashboard's. A line above
  the input shows the dates it will use, with Change.
  Each question is one Claude call: `POST /api/ai/explain` (explain mode for a suggested question, or a typed
  question that follows on from the chat's last answer, `parentId`) sends just that compact summary
  (`aiDataText`, a few thousand tokens) to Claude (the route's `MODEL`, `@anthropic-ai/sdk`, server-side
  fallbacks on, effort low) and streams JSON lines back: `numbers`, `text` pieces, then `done` or `error`. The
  answer still finishes and saves if the chat closes (`after`). Claude gets until 8 seconds before the route's
  60-second limit (and isn't asked when gathering the numbers left less than 10 seconds); an answer stopped there is
  saved as cut, so its cost still counts (at the most it can have cost: `cutUsage`). Answers save per client in
  `ai_answers` (migrations `20261007_ai_answers.sql` and `20261008_ai_answers_card.sql` for the card, `widget_id`;
  RLS-no-policies, only `lib/ai-answers-store.ts` queries it); `GET /api/ai/explain?widget=` lists a card's chat
  (same filters) when it reopens. The same metric, dates, filters, bot rules, question and earlier answer reuse a
  saved answer at no cost (a period ending in the last 3 days is redone after 6 hours, as GA4 fills those days in).
  Monthly cap per account (`AI_MONTHLY_BUDGET_USD`, default $20, shared with Content, Campaign Creator's
  suggestions, report summaries and Campaign Plans through `lib/ai-budget.ts`) and
  10 asks a minute per person; admins see the month's spend in the bubble's header and each answer's cost; nobody
  else sees costs. Any signed-in team member (viewers too), never share links. No Search Console data yet.
- Ask AI for a chart: an empty slot (`GapSlot`) offers "or ask AI for a chart" to analysts and admins who can edit
  the layout (not when it's locked for them, not on share links). They describe a chart ("conversion rate on a line
  chart", up to 300 characters); `POST /api/ai/chart` (JSON only, analyst+, 10 a minute per person, the shared AI
  budget, ai_usage feature `dashboard_chart`) sends only that text and the dashboard's menu of chart types, metrics
  and breakdowns (`CHART_SYSTEM`, `lib/ai-chart.ts`, unit-tested) to Claude (effort low), never GA4 numbers. Claude
  answers with one JSON object (chart, metric, dimension, grain); `chartAnswer` checks it against the menu and
  returns a catalog card (`ChartPick`: id, title, the card's metric and grain), or the reason it can't with the
  closest card. The card fills the slot at its width with its metric and grain set; a card already on the dashboard
  isn't added twice, and a note from Claude shows above the cards until dismissed. Conversion rate is GA4's
  key event rate (`keyEventRate`, sessionKeyEventRate); the catalog also has the user key event rate, revenue and
  purchases. Filters and Google Ads metrics aren't offered yet.
- AI Overview (/dashboard/ai): the same GA4 report (`components/dashboard/GaDashboard.tsx`, `aiOnly`)
  limited to sessions from AI assistants: every request carries `ai=1`, which `lib/ga4-filters.ts` turns
  into a case-insensitive regex on sessionSource (`AI_SOURCE_PATTERNS`: chatgpt, openai, perplexity,
  gemini, copilot, claude.ai, deepseek, ...). Its layout saves separately (property key "<id>:ai",
  `?page=ai` on the layout routes). Search Console's API has no AI Overviews / AI Mode breakdown, so
  nothing from GSC is shown there.

- Bot Detection (/dashboard/bots, tab after AI Overview): `GET /api/ga4/bots` reports sessions, engaged
  sessions, engagement seconds and new/total users by country, city, source/medium, browser, screen
  resolution and landing page, plus a daily trend. `lib/bot-signals.ts` (unit-tested) scores each segment:
  engagement rate, seconds per session, new-user share, datacenter countries / cities, headless screen
  sizes, "(not set)" values; levels bot / suspicious / ok (min 5 sessions), and flags unengaged spike days.
  Page: scorecards (incl. bot sessions: likely-bot segments OR bot filter rules, counted once), sessions / engaged / bot sessions trend with spike bars, per-dimension tables (only flagged by
  default) with score and reasons, and remedies.
- Bot filter: per-client rules (`bot_filters`, migration `20261003_bot_filters.sql`; one dimension value
  each: country, city, source/medium, browser, screen size, landing page) plus `clients.bot_filter_enabled`.
  `applyBotFilter` (`lib/bot-filter.ts`) sets `PageFilters.exclude` in the overview, breakdowns, widgets and
  cities routes (and Signals / Screener), and `pageFilterExpr` adds a NOT (OR of inList) clause, so the dashboard, AI Overview, maps
  and the portal leave that traffic out. `?nobots=1` skips it ("Show raw traffic" chip on the dashboard).
  Managed on Bot Detection (which always shows raw traffic): "Add to bot filter" per row, "Add all likely
  bots" per table, a panel with the on/off switch, rules (remove) and manual add. `GET/POST/DELETE/PATCH
  /api/bot-filter` (changes need analyst); changes clear the browser report cache.

- Attribution (/dashboard/attribution tab; first-party, separate from GA4): a one-line GTM Custom HTML snippet
  `<script async src="<app>/t.js?k=KEY"></script>` per client (`clients.tracking_key`, extra
  `clients.conversion_events`; migration `20261004_attribution.sql`). `/t.js` (`lib/tracker-script.ts`,
  unit-tested in a fake browser) records a touch per visit whose source changes (UTMs, click ids, referrer;
  30-min idle), starting with every visitor's first touch, watches the dataLayer / gtag for `generate_lead`,
  `purchase` (value, currency, transaction id) and extras, waits for Google consent (analytics_storage) when
  consent mode is present (and stops sending once consent is withdrawn, or denied by a consent mode that loads
  later), and beacons to public `POST /api/collect`. Both public endpoints are rate-limited per IP (`/t.js` 300
  a minute, the collector 600, then 120 per key and IP), and the collector's tracking-key cache is capped. Touches and conversions
  stream into the app's own BigQuery (`lib/bigquery.ts`: REST + google-auth-library, service account in
  `BIGQUERY_SA_KEY`, project `BIGQUERY_PROJECT_ID`; dataset `attribution`, tables `touches` / `conversions`
  created on first use, day-partitioned on ts with a required partition filter, clustered by owner, client,
  visitor, 2-year partition expiry). Clients need no BigQuery of their own. `GET /api/attribution` runs two
  queries: per-conversion paths within a 7/30/60/90 day lookback (purchases deduped by transaction id),
  credited under six models (`lib/attribution.ts`, unit-tested), and first-touch acquisition (visitors whose
  first touch is in range, by channel, converted, days to convert). Setup at
  `/c/<slug>/integrations/attribution` (`/api/attribution/settings`: key, extra events, last-received status).
