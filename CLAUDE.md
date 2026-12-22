# Project: UTM Builder Dashboard

## Goal
An agency dashboard for building, standardizing and tracking UTM campaign URLs, with real reporting from GA4, Search
Console and Google Ads, AI help (Ask AI, Content drafts, campaign name suggestions) and a public marketing site.
`README.md` covers setup; this file is the spec.

## How we work
Standing rules from the owner, for every session:
- Changes go on a new branch, never straight to main. Show the diff and wait for an OK before committing. Open a pull
  request only when asked, and merge only when told.
- Never print, log or commit secrets (API keys, client secrets, access and refresh tokens, the BigQuery key JSON). Read
  them only from environment variables or the database; keys go into Vercel or Supabase settings, never into chat.
- Database: always give the owner the SQL to copy, and run SQL on the production database only with their OK
  (read-only checks in a review they asked for are fine; say what was read). Never delete auth users without approval.
- Google Ads: never create or change anything in a client's account, except two writes, each after a person clicks
  and confirms: Pause and Undo on the Search Terms page (a negative keyword), and Fix on the Campaign Audit
  (admins: a campaign's location option to Presence, or a missing tracking template to the client's expected one).
- Never email clients. Local and browser checks never reach Google, Meta or Anthropic: mock them.
- Keep people's email addresses and personal details out of requests to outside services, commits and docs.
- Writing: no em or en dashes, in chat too. Plain words: what changed, what it means for the owner, what's next. On
  GitHub, `@` mentions only inside backticks, and no model names in commits or pull requests.
- Ignore sign-in notices from the MailerLite connector, and don't bring it up.
- No multi-agent reviews or workflows unless the owner asks: they cost the most credits.
- Open items and parked plans are in `docs/backlog.md`: check it when picking up work, and update it when something is
  done or parked.

## Shared layout (match the mockups)
- Left sidebar: green logo block "VizionIQ" (the letter V), no subtitle. The app, the marketing site, the blog and the
  daily email all say VizionIQ (`SITE_NAME`).
- The app's AI is called VizionIQ in everything people see (buttons, messages, the Activity log, exports); never name
  the model. The privacy policy says "VizionIQ's AI, which runs on an AI model made by Anthropic". Code and specs may
  still say Claude.
  Nav items with lucide-react icons (`lib/nav.ts`) in sections (`NAV_SECTIONS`, `navSections`; unit-tested), in
  order: under small headings, Reporting (Dashboard, Audiences, Reports, Donations and Form submissions only for nonprofits, Signals,
  Screener), Plan
  and build (UTM Builder, Campaign Plans, Content, Media Library, Impact Test, Competitor Ads) and Paid ads (Search Terms, Ad Grants
  Health only for a client whose Onboarding types include Nonprofit, `onlyFor`, Campaign Audit; Search Terms and
  Campaign Audit have Google Ads / Meta tabs, `components/PlatformTabs.tsx`); then, each under the same grey line as the profile, Onboarding, Activity, Team, Clients; then
  Integrations. Items below a person's role are hidden, and so is a section left empty. The sidebar is the window's
  height and stays put while the page scrolls; its items scroll on their own when the window is short. Active item highlighted light green, also on the pages an item
  stands for (`activeOn`, `isNavActive`; unit-tested): the UTM Builder on each of its tabs.
- Top header per page: title + subtitle left; Export and Save buttons right where the page has them (Save = green
  primary). A page with several views has a row of tabs under the header (`components/PageTabs.tsx`): the
  dashboard's pages and the UTM Builder's tabs.
- Light theme, rounded cards, soft borders, subtle shadows, green accent. Mobile-friendly. Dark mode for the signed-in
  app only (Light, Dark or Match my device, the default, kept in the browser: `lib/theme.ts`, `ThemeSync` in the app
  layout with an inline script so it never flashes, `ThemeToggle` in the sidebar, the phone menu and Account): the
  gray scale flips through Tailwind's color variables and the tints are overridden per class in `globals.css`, at
  Tailwind's weight so hover classes still win; screen only, so printing is light; the marketing site, portal,
  review and key request links stay light; `.light-island` keeps a light look inside (the social post previews).

## Pages
Builder and report pages are per client, under `/c/<slug>/` (see Clients); the paths below are relative to it.

Each feature's full spec is in `.claude/rules/`, one file per area, which Claude Code loads when that area's code is
read or edited (each file's `paths` list says which). Read the file before changing a feature it covers, and keep it
true to the code in the same change, as this file was:
- `builder.md`: UTM Builder (/app) and its tabs: Bulk Builder (/bulk, projects, saving, Import, Social posts, Share),
  Campaign Creator (/campaigns, AI initiative suggestions) and UTM Options (/options).
- `campaign-plans.md`: Campaign Plans (/campaign-plans): plans, Claude, client review links, Launch, Results.
- `content.md`: Content (/content): brand voice, Claude's drafts, approval, posted results.
- `dashboard.md`: Dashboard (/dashboard) and its tabs: the GA4 report, layouts, Ask AI, AI Overview, Bot Detection and
  the bot filter, Attribution, the Google Ads tab, SEO, Social Media, custom pages, key event suggestions.
- `google-ads.md`: Google Ads (sync, read-only except Pause / Undo and the audit's Fix), the Search Terms page (/search-terms), Ad Grants
  Health (/ad-grants, structure checks, checklist, alerts) and Campaign Audit (/campaign-audit).
- `media.md`: Media Library (/media) and Impact Test (/impact-test).
- `competitor-ads.md`: Competitor Ads (/competitor-ads): competitors' public ads through SearchApi.
- `audiences.md`: Audiences (/audiences): GA4 audiences, Google Ads audience results, suggestions.
- `goals.md`: Monthly goals (Clients page and dashboard).
- `reports.md`: Reports (/reports): the monthly report, Claude's summary, print, the portal's monthly reports.
- `onboarding.md`: Onboarding page (/onboarding) and Integrations (/integrations, Google OAuth).
- `clients.md`: Clients (agency mode), the client portal, plans and the free trial, team members and roles.
- `auth.md`: Auth (sign-in, welcome step, proxy, headers) and the Account page.
- `billing.md`: Billing (/account/billing): Stripe subscriptions, Checkout, the Customer Portal, the webhook and what
  a paused account can do.
- `activity.md`: Activity log (/activity).
- `notifications.md`: Notifications (the daily email).
- `signals.md`: Signals, the Anomalies tab and Screener.
- `donations.md`: Donations (/donations, nonprofit clients): Givebutter, Donorbox, Bloomerang, CSV imports, donor codes.
- `form-submissions.md`: Form submissions (/form-submissions, nonprofit clients): Engaging Networks, EveryAction, Action Network and other CRMs.
- `marketing.md`: Marketing site, tags and the onboarding tour.

## Accounts, clients and roles (summary; details in `clients.md` and `auth.md`)
- Supabase Auth (email + password, Continue with Google); the proxy (`src/proxy.ts`) refreshes the session, protects
  the app and answers 403 to cross-site /api writes. Only same-app paths are followed after sign-in (`safeNextPath`).
- One account, many clients: client pages live under `/c/<slug>/`; browser calls go through `api()`
  (`lib/client-scope.ts`, adds `client=`), routes read it with `clientParam(request)`, and `getClientBySlug` /
  `listClients` hide clients a person can't see.
- Everything is owned by the account's owner: every API route uses `getAppUser()` (`lib/team.ts`), whose `id` is the
  owner, with the role (admin / analyst / viewer) and allowed clients. Write routes call `forbidUnless(me, "analyst" |
  "admin")`; buttons that need a role stay hidden until it loads (`hasRole`, `lib/use-me.ts`).
- Changes worth recording go to the Activity log with `recordActivity` (`lib/activity-store.ts`, after the response).

## GA4 integration (real data)
- Reading GA4 uses the Google Analytics Data API over REST with the client's Google login (OAuth refresh
  token from `getGa4Connection`, exchanged by `getAccessToken`) and its numeric Property ID (NOT the
  Measurement ID, which only sends data). No service account and no GA4 client library.
- Every server GA4 report goes through `lib/ga4-api.ts` (`runReport`, or `runReportWithMeta` for the property's time
  zone, currency, row count and totals; `batchRunReports`, or `batchRunReportsWithMeta` for each report's row count:
  retries 429 and 503, `Ga4Error`, `ga4FailureMessage`, `detectKeyMetric`).
- /api/ga4/report: POST { startDate, endDate, reportType } for the client in `client=`, with the client's bot filter;
  reportType `utm-breakdown` (campaign, source and medium x sessions, for UTM Options' Import from GA4). Returns rows.
- No property connected -> a connect prompt, never sample data.

## Builder data (browser, synced per client)
- `useStoredState` keys (`lib/storage.ts`), stored as "<key>@<slug>" and synced to `client_data` (see Clients):
  - utmOptions { sources[], mediums[], campaigns[] }. Defaults:
    sources [google, facebook, newsletter, twitter]; mediums [cpc, banner, email, social];
    campaigns [spring_sale, product_launch, black_friday].
  - bulkProjects { projects: [{ id, name, rows: [{ id, baseUrl, source, medium, campaign, content?, generatedUrl,
    builtAt?, postedAt?, postUrl? }] }], activeProjectId }. `content` is the row's UTM Content and `builtAt` when its
    current link was made (older rows have neither; `rowContent` reads their UTM Content from the link). Social posts
    is the project with id `social-posts`, whose rows add `postedAt` (YYYY-MM-DD) and `postUrl`.
  - dashboardPages (custom dashboard page names) and impactTests (saved Impact Tests).
- `/api/client-data` takes only those four keys. The GA4 property comes from the server (`useGa4PropertyId` reads
  `/api/ga4/connection`), never from browser storage.

## URL assembly rules (must be correct)
- encodeURIComponent all values; if base already has a query, append with &;
  keep UTMs before any #fragment; trim whitespace; validate base is http(s).

## Env vars (Vercel; `.env.example` explains each)
- Public: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  NEXT_PUBLIC_SITE_URL (else VERCEL_PROJECT_PRODUCTION_URL, which Vercel sets), NEXT_PUBLIC_GTM_ID,
  NEXT_PUBLIC_META_PIXEL_ID.
- Server-only: SUPABASE_SERVICE_ROLE_KEY. GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (GOOGLE_OAUTH_REDIRECT_URI
  optional). BIGQUERY_SA_KEY (BIGQUERY_PROJECT_ID optional): attribution storage. ANTHROPIC_API_KEY: Campaign Creator
  AI, Ask AI, Content, report summaries and Campaign Plans. AI_MONTHLY_BUDGET_USD: optional, their shared spending
  cap per account per month (default 20); AI_TRIAL_BUDGET_USD: optional, the smaller cap for trial accounts (default 5). CRON_SECRET: Vercel sends it to cron routes (Google Ads nightly sync, the Meta Ads nightly sync,
  the donations sync, the competitor watch, the daily email). GOOGLE_ADS_DAILY_OPS: optional, the Cloud project's Google Ads operations a day (default 2880, Explorer).
  SEARCHAPI_API_KEY: Competitor Ads (competitors' public ads through SearchApi; without it no ads are read).
  META_APP_ID, META_APP_SECRET, META_CONFIG_ID (the Login for Business configuration), META_REDIRECT_URI and
  META_TOKEN_KEY (encrypts the stored Meta token): Meta Ads, read-only. DONATIONS_KEY (32 bytes in base64): encrypts
  donation platforms' and CRMs' API keys and keys the donor and supporter codes.
  RESEND_API_KEY and EMAIL_FROM (e.g. `VizionIQ <digest@yourdomain.com>`, on a domain verified in Resend): the daily
  email; without both, nothing is sent.
  STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_ESSENTIALS_MONTHLY, STRIPE_PRICE_ESSENTIALS_YEARLY,
  STRIPE_PRICE_PRO_MONTHLY and STRIPE_PRICE_PRO_YEARLY (STRIPE_TRIAL_DAYS and STRIPE_PORTAL_CONFIGURATION optional):
  billing (see `billing.md`); without the secret key, billing is off and nothing is gated.

## Rules
- Next.js App Router, Tailwind, recharts; Google APIs over REST. Keep other deps light;
  custom table, no heavy grid libs. One-click copy everywhere.
- Save persists the page's data (browser storage, synced per client); Export downloads relevant data as CSV.
- Any metric not from the app's own data must come from GA4 (or Search Console / Google Ads) when connected, or be
  clearly labeled sample data when not. Never present fake numbers as real.
- No em or en dashes in the app, its copy or its docs: a colon, comma, parentheses or "to" instead
  (`test/no-dashes.test.ts` checks src, docs, README.md, CLAUDE.md, `.claude/rules` and .env.example; place names in `src/data` are
  exempt).
- One shared copy of each helper: calendar dates (`lib/dates.ts`: `isIsoDate`, `dateParam`, `addDays`, `daysBetween`,
  `weekdayOf`, `todayUtc`, `todayIn`; in the browser `localToday` and `formatWhen`), money (`formatMoney` in
  `lib/google-ads-report.ts`, with a "text" style for sentences), copy to clipboard (`copyText`, `lib/clipboard.ts`,
  which falls back to a prompt), Escape to close (`lib/use-escape.ts`), JSON-only requests (`isJsonRequest`,
  `lib/request-guard.ts`; 415 otherwise), the utm_content rule (`UTM_CONTENT_RE` / `cleanUtmContent`, `lib/utm.ts`),
  the punctuation after a link found in text (`trimLinkEnd`, `lib/utm.ts`),
  reading a streamed JSON lines response in the browser (`readJsonLines`, `lib/ndjson.ts`), naming the PDF a page
  prints to (`usePrintTitle`, `lib/use-print-title.ts`), checking a cron route's CRON_SECRET (`cronAuthorized`,
  `lib/cron-auth.ts`), sending an email (`sendEmail`, `lib/email.ts`), showing what depends on the browser's clock or
  time zone only once hydrated (`useInBrowser`, `lib/use-in-browser.ts`), the sidebar's shared counts of what needs
  someone (`attentionStore`, `lib/use-attention.ts`) and server reads that can match more rows than Supabase returns
  at once (1,000) or more ids than fit in a request's address (`allRows` and `paged` read a page at a time by id,
  `chunked` splits id lists 100 at a time: `lib/db-paging.ts`).
- Text someone pastes, uploads or imports is read in one pass: no pattern that goes back over a long run again and
  again (a run then `$`, as in /[.,)]+$/, or a tag search that can run past the next "<", as in /<a[^>]*?>/); a loop
  or a pattern that stops at the next "<" instead. Tests time such crafted input (`test/bulk-import.test.ts`,
  `test/docx-text.test.ts`).
- Rate limits: `rateLimit` (`lib/rate-limit.ts`, in memory per server instance, best effort) drops its own expired
  windows once a minute and refuses keys over 256 characters without storing them (`MAX_KEY_CHARS`); routes only call
  `rateLimit`, and public routes check a token's shape before it goes into a key.
- JSX text: the compiler (SWC) drops the space at the start of text that follows an element or {expression} on the
  same line when the text runs onto another line and contains an entity such as &apos;. Put {" "} before such text
  (`test/jsx-text-spaces.test.ts` fails on it).
- Cards (`components/Card.tsx`) fit their content: no h-full on Card, which stretches every card in a page's main to the
  page's height. A row whose cards share the tallest one's height stretches them itself: a grid stretches its own
  cells, and a dashboard cell (`SortableWidget`) or a wrapped grid item sets h-full on the `[data-card]` inside. A
  chart that should grow with its card passes `fill` (the content becomes a flex column) and sits in a `flex-1` box.
- Privacy policy (`app/privacy/page.tsx`) stays true to the code: what the app collects, each Google permission and
  the one thing `analytics.edit` and `adwords` may change, what's stored and for how long, and where data goes
  (providers, Anthropic, Resend, tags). A change that adds any of these updates the policy in the same PR, and a new
  use of Google data needs users told and asked first. Google's verification checks the policy against the app
  (`docs/google-verification.md`).
