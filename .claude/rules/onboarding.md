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
  `PATCH /api/clients` `{ slug, profile }` (JSON only; `cleanProfile`; activity `clients.profile`).
- The setup checklist (`setupSteps`, `GET /api/onboarding`, any team member; read each time from where each step is
  saved, nothing stored): the profile, GA4, Search Console, Google Ads, for a nonprofit marking the Ad Grants account
  (and Google Ads becomes required), then optional ones: the attribution snippet, inviting the team, monthly goals.
  Each says done or links to where it's done; "N of M required steps done".
- What the answers change so far: the nonprofit steps, and Claude in Campaign Plans gets a line about the
  organization (`profileText`: Ad Grants campaigns for a nonprofit, Shopping and Performance Max for e-commerce,
  LinkedIn for B2B). The main type sets the main result (`lib/main-result.ts`, unit-tested; only the main type
  counts): purchases for e-commerce, donations for a nonprofit once its donation event is picked, else leads (key
  events). It drives the dashboard's Main result card and default layout, Monthly goals, Reports and Campaign
  Performance (see `dashboard.md`, `goals.md`, `reports.md`, `campaign-performance.md`). The main type also picks UTM
  Options' starting values (`builder.md`), and the sector and type add warnings to Campaign Plans' Checks
  (`campaign-plans.md`).
- Donations card (main type Nonprofit only): the GA4 key event that counts as a donation, typed or picked from the
  property's key events, in `clients.donation_event` (migration `20261221_client_donation_event.sql`; until it runs
  the card says to run it). Saved by admins with `PATCH /api/clients` `{ slug, donationEvent }` (a GA4 event name or
  null; activity `clients.donation_event`). Counted with GA4's per-event key event metric (`keyEvents:<event>`).

### Integrations (/integrations)
- A tile per platform (icon, name, status) linking to its setup page: /integrations/google-analytics
  (GA4 connect, property, Reconnect), /integrations/search-console,
  /integrations/google-ads and /integrations/attribution (the tracking snippet). OAuth start takes `?return=` to
  land back on the right page (or `?edit=1&next=`, a dashboard page of the client in `client=`: see Key event
  suggestions); a start without one clears any return page an abandoned consent left.
- Admins only, the reads too: OAuth start and callback (a non-admin lands back with `?ga4=forbidden`), the
  property and Search Console site lists (`/api/ga4/properties`, `/api/gsc/sites`: every property or site of
  the login, other clients' too) and saving a property or site (needs a client the admin
  can see; Property IDs are numeric). Disconnect (`POST /api/ga4/disconnect`, admins with every client) removes
  the client's Google login everywhere at once (`removeGoogleLogin`): Google revokes it, its google_accounts row
  goes (clients and Google Ads accounts using it then point at no login) and so does the default connection when
  it is the same login; the confirm says every client and Ads account using it stops getting data.
