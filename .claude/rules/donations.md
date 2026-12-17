---
paths:
  - "src/lib/donations*.ts"
  - "src/lib/givebutter.ts"
  - "src/components/donations/**"
  - "src/app/**/donations/**"
  - "src/app/api/donations/**"
  - "src/app/api/cron/donations/**"
---
<!-- Spec for Donations (nonprofit clients); loads when this code is read or edited. -->

### Donations (/c/<slug>/donations)
- What a nonprofit client raised, matched to campaigns by the UTM fields its donation forms saved. Sidebar,
  Reporting, only for a client whose Onboarding types include Nonprofit (`onlyFor`); `/donations` redirects to the
  client. The Integrations page's Donations tile shows only for those clients too, and the page itself, opened for
  another client, says Donations is for nonprofits and links to Onboarding (`nonprofit` from `useClientList`). `components/donations/DonationsReport.tsx`; pure logic in `lib/donations.ts` (browser-safe: CSV reading,
  column guessing, small readers, `summarizeDonations`) and `lib/donations-server.ts` (the donor code,
  `parseGivebutter`, `importedDonation`), unit-tested.
- Data (migration `20270101_donations.sql`, RLS-no-policies, only `lib/donations-store.ts` queries them):
  `donation_connections` (one per client and platform, givebutter, donorbox or bloomerang (migration
  `20270103_donations_platforms.sql` widens the checks): the API key, for Donorbox its login email and key on two lines, encrypted with AES-256-GCM and DONATIONS_KEY,
  `lib/donations-key.ts`; status pending, ok, reconnect, error, rate_limited with the platform's HTTP code; who
  connected) and `donations` (per client, source givebutter or csv and the platform's ID: when, amount, currency,
  recurring, `donor_key`, the platform's campaign or appeal, utm_source, medium, campaign, content, term). Never
  names, emails, addresses or payment details: `donor_key` is HMAC-SHA256 of the lowercased email keyed with
  DONATIONS_KEY, 32 hex characters, so unique, first-time and returning donors count without keeping who they are.
  Until the migration runs, the pages say to run it.
- Givebutter (`lib/givebutter.ts`, read-only): GET `https://api.givebutter.com/v1/transactions` with the client's
  API key as a bearer token, 100 a page up to 50 pages, following `meta.last_page` or `links.next`. A transaction
  counts when it isn't refunded or failed: `donated` (else `amount`), `captured_at` (else `transacted_at`,
  `created_at`), `plan_id` means recurring, `campaign_title` / `campaign_code`, `utm_parameters` as an object or a
  query string. Refunded ones are removed. The field names are from Givebutter's docs and third-party mirrors,
  not yet a live response: Test and connect reports how many it read and how many carry UTMs.
  `lib/donations-sync.ts`: 400 days the first time, then the last 45. 401 or 403 means reconnect, 429 slow down.
- The platforms share `lib/donation-api.ts` (one GET with a timeout and no redirects, `PlatformError`: 401 or 403
  auth, 429 rate) and `lib/donation-platforms.ts` (`readPlatform`, `testCredentials`: one page before credentials
  are kept). Each platform's name, whether it needs a login, its key steps and whether it has UTMs are in
  `PLATFORM_INFO` (`lib/donations.ts`; `credentialsProblem`, `packCredentials`).
- Donorbox (`lib/donorbox.ts`, `parseDonorbox`, from Donorbox's API docs on GitHub): GET
  `https://donorbox.org/api/v1/donations?date_from=&order=desc`, HTTP Basic with the organization's Donorbox login
  email and API key (a paid Donorbox add-on), 100 a page up to 50 pages, newest first until a page is all older.
  `amount` less `amount_refunded`; a full refund, or a status like refunded, failed or cancelled, takes it out.
  `donation_date`, `currency`, `recurring`, `campaign.name`, `donor.email` (donor code), and `utm_source`,
  `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` on the donation.
- Bloomerang (`lib/bloomerang.ts`, `parseBloomerang`; field names from third-party clients, as Bloomerang's own
  docs weren't reachable: a live read is the check): GET `https://api.bloomerang.co/v2/transactions` with the
  private key in `X-API-Key`, `type=Donation|RecurringDonationPayment|PledgePayment`, newest entered first, 50 a
  page up to 100 pages (no date filter: it stops at a page all before the window). `Date` (a day), `Amount`,
  `IsRefunded` Yes takes it out; no currency (the report's main one) and no UTMs: the campaign is the first
  designation's appeal, else campaign, else fund name (from the designation, else looked up once by ID from
  `/appeals`, `/campaigns`, `/funds`, best effort). Gifts carry the constituent's `AccountId`, not an email, so the
  donor code is `donorKeyFromId` (HMAC of the platform and ID): Bloomerang donors match only among Bloomerang gifts.
- Setup (`/c/<slug>/integrations/donations`, titled "Donations and forms", the Donations tile on Integrations; a card
  per platform, Engaging Networks too, which brings form submissions: see `form-submissions.md`; `kind` and
  `DONATION_PLATFORMS` in `lib/donations.ts`):
  `GET /api/donations/connection` (any team member: each platform's status, its newest key request link and the
  counts per source), `POST` (admins, JSON only, 6 a minute: `{ platform, apiKey, login? }` tests the credentials
  with one page, saves them and reads at once, or `{ platform, action: "sync" }`), `DELETE ?platform=` (admins:
  deletes the key; donations stay). Activity
  `sources.donations_connected` / `_disconnected`.
- Key request links (admins, the same page's "Or ask the client to paste it"; migration
  `20270102_donation_key_requests.sql`, RLS-no-policies, queried only in `lib/donations-store.ts`; until it runs the
  page says to run it): `POST /api/donations/key-link` (JSON only, 10 a minute) (`{ platform }`) makes a private link
  `/connect/<token>` that the admin copies and sends the client themselves (the app never emails clients). The token
  (32 random bytes, base64url, `KEY_LINK_TOKEN_RE`) is in that answer only: the table keeps its SHA-256 hash
  (`keyLinkHash`), the client, who made it, when it expires (7 days), was used or cancelled (`keyLinkState`). A new
  link cancels the client's open one; `DELETE` cancels it. `GET /api/donations/connection` gives the newest link's
  state. The public page (`app/connect/[token]`, noindex, kept out of robots, `components/connect/ConnectDonations.tsx`)
  shows the client's name, the platform's steps to create a key and a box to paste it (and the login email for
  Donorbox); `POST /api/connect/donations`
  (public, JSON only, the token's shape checked first, 5 a minute per address and link, 10 per link) reads one page
  from the platform with the key first, so a wrong key doesn't use the link up, then marks the link used (only while
  open), saves the key encrypted as if its maker connected it, runs the first read and never shows the key again.
  Activity `sources.donations_key_link` (made, cancelled) and `sources.donations_connected` with `viaLink`.
- CSV import (analysts, the page's Import a CSV): the browser reads the file (`readCsv`, the shared one-pass
  `parseDelimited`; up to 20,000 rows and 20 MB), guesses columns from Givebutter, Donorbox and Bloomerang headers
  (`guessColumns`; the team can change them; Date and Amount are needed) and sends only the mapped cells, 5,000 rows
  a request, to `POST /api/donations/import` (JSON only, 20 a minute), which turns each email into a donor code and
  drops it. A row without an ID gets one from its day, amount, donor and utm_campaign, so the same file imported
  again updates rather than adds. UTMs can come from a link column. `DELETE` removes every imported donation.
  Activity `sources.donations_imported` / `_import_removed`.
- The page (`GET /api/donations`, any team member, not share links, up to 5 years; days in UTC): tiles (raised,
  donations, donors, first-time donors: their first donation with the client falls in the range, recurring) with
  the change vs the period before, raised by day, and by campaign (the utm_campaign, else the platform's campaign,
  else "Not from a tagged link"; same name in any case is one), in the currency most donations use (the rest are
  counted aside). Export (CSV of the campaigns).
- Cost per donor (the page's card, under the tiles; `lib/donation-roi.ts`, pure, unit-tested; spend from
  `lib/donation-ads.ts`): the Google Ads and Meta campaign spend the nightly syncs stored for the client's linked,
  synced accounts in the range (no call to Google or Meta; accounts in another currency than the donations' are
  left out, with a note), against donations that came from their ads (`adPlatformOf`: a Google source with a paid
  utm_medium (cpc, paid and the like) or a Google Ads source; a Facebook, Instagram or Meta source with a paid
  medium; organic social isn't ads). A donation matches an ad campaign when its utm_campaign equals the campaign's
  name without case, spaces or punctuation (`campaignKey`). Channels: Google Ads (paid), Google Ad Grants (accounts
  marked Ad Grants: Google's free credit, labeled so) and Meta Ads. An unmatched Google donation goes to paid Google
  Ads when there's paid spend, else Ad Grants, and is counted aside (`unmatched`). Each row: spend, donations,
  donors (a donation without a donor code is its own donor), cost per donor, per first-time donor, raised and the
  return (raised for each 1 of spend); then the same by ad campaign. `ads` on `GET /api/donations`, null when the
  client has neither platform. Bloomerang gifts (no UTMs, `source` bloomerang) count for an ad campaign whose name
  matches their appeal, campaign or fund once words that only say what kind it is are left out (`nameKey`: appeal,
  campaign, fund, ads, search, google, meta, grants and the like; "Year End Appeal 2026" matches "Year End 2026
  (Search)"); a name two ad campaigns share matches neither. They're counted (`byName`) and the card, the report and
  its summary say they're likely from the ads, not certain.
- Nightly: `/api/cron/donations` (vercel.json 10:45 UTC) reads each connection, least recently synced first, for
  about 45 seconds, skipping accounts whose free trial has ended (`lib/trial-syncs.ts`).
- Not yet (backlog): counting a gift once when a platform also
  sends it into Bloomerang, the webhook, cost per donor in the page's Export and Ad
  Grants Health. Monthly goals for raised and new donors: see `goals.md`. On the monthly Report: see `reports.md`.
