---
paths:
  - "src/lib/clients.ts"
  - "src/lib/client-scope.ts"
  - "src/lib/client-redirect.ts"
  - "src/lib/plans.ts"
  - "src/lib/trial.ts"
  - "src/lib/tiers.ts"
  - "src/lib/tier-gate.ts"
  - "src/app/**/locked/**"
  - "src/lib/trial-syncs.ts"
  - "src/app/**/locked/**"
  - "src/lib/team.ts"
  - "src/lib/roles.ts"
  - "src/lib/use-me.ts"
  - "src/lib/portal.ts"
  - "src/lib/builder-account.ts"
  - "src/lib/site-match.ts"
  - "src/lib/client-health.ts"
  - "src/lib/google-accounts.ts"
  - "src/components/clients/**"
  - "src/components/team/**"
  - "src/components/portal/**"
  - "src/app/**/clients/**"
  - "src/app/**/team/**"
  - "src/app/**/portal/**"
  - "src/app/invite/**"
  - "src/app/api/clients/**"
  - "src/app/api/team/**"
  - "src/app/api/portal/**"
  - "src/app/api/google-accounts/**"
  - "src/app/api/me/**"
  - "src/app/(app)/c/**/layout.tsx"
---
<!-- Spec for Clients, the client portal and team roles, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

## Clients (agency mode)
- One user, many clients. `clients` (migration `20260928_clients.sql`, RLS-no-policies; seeds each
  user's current GA4 property / Search Console site as their first client) holds slug, name, domain,
  property_id/name, gsc_site_url and whether Claude may see its Google Ads images (`claude_ads_images`, see Campaign
  Plans). The Google login (refresh token) stays in `ga4_connections`, whose own
  property_id, property_name and gsc_site_url (the account-wide selection from before clients) only seed a user's
  first client (`listClients`) and are never used for reports.
- Client-scoped pages live under `/c/<slug>/` (every sidebar page except Clients, Team and Activity, plus the dashboard's
  tabs and the portal manager; `app/(app)/c/[client]/layout.tsx` checks ownership). Old paths
  (`/dashboard`, ...) are catch-all redirects to the last client (cookie `lastClient`) or the first.
- Browser API calls go through `api()` (`lib/client-scope.ts`), which adds `client=<slug>` from the
  URL, so response caches never mix clients. Routes pass `clientParam(request)` to
  `getGa4Connection`, which then returns that client's property and site (none without a client, or for a
  client the person can't see: the old account-wide selection is never used); saving a property or site
  needs a client and updates its row. Layouts and their history need a client too. Links use `useClientPath()`.
- Sidebar `ClientSwitcher`: current client, search, switch to the same page for another client, and
  Add client (then straight to its GA4 property picker). `GET/POST /api/clients`.
- Plans (`lib/plans.ts`, unit-tested; `user_plans` table, default 'business'; migration `20270110_tiers.sql`):
  the tiers sold now are Essentials ($50 a month or $500 a year, 1 client and 1 Google login), Pro ($150 a month or
  $1,500 a year, up to 3 of each and a team) and Managed (custom, set by hand after a demo, unlimited, with the
  agency's strategists). Trial = 1 and 1. Business (1 and 1) and Agency (unlimited) are the plans from before the tiers
  and keep everything they had. Prices, names and each tier's feature list are `PLAN_PRICES` and `TIERS` (the locked
  page and Billing show them; the agency site's pricing page repeats them, so change both). Team members only on Pro,
  Managed and Agency (`canHaveTeam`, `POST /api/team`). Enforced in `POST /api/clients` and the OAuth callback
  (`?ga4=plan_limit`). The Stripe webhook sets the plan from the subscription's price (see `billing.md`);
  a comped account's plan is still set by hand in Supabase. `getPlanInfo` (`lib/google-accounts.ts`) reads it:
  a row decides; with no row, an account made on or after `TRIAL_START` is a trial and an older one is business.
- Free trial (`lib/trial.ts`, pure, unit-tested in `test/trial.test.ts`; migration `20270109000000_trial_plan.sql` lets a
  row say 'trial' with an optional `trial_ends_at`, read with "*" so nothing needs it first): 30 days from sign-up
  (`TRIAL_DAYS`, `trialEndFrom`) within the plan's limits (1 client, 1 Google login) and a smaller AI budget
  (`AI_TRIAL_BUDGET_USD`, default $5, in `lib/ai-budget.ts`). Nothing is free after it: the account locks until it has
  a plan, and its data is kept.
- What each plan opens (`lib/tiers.ts`, pure, unit-tested in `test/tiers.test.ts`): `tierOf(plan, trial)` gives the
  tier: trial, ended, essentials or full (Pro, Managed, Business, Agency). Full opens everything. The trial opens
  everything but what spends the shared SearchApi searches (`TRIAL_EXCLUDED`: Competitor Ads, the SEO tab's competitor
  and Google Maps checks, customer questions). Essentials opens the nonprofit core (Dashboard's GA4, Google Ads and Ask
  AI tabs and custom pages, UTM Builder, Ad Grants Health, Campaign Plans, Search Terms, Donations, Form submissions,
  Reports, Clients, Integrations' Google pages) and locks `PRO_ONLY` (Audiences, Signals, Screener, Campaign Audit,
  Content, Media Library, Impact Test, Competitor Ads, the SEO, Social, Meta and Attribution tabs and their
  integrations, Team, Campaign Performance), each with its pages and API routes; `ESSENTIALS_API_OPEN` keeps the few
  Pro-area routes an Essentials page calls (brand voice for Campaign Plans, link lists for Reports and Bulk, accepting
  an invite). An ended trial opens only `ENDED_PAGES` and `ENDED_API` (Account, Billing, /locked, the welcome step,
  sign-out, invites). A new page or API route under a Pro feature belongs in its `PRO_ONLY` entry. Locked items stay in
  the sidebar and the dashboard's tab row greyed out with a lock (`navOpen`, `PageTabs`' `isLocked`, `tierOfMe` in
  `lib/use-me.ts`), leading to `/locked?f=<feature>` (`app/(app)/locked/page.tsx`): why it's locked and the three plans
  (`components/billing/PlanCards.tsx`, monthly or yearly), each with Book a demo (`DEMO_URL`, the agency site's
  book-a-demo form): a rep covers pricing, so it never links to Billing. The cards name
  Ad Grants, donations and form submissions only for an account with a nonprofit client (`tiersFor`,
  `hasNonprofitClient`; the locked page's text too), on Billing as well. The sidebar shows the trial's days left, or
  that it has ended, under the client switcher (`TrialNote`); with Content or Campaign Plans locked it asks for no
  counts. After the trial the nightly Google Ads, Meta and donations syncs skip the account (`withoutEndedTrials`,
  `lib/trial-syncs.ts`, unit-tested; a failed plan read keeps it syncing); opening it up starts them again the next
  night. Enforced in the proxy (`lib/tier-gate.ts`, from `lib/supabase/middleware.ts`, after the billing lock): for a
  signed-in person on a path some tier locks (`mayBeLocked`), it reads the account's plan (a team member's is the
  owner's; kept a minute per person, but not an ended trial's; a failed read lets the request through), then answers an
  API route 403 (`trial_locked` for an ended trial or a trial-excluded search, `plan_locked` for a Pro feature) or sends
  a page to /locked. `GET /api/me` gives `plan` and `trial` (`endsAt`, `expired`, `daysLeft`; `trialOf` in
  `lib/use-me.ts`). To open a plan by hand after a demo (for invoicing): `insert into user_plans (user_id, plan) values
  ('<id>', 'essentials') on conflict (user_id) do update set plan = excluded.plan;` (or 'pro', 'managed').
- Several Google logins (`google_accounts`, migration `20260929_google_accounts_and_plans.sql`, which
  copies each user's login and points existing clients at it). Each client stores `google_account_id`
  (GA4) and `gsc_google_account_id` (Search Console); `getGa4Connection` reads with those logins.
  Connecting a new email only adds a google_accounts row, never replaces the default login.
- Add client wizard (`/clients/new`): name + website, what kind of organization it is (the types and sector, as on
  Onboarding, `components/onboarding/OrgProfileFields.tsx`; required: `POST /api/clients` answers 400 without a
  type and saves it with the client), GA4 property from any login (grouped, searchable,
  "Connect another Google account" returns to the wizard via OAuth `?return=clients-new`, draft kept in
  sessionStorage), Search Console site auto-matched to the website (`lib/site-match.ts`, unit-tested),
  review, create. `GET /api/google-accounts` lists each login's properties and sites.
- Clients overview (`/clients`, sidebar "Clients"): a card per client with connected sources, 28-day
  sessions, leads (key events) and Search Console clicks vs the previous 28 days, a daily sessions line,
  health flags linking to the fix (`lib/client-health.ts`, unit-tested) and this month's goals with their pacing
  (see Monthly goals). `GET /api/clients/overview` (a few clients at a time, computed on read).
- Dashboard layouts are kept per client (`dashboard_layouts.property_id` = "client:<slug>",
  "client:<slug>:ai" or "client:<slug>:p:<id>" for a custom page; the first two fall back to the old per-property key
  until the client saves). Migration
  `20261002_layout_history_and_lock.sql` copies existing layouts and history to each client.
  Version history records `edited_by` (email); one person's edits within 10 minutes group, another
  person's start a new version; the History tab shows who and what changed vs the previous version.
- Dashboard lock (`clients.layout_locked`): admins toggle Lock in the Google Analytics page's header
  (`PATCH /api/clients`); it covers every dashboard page. While locked, layout PUT/DELETE return 403 below admin, as
  does saving the custom page list (`dashboardPages` on `PUT /api/client-data`), and others see "Locked by admin"
  without Customize, undo, drag or the More menu's page controls (Share stays).
- Signals and saved scans stay keyed by property.
- Builder pages (UTM Builder, Bulk Builder, Campaign Creator, UTM Options) are client-scoped too
  (`/c/<slug>/app`, ...). Their browser data (`useStoredState` in `lib/storage.ts`: bulk projects, UTM
  options, custom dashboard pages, saved Impact Tests) is stored per client as "<key>@<slug>" (outside /c/,
  the last client). The oldest client adopts data saved before clients existed, once. It also syncs to
  the account per client (`client_data`, migration `20260930_client_data_and_shares.sql`,
  `GET/PUT /api/client-data`): read from the account when a page that shows it opens and when the tab
  comes back into view (at most every 15 seconds), uploaded if the account has none yet, and saved half a
  second after the last change (keepalive only under 60 KB, as browsers refuse larger keepalive requests).
  Several people can edit at once: each save sends the version it read (`expectedUpdatedAt`), and the server
  answers 409 with the latest copy when someone saved since; the browser then applies its queued changes to
  that copy and saves again (`saveQueue` in `lib/storage-merge.ts`, unit-tested; it gives up after 5 conflicts
  or 3 failures, and stops at a refusal such as no access). So a tab left open since morning adds its change to
  today's copy, and a read that failed never sends this browser's copy over the account's. Changes are
  functions that work on whatever the account holds (ids they add are made outside them). A read that started
  before a change here never replaces it. Changes that didn't save wait in the tab (see Bulk Builder, Saving).
- Whose builder data a browser keeps: every `/api/client-data` answer names the signed-in person as `account`, a
  one-way code of their user id (`accountTag`, `lib/builder-account.ts`: 16 hex characters of a SHA-256), which the
  browser keeps beside the data (localStorage `builderAccount`). Data kept for anyone else (a shared computer), or
  from before it was marked, is removed at the first answer for this account, before that answer is used, and pages
  read the account's copy again; so it's never shown to another account or saved to it (what never reached an
  account goes with it). Each save sends the account its copy was read for, and when someone else signed in on that
  browser since (from another tab), the PUT answers 409 `code: "account"` and the tab drops its changes. Signing out
  (`components/auth/SignOutButton.tsx`) waits up to 3 seconds for saves under way, asks first when changes still
  haven't saved, then removes the builder data and its mark (`clearBuilderData`) and the tab's sessionStorage, and
  loads the sign-in page in full. Sizes count the account too (`saveSize`, `lib/storage-merge.ts`).
- Client portal: view-only share links per client (`client_shares`: random token, optional scrypt
  password hash, revocable). Managed at `/c/<slug>/portal` (Share button on the dashboard, link on
  Clients cards; analysts and up, listing included, since anyone with a link sees the client). `/portal/<token>` (public, noindex) shows the GA report (`GaDashboard readOnly`: no
  header/tabs/customize/drag, via `ReadOnlyContext`) and SEO. Browser calls carry `share=<token>`
  (`setPortalToken` in `lib/client-scope.ts`); only the read-only GET routes accept it
  (`requestUser(..., { allowShare: true })` in `lib/portal.ts`: overview, breakdowns, widgets, cities,
  connection without email, gsc report, layout GET, reports). Passwords unlock via `POST /api/portal/unlock`
  (rate-limited, httpOnly cookie).
- Monthly reports tab in the portal (`components/portal/PortalReport.tsx`): shown when the client has months shown
  from the Reports page (`portalMonths`: newest first, the months the Reports page still offers), opening on the
  newest, or on the month in `?report=YYYY-MM` (`pickPortalMonth`; another tab drops it). A month picker when there
  are several, Print, the summary text without who wrote it and the report in the client's wording with nothing that
  links into the app (View post only). `GET /api/reports?month=&share=` answers only for a month that's shown (404
  `not_shared` otherwise), 10 a minute per link, with `portalReport` (no draft or row ids: posts are numbered
  `post-<n>`; goals without who saved them, client wording for sources that couldn't load and for goals that can't
  be measured).

## Team members and roles
- `team_members` (migration `20261001_team_members.sql`, RLS-no-policies): owner_id, email, role
  (admin / analyst / viewer), client_slugs (null = all), member_user_id, invite_token. One team per member.
- Everything stays owned by the owner. `getAppUser()` (`lib/team.ts`) returns the account to act on (`id` =
  owner for members), the role and allowed clients; every API route uses it instead of the session user. It
  runs once per request (memo keyed on the request's `headers()` object, which works in route handlers where
  React's cache() doesn't), and a failed team lookup fails the request rather than treating a member as an
  owner. `listClients` / `getClientBySlug` hide clients a member can't access (none if the lookup fails),
  which also guards `/c/<slug>/` and every client-scoped call.
- Roles (`lib/roles.ts`, unit-tested): write routes call `forbidUnless(me, "analyst" | "admin")`. Analyst:
  layouts, builder data, portal links, key events, signal acks, saved scans, AI suggestions, campaign plans and
  their review links (sending to the client, replies). Admin:
  clients, data sources (property, site, BigQuery, disconnect, Google OAuth), team, the activity log.
- `/team` (admin, Agency plan): invite by email and role with all or chosen clients, change role or clients,
  "Can approve content" (`team_members.can_approve_content`, migration `20261012_content_approval.sql`; admins always
  can; `getAppUser` and `/api/me` give `canApproveContent`, true for admins and the owner), remove, copy invite links
  (no email is sent). An admin limited to some clients gives access only within their own (never "all
  clients") and can't change or remove members who reach more (`coversClients`, `lib/roles.ts`).
  `/invite/<token>` accepts when signed in with the invited
  email (`POST /api/team/accept`). `GET /api/me` gives the UI the role: nav hides items below `minRole`,
  viewers get the dashboard without Share / Customize / undo / drag, non-admins don't see Add client.
  Buttons that need a role stay hidden until the role has loaded (`hasRole`, `lib/use-me.ts`). Viewers don't get
  Mark as key event, Acknowledge, Save scan, portal links or AI suggestions, and a builder page opened from a
  link tells them their changes aren't saved (`components/ViewerNotice.tsx`).
