---
paths:
  - "src/lib/onboarding.ts"
  - "src/components/onboarding/**"
  - "src/components/integrations/**"
  - "src/app/**/onboarding/**"
  - "src/app/**/integrations/**"
  - "src/app/api/onboarding/**"
  - "src/lib/google-oauth.ts"
  - "src/lib/ga4-connection.ts"
---
<!-- Spec for Onboarding and Integrations, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Onboarding page (/c/<slug>/onboarding)
- Sets a client up, nonprofit path first (sidebar before Integrations, admins; `/onboarding` redirects to the client;
  the Add client wizard ends here). `components/onboarding/Onboarding.tsx`; pure logic in `lib/onboarding.ts`
  (unit-tested). Per client, as an agency's clients differ: the organization's types (Nonprofit, E-commerce, B2C,
  B2B, B2B with a sales team; one or more, with a main one) and sector, in `clients.org_types`, `main_org_type` and
  `sector` (migration `20261219_client_profile.sql`; until it runs the page says to run it). Saved by admins with
  `PATCH /api/clients` `{ slug, profile }` (JSON only; `cleanProfile`; activity `clients.profile`). The Add client
  wizard asks it as its second step (required), with the same fields (`OrgProfileFields`). A client without a type
  (added before that) shows admins a notice above each of its pages linking here (`ProfileNudge` in `ClientScope`,
  `typed` on `GET /api/clients`), until a type is saved.
- First visit (`/get-started`, `components/onboarding/GetStarted.tsx`; `needsGetStarted`, unit-tested): while none of
  an owner's clients has a type, every client page sends them there (the client layout), to give the organization's
  name, website (optional), type and sector. Saved with the same `PATCH /api/clients` (`name` and `domain` beside
  `profile`), then on to this page's checklist. It has no sidebar, only Sign out; Account and Billing stay open. Never
  a team member, nor before the migration runs.
- The setup checklist (`setupSteps`, `GET /api/onboarding`, any team member; read each time from where each step is
  saved, nothing stored): the profile, GA4, Search Console, Google Ads, for a nonprofit marking the Ad Grants account
  (and Google Ads becomes required), then optional ones: the attribution snippet, inviting the team, monthly goals.
  Each says done or links to where it's done; "N of M required steps done".
- What the answers change so far: the nonprofit steps, the Google Ads setup page's "Google Ad Grants account" box
  (nonprofits only, or an account already marked, so it can be unmarked), the SEO tab's Google and Google Maps
  cards and the report's Google Maps section (sector Home services), the Ecommerce summary in the default dashboard
  (E-commerce), the sidebar (Ad Grants Health only for a client whose types
  include Nonprofit: `nonprofit` on `GET /api/clients`, one shared copy in `lib/use-client-list.ts`, reloaded when
  this page saves; Donations, its Integrations tile and its monthly Report section the same way), and Claude in Campaign Plans gets a line about the
  organization (`profileText`: Ad Grants campaigns for a nonprofit, Shopping and Performance Max for e-commerce,
  LinkedIn for B2B). Not yet (backlog): the main result on dashboards, goals and reports, default layouts and UTM
  Options, sector warnings in the plan checks.

### Integrations (/integrations)
- A tile per platform (icon, name, status) linking to its setup page: /integrations/google-analytics
  (GA4 connect, property, Reconnect), /integrations/search-console,
  /integrations/google-ads, /integrations/meta-ads, /integrations/donations (nonprofit clients only: Givebutter, Donorbox, Bloomerang and CSV imports, see
  `donations.md`, and Engaging Networks, EveryAction and Action Network form submissions, see `form-submissions.md`) and /integrations/attribution (the tracking snippet). OAuth start takes `?return=` to
  land back on the right page (or `?edit=1&next=`, a dashboard page of the client in `client=`: see Key event
  suggestions); a start without one clears any return page an abandoned consent left.
- Admins only, the reads too: OAuth start and callback (a non-admin lands back with `?ga4=forbidden`), the
  property and Search Console site lists (`/api/ga4/properties`, `/api/gsc/sites`: every property or site of
  the login, other clients' too) and saving a property or site (needs a client the admin
  can see; Property IDs are numeric). Disconnect (`POST /api/ga4/disconnect`, admins with every client) removes
  the client's Google login everywhere at once (`removeGoogleLogin`): Google revokes it, its google_accounts row
  goes (clients and Google Ads accounts using it then point at no login) and so does the default connection when
  it is the same login; the confirm says every client and Ads account using it stops getting data.
- Meta Ads (/integrations/meta-ads), read-only: one Meta login per account, through Facebook Login for Business
  with the configuration in META_CONFIG_ID (ads_read and ads_management since Dec 16, 2026; no scope is sent,
  never business_management). Reporting only: every call is a GET, and no code creates, edits or deletes ads
  unless the owner asks; the token could change ads, so it stays encrypted and on the server. `/api/meta/oauth/start` (admins) puts a random state in a cookie and the client to land back
  on; `/api/meta/oauth/callback` (admins) checks the state, exchanges the code on the server for a long-lived token
  (about 60 days), checks ads_read or ads_management was granted (`canReadAds`) and stores the token encrypted (AES-256-GCM, META_TOKEN_KEY,
  `lib/meta-crypto.ts`) in meta_connections (`lib/meta-store.ts`, the only file that queries the Meta tables).
  Every Graph API call (`lib/meta-api.ts`, GRAPH_VERSION) is a GET from the server with appsecret_proof; Meta's
  error messages aren't kept. A refused token (code 190) marks the login to reconnect. `/api/meta/accounts`: GET
  the status (everyone on the client) and, with `?discover=1` (admins), every ad account the login can read (ID, name, currency, time zone and status; not its business, which needs
  business_management; an unexpected Meta error shows its code and subcode, never its text); PUT
  (admins) saves the client's ad accounts (up to 20, only ones the login can read now) in meta_ad_account_links;
  DELETE (admins with every client) deletes the stored token and keeps the links for a reconnect. Each is in the
  Activity log.
- Meta Ads nightly sync (`/api/cron/meta-ads`, vercel.json 10:30 UTC, after Google Ads; `lib/meta-sync.ts`,
  `lib/meta-insights.ts`; migration `20261228_meta_ads_sync.sql`): first deletes the results and sync state of ad
  accounts no client shows (`pruneUnlinkedMeta`), then, for about 45 seconds, least recently synced first, reads
  each linked account's daily campaign results from the Insights API (GET, level=campaign, time_increment=1, in
  30-day pieces, in the account's time zone): 90 days the first time, 30 once a week (Meta adds conversions for up
  to 28 days), else the last 7. Rows (meta_ads_campaign_daily: spend, impressions, reach, clicks, link clicks,
  leads, purchases and purchase value, each counted once from the first matching action type, plus every action
  type) replace the window's rows. meta_ads_sync keeps each account's status (pending, ok, reconnect, no_access,
  rate_limited, error with Meta's code); a refused login marks it to reconnect, Meta's rate limit ends the run.
  Saving newly linked accounts fills them straight away with the time left. The setup page shows each account's
  sync status.
