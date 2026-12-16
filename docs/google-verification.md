# Google OAuth verification

What to fix, what to enter in Google Cloud and what to record, so Google verifies the app's access to Google
Analytics, Search Console and Google Ads. Researched December 13, 2026; Google changes these pages often, so check
the linked sources when something looks different.

## Why verification is needed

The app asks for these Google permissions (`src/lib/google-oauth.ts`):

| Scope | Used for | Category |
| --- | --- | --- |
| `analytics.readonly` | Listing GA4 properties and every GA4 report | Sensitive (check on Data Access) |
| `analytics.edit` | Only "Mark as key event", asked for the first time someone marks one | Sensitive (check on Data Access) |
| `webmasters.readonly` | Search Console sites and the SEO dashboard | Sensitive (check on Data Access) |
| `adwords` | Google Ads sync; Pause / Undo negatives; Campaign Audit Fix / Undo | Sensitive or restricted: see below |
| `openid`, `email` | Which Google login is connected | Not sensitive |

Google shows each scope's category on the Data Access page. Its Ads documentation (updated 2026-12-02) calls
`adwords` restricted, but `adwords` isn't on Google's list of restricted scopes, and a 2020 Ads blog post called it
sensitive. If the console shows it as restricted, the Ads connection also needs CASA, a yearly security
assessment. In that case you can verify Analytics and Search Console first and handle Google Ads after.

Until the app is verified:
- In Testing: up to 100 test users, and their access expires 7 days after they agree, so connections stop working
  every week.
- In production but unverified: an "unverified app" warning and a lifetime cap of 100 new users. The cap can't be
  reset, and using it up can turn off Google sign-in for the project.

## Fix these first

### 1. Move the app to `app.vizionality.com`

The app is moving from `utmbuilder.vizionality.com` to `app.vizionality.com`, and the rest of this doc uses the new
address. Finish the move before you submit: Google reviews the branding again when the home page, privacy policy or
terms address changes, and the demo video shows the address bar. Nothing in the code changes: the app builds its own
address from `NEXT_PUBLIC_SITE_URL` (`src/lib/site.ts`), and the links it copies (invites, portal and review links)
and Google's redirect URI (`src/lib/google-oauth.ts`) from the address it's opened on. Do it in this order, so the old
address keeps working until step 5:

1. Vercel, the project's Domains: add `app.vizionality.com`, then the DNS record Vercel shows, wherever
   `vizionality.com`'s DNS is managed. Wait for the certificate.
2. Let the new address sign people in, keeping the old entries for now:
   - Supabase, Authentication, URL Configuration: add `https://app.vizionality.com/**` to Redirect URLs.
   - Google Cloud, Google Auth Platform, Clients, in the main project, and in the sign-in project if you've made it
     (section 2 below): add the authorized JavaScript origin `https://app.vizionality.com`. In the main project, also
     add the redirect URI `https://app.vizionality.com/api/ga4/oauth/callback`.
   - Cloudflare, Turnstile, the widget whose site key is `NEXT_PUBLIC_TURNSTILE_SITE_KEY`: add `app.vizionality.com`
     to its hostnames, unless `vizionality.com` is listed (a hostname covers its subdomains). Otherwise the email
     sign-up and sign-in form fails on the new address.
3. Vercel, Environment Variables, Production: set `NEXT_PUBLIC_SITE_URL` to `https://app.vizionality.com` (the daily
   email's links, the sitemap and canonical links use it). If `GOOGLE_OAUTH_REDIRECT_URI` is set, delete it, so Google
   sends people back to the address they started on. Then redeploy.
4. Test on `https://app.vizionality.com`: sign in with email, sign in with Google, and on Integrations, Google
   Analytics, click Reconnect once to check Google sends you back to the new address.
5. Switch: Vercel, Domains, set `utmbuilder.vizionality.com` to redirect (308) to `app.vizionality.com`, and keep that
   redirect for good. Supabase, URL Configuration: Site URL `https://app.vizionality.com`. Then remove the old address
   from the Google clients' JavaScript origins and redirect URIs.
6. Afterwards: point any ads' final URLs at the new address, so clicks don't go through the redirect, and update any
   GTM triggers that check the hostname. Links already sent keep working through the redirect: portal and review
   links, invites, shared projects, the daily email's links, and the attribution snippet in clients' containers
   (`/t.js`), which then reports to the new address; copy the new snippet from Integrations, Attribution when
   convenient. Everyone signs in again once, and portal and review links ask for their password once more, as
   sign-ins and unlocks belong to an address.

### 2. Sign in with Google goes through supabase.co

"Continue with Google" uses Supabase, so Google sends people back to `https://<project-ref>.supabase.co/auth/v1/callback`
(the ref is the first part of `NEXT_PUBLIC_SUPABASE_URL`). Google verifies the domain of every redirect URI in the
project. `supabase.co` is on the public suffix list, so Google would ask you to verify `<project-ref>.supabase.co`
itself, which you can't.

The options were:

- **A. Move sign-in to its own Google Cloud project** (free, no code change). Chosen; steps below.
- **B. Supabase custom domain** (a paid Supabase add-on, no code change). Serve Supabase from a subdomain such as
  `auth.vizionality.com`, then update `NEXT_PUBLIC_SUPABASE_URL` and the redirect URI. Sign-in then shows your own
  domain. Worth doing later if the sign-in screen should show the app's name.
- **C. Google's sign-in button in the app** (code change, free). The app gets an ID token from Google itself and
  passes it to `supabase.auth.signInWithIdToken`, so no redirect goes through `supabase.co`.

Projects that only ask for `openid`, `email` and `profile` don't need verification and have no user cap. Google's
sign-in screen will name the `supabase.co` address rather than your app and logo, since branding can't be verified on
that domain. Google gives an account the same ID in every project, so existing users keep their accounts.

**Steps for A** (the client secret goes only into Supabase, never into chat, code or email):
1. Google Cloud console, the project picker, New project: name it `UTMBuilder Sign-in`.
2. In that project, Google Auth Platform, Get started: app name `UTMBuilder`, user support email, Audience External,
   your contact email.
3. Branding: application home page `https://app.vizionality.com`, privacy policy
   `https://app.vizionality.com/privacy`, terms `https://app.vizionality.com/terms`. Authorized domains:
   `vizionality.com` and `<project-ref>.supabase.co`. Leave the logo empty (a logo asks for brand verification, which
   can't pass with a `supabase.co` domain).
4. Data Access: add `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile` only (all non-sensitive).
5. Audience: Publish app, so it's In production (no verification needed for these scopes).
6. Clients, Create client, Web application, name `Supabase sign-in`. Authorized JavaScript origin
   `https://app.vizionality.com`; authorized redirect URI: the Callback URL Supabase shows under Google
   (`https://<project-ref>.supabase.co/auth/v1/callback`). Create, then copy the client ID and secret.
7. Supabase dashboard, Authentication, Sign In / Providers, Google: replace Client IDs with the new client ID and
   paste the new Client Secret. Save.
8. Test in a private window: Continue with Google with an account that already exists. It should land in that same
   account. Optionally sign up with a spare Google account: it should pass through the welcome page (delete that test
   account afterwards in Supabase, Authentication, Users).
9. Back in the main project (the one with `GOOGLE_OAUTH_CLIENT_ID`): Google Auth Platform, Clients. If its client
   lists the `supabase.co` callback, remove that redirect URI; if a separate client only served sign-in, delete it.
   Then Branding: if Authorized domains lists `<project-ref>.supabase.co`, remove it, leaving `vizionality.com`.
   Until step 7 is saved, sign-in still uses the old client, so do this step last.

Adding redirect URIs after verification means verifying again, so finish this before you submit.

### 3. Analytics and ad tags ran inside the app (fixed)

Google Tag Manager, the Meta Pixel and click tracking were mounted in the root layout, so with `NEXT_PUBLIC_GTM_ID`
or `NEXT_PUBLIC_META_PIXEL_ID` set they ran on every signed-in page, whose addresses and buttons carry data from Google
(Google Ads customer IDs, campaigns, search terms, landing pages), and on client portal links, team invites and the
unsubscribe page, whose addresses carry tokens. The Pixel sends page addresses to Meta, an advertising platform, and
Limited Use forbids passing Google data to advertising platforms.

Now the tags load only on the public pages listed in `TAGGED_PAGES` (`src/lib/tags.ts`): home, blog, landing pages,
privacy, terms and `/welcome`, and only in a browser tab whose first page was one of them. On those pages every link
to another page of the site loads it in full, so the tags never carry over into the app, and the Pixel doesn't follow
page changes. Every page is sent with `Referrer-Policy: strict-origin`, so a tagged page opened from the app, a sign-in
link or an unsubscribe link reads only `https://app.vizionality.com/` as its referrer, never the address with
the Ads account ID or token. The sign-up conversion fires from `/welcome`, which a new account sees once, right after
signing up and before it has connected anything from Google. The sign-up and sign-in pages have no tags, since
passwords are typed there. The privacy policy's "Analytics and advertising tags" section says all this. For the
review, nothing else is needed; if the GTM container has triggers for the removed in-app events `first_utm_saved` or
`bulk_builder_used`, delete them.

### 4. BigQuery links created by the old test button

Integrations, Google Analytics used to have a "BigQuery export (Test)" button that linked the client's GA4 property
to the app's own BigQuery project with a daily export of raw GA4 events. Nothing used that export, and the button is
now removed. Check whether anyone clicked it:
- In each client's GA4 property: Admin, Product links, BigQuery links. Delete any link to the app's project.
- In the app's BigQuery project: delete any dataset named `analytics_<property id>`. (The `attribution` dataset is
  the tracking snippet's, and stays.)

### 5. Verify the domain

Verify `vizionality.com` (Google checks the top domain, not `app.vizionality.com`) in Google Search Console
with a DNS TXT record, signed in as someone who is an Owner or Editor of the Google Cloud project.

### 6. Tidy the OAuth clients

The demo video must cover every OAuth client in the project. Delete clients you don't use, and keep localhost and
Vercel preview redirect URIs in a separate development project.

### Done: `analytics.edit` is asked for only when needed

Connecting Google asks only for Analytics and Search Console, read only. `analytics.edit` is asked for on its own
(incremental authorization, like Google Ads) the first time someone marks a key event: the card offers an admin
"Allow in Google", which asks for that scope alone for the client's GA4 login, so most logins never grant it, which
Google prefers. Logins connected before this change already granted it and aren't asked again. It adds one consent
screen to the video (step 5).

## What to enter in Google Auth Platform

**Branding**
- App name: the name on the homepage, `UTMBuilder` (the header shows `UTMBuilder`; Google compares them).
- User support email: the address on `/privacy`.
- Logo: 120 x 120 px, square, PNG or JPG, up to 1 MB.
- Application home page: `https://app.vizionality.com`
- Privacy policy: `https://app.vizionality.com/privacy`
- Terms of service: `https://app.vizionality.com/terms`
- Authorized domains: `vizionality.com`
- Developer contact: your email.
- Click Verify branding, then Publish branding. The automatic check takes minutes; a review takes 2 to 3 business
  days. Data access can only be submitted once branding is published.

**Audience:** External, In production.

**Clients:** one web client. Authorized JavaScript origin `https://app.vizionality.com`; redirect URI
`https://app.vizionality.com/api/ga4/oauth/callback` only.

**Data Access:** add the scopes in the table above, paste the justifications below and add the video's link.

**Verification Center:** submit, then answer reviewer emails quickly (they reply to the developer contact). A
sensitive scope review takes about 10 business days, a restricted one about 6 weeks; neither is guaranteed.

## Scope justifications

Paste one per scope. Google asks why a narrower scope wouldn't work.

**`https://www.googleapis.com/auth/analytics.readonly`**
> UTMBuilder is a reporting dashboard for marketing agencies. After an admin connects Google Analytics, the app lists
> the GA4 properties the login can access so the admin can pick one for each client, then runs Analytics Data API
> reports to show users, sessions, key events, traffic sources, campaigns and landing pages in the app's dashboards,
> monthly client reports, campaign performance table and alerts, and, on its Audiences page, the results of the
> property's own audiences and of Google's age, gender and interest groups (totals per group only). Reports are read when a page opens and aren't
> stored. This is the narrowest scope that lists properties and reads GA4 reports; the app changes nothing with it.

**`https://www.googleapis.com/auth/analytics.edit`**
> Used only by the "Mark as key event" button. When a property has no key events, the Conversions card suggests the
> property's own events that look like conversions (for example generate_lead), and an analyst can click "Mark as key
> event" on one. The app then calls the Admin API keyEvents.create for that single event. The scope isn't asked for
> when Google is connected: it's requested on its own, with incremental authorization, only the first time someone
> marks a key event and an admin clicks "Allow in Google", so logins that never mark one never grant it.
> analytics.readonly can't create key events and no narrower scope can; the app changes nothing else in Google
> Analytics.

**`https://www.googleapis.com/auth/webmasters.readonly`**
> Shows the client's Google Search Console results on the app's SEO dashboard and in monthly client reports: clicks,
> impressions, click-through rate and position by query, page, country, device and date, plus the list of sites so
> the admin can pick one per client. It's the read-only Search Console scope, the narrowest available.

**`https://www.googleapis.com/auth/adwords`**
> Asked for separately, only when an admin connects Google Ads. A nightly sync uses GoogleAdsService.searchStream to
> read campaign performance, search terms and image assets for the accounts the admin links to a client, shown on
> the app's Google Ads report, its Search Terms page (search terms that spend without converting) and its Media Library.
> It also reads each audience's results (remarketing and customer lists, interest, in-market and custom segments, age
> and gender, as totals per group) and the account's audience list names and sizes, for the app's Audiences page;
> results are kept 120 days.
> For accounts the admin marks as Google Ad Grants accounts, it also reads the structure of their enabled Search
> campaigns (ad groups, ads, keywords with their Quality Score, sitelinks, location targeting and bids) for the Ad
> Grants Health page, which checks it against the program's rules; that snapshot is replaced at each sync.
> For every other linked account, it reads the account's settings for the Campaign Audit page, which scores them
> against the agency's audit list: auto-tagging, call reporting, the tracking template and optimization score; each
> enabled campaign's networks, bidding, ad rotation, location options, end date, ad schedule, languages and locations;
> its ad groups, keywords (match type and Quality Score), ads (counts of headlines and descriptions, ad strength,
> approval), the kinds of assets it uses and the account's conversion actions. SELECT queries only; that snapshot is
> replaced at each sync.
> When an admin allows it for a client, a campaign plan can ask Claude to pick which of those images suit its ad
> groups: Claude gets small copies of the images with their names, sizes and the campaign and ad group each runs in,
> never their results, and the plan (and the client's review link for it) shows the images picked.
> The Google Ads API has only this scope, so there's nothing narrower. Two writes, each only after a person clicks
> and confirms a dialog listing the campaigns: Pause on a search term adds that negative keyword with
> CampaignCriterionService (Undo removes only negatives the app added); and an admin's Fix on the Campaign Audit
> changes one campaign setting with CampaignService (the location option to Presence, or a missing tracking template
> to the agency's expected one), recorded with the old value so Undo can put it back. Nothing is changed
> automatically.

## Demo video

Upload to YouTube as unlisted. Record in English with the Google consent screen set to English, and keep the browser's
address bar visible. Zoom in on the address bar on each consent screen so the `client_id=` in the URL can be read.
Narrate or caption each step. Before recording, remove the app's access for the Google login you'll use at
`myaccount.google.com/connections`, so each consent screen asks for its own permissions (logins connected before the
app stopped asking for `analytics.edit` up front already allowed it, and step 5 wouldn't ask).

1. The homepage, `https://app.vizionality.com`, and its Privacy Policy link in the footer.
2. Sign in to the app.
3. Integrations, Google Analytics, Connect. Show the consent screen with the address bar and the permissions listed
   (Analytics and Search Console, read only), then Allow.
4. `analytics.readonly`: pick a property, then the Dashboard showing GA4 data, Campaign Performance and a monthly
   report.
5. `analytics.edit`: on a property with no key events, the Conversions card's suggestions; click "Mark as key event";
   the card says Google needs to allow it once; "Allow in Google" opens the second consent screen (address bar
   visible) asking only to edit Google Analytics; Allow; back on the dashboard, "Mark as key event" again; then the
   same event marked as a key event in GA4 (Admin, Events).
6. `webmasters.readonly`: Integrations, Search Console; pick a site; the SEO dashboard.
7. `adwords`: Integrations, Google Ads, Connect Google Ads (the third consent screen, address bar visible; Google may
   ask for a passkey or 2-Step Verification, which is fine to show). Load Ads accounts, link one, Sync now. The Google
   Ads tab with data, the Media Library, then the Search Terms page: Pause a term, the confirm dialog listing the
   campaigns, Confirm; the negative keyword in Google Ads; Undo; the keyword gone. Use a test campaign.
8. Ask AI on a dashboard card and a report summary (data sent to Anthropic, described in the privacy policy). Then a
   campaign plan's Write with Claude panel: as an admin, "Let it see them", the confirm box saying what goes to
   Anthropic, "Let Claude see them", then Pick images and the images Claude picked in the plan.
9. Integrations, Disconnect; then `myaccount.google.com/connections` showing the app's access removed.
10. The privacy policy's "Data from Google APIs" section and its Limited Use statement.

Every OAuth client in the project and every consent flow (Analytics and Search Console, marking key events, then
Google Ads) must appear.

## Limited Use and AI

- The privacy policy carries Google's Limited Use statement, lists what each scope reads and what the app does with
  it, and says what goes to Anthropic, only when someone on the team uses Ask AI, a report summary or a campaign
  plan's Pick images.
- Limited Use allows transfers for user-facing features the user asked for. Ask AI and report summaries only run when
  someone clicks them. A one-line note next to those buttons ("Sends this card's numbers to Anthropic's Claude") would
  make the consent explicit; consider adding it before you submit.
- Campaign plan image picks send Google Ads images to Anthropic only for clients where an admin turned it on, after a
  confirm box that says what's sent (small copies with names, sizes and where each runs, never results) and that any
  admin can turn it off; the switch and each change are in the activity log. Off by default, so uploads alone are
  sent until then.
- Training: Google user data may not be used to train or improve foundational models. Anthropic's commercial terms
  (effective June 17, 2025) say "Anthropic may not train models on Customer Content from Services."
- Google Ads policy for agencies may require written consent from your clients before their Ads performance data goes
  to a third party. Not confirmed for AI services; a line in your client agreements saying you use AI tools to analyze
  campaign results covers it.

## Sources

- Sensitive scope verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- Brand verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification
- Verification requirements: https://support.google.com/cloud/answer/13464321
- Verification FAQ: https://support.google.com/cloud/answer/13463817
- Restricted scopes: https://support.google.com/cloud/answer/13464325
- Unverified apps and user caps: https://support.google.com/cloud/answer/15549945
- Data Access page: https://support.google.com/cloud/answer/15549135
- Google API Services User Data Policy: https://developers.google.com/terms/api-services-user-data-policy
- Google Ads credentials and scope: https://developers.google.com/google-ads/api/docs/productionize/secure-credentials
- Google Ads third-party policy: https://support.google.com/adspolicy/answer/6169371
- Supabase Google sign-in: https://supabase.com/docs/guides/auth/social-login/auth-google
- Supabase custom domains: https://supabase.com/docs/guides/platform/custom-domains
- Anthropic commercial terms: https://www.anthropic.com/legal/commercial-terms
