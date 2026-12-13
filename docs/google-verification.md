# Google OAuth verification

What to fix, what to enter in Google Cloud and what to record, so Google verifies the app's access to Google
Analytics, Search Console and Google Ads. Researched December 13, 2026; Google changes these pages often, so check
the linked sources when something looks different.

## Why verification is needed

The app asks for these Google permissions (`src/lib/google-oauth.ts`):

| Scope | Used for | Category |
| --- | --- | --- |
| `analytics.readonly` | Listing GA4 properties and every GA4 report | Sensitive (check on Data Access) |
| `analytics.edit` | Only "Mark as key event" | Sensitive (check on Data Access) |
| `webmasters.readonly` | Search Console sites and the SEO dashboard | Sensitive (check on Data Access) |
| `adwords` | Google Ads sync; Pause / Undo negatives | Sensitive or restricted: see below |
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

### 1. Sign in with Google goes through supabase.co

"Continue with Google" uses Supabase, so Google sends people back to `https://<project-ref>.supabase.co/auth/v1/callback`.
Google verifies the domain of every redirect URI in the project. `supabase.co` is on the public suffix list, so
Google would ask you to verify `<project-ref>.supabase.co` itself, which you can't.

First check: in Google Cloud, Google Auth Platform, Clients, open each OAuth client and look at its authorized
redirect URIs. If the project that holds the Analytics, Search Console and Ads client also lists a `supabase.co`
callback, pick one fix:

- **A. Move sign-in to its own Google Cloud project** (free, no code change, recommended to start). Create a project
  with only `openid`, `email` and `profile`, make a web client with the `supabase.co` callback, put its client ID and
  secret in Supabase (Authentication, Sign In / Providers, Google) and remove the `supabase.co` URI from the main
  project. Projects that only ask for those three scopes don't need verification. Google's sign-in screen will name
  the `supabase.co` address rather than your app and logo, since branding can't be verified on that domain. Google
  gives an account the same ID in every project, so existing users keep their accounts.
- **B. Supabase custom domain** (a paid Supabase add-on, no code change). Serve Supabase from a subdomain such as
  `auth.vizionality.com`, then update `NEXT_PUBLIC_SUPABASE_URL` and the redirect URI. Sign-in then shows your own
  domain.
- **C. Google's sign-in button in the app** (code change, free). The app gets an ID token from Google itself and
  passes it to `supabase.auth.signInWithIdToken`, so no redirect goes through `supabase.co`.

Adding redirect URIs after verification means verifying again, so settle this before you submit.

### 2. Analytics and ad tags run inside the app

`SiteAnalytics` (Google Tag Manager and the Meta Pixel) and `ClickTracker` are mounted in the root layout
(`src/app/layout.tsx`), so when `NEXT_PUBLIC_GTM_ID` or `NEXT_PUBLIC_META_PIXEL_ID` is set they run on every
signed-in page too. Those pages carry data from Google in their addresses and buttons:
- `?account=<Google Ads customer ID>` on the Google Ads tab
- Signals links with a GA4 campaign or landing page in `?value=`
- Impact Test links with Google Ads asset IDs in `?items=`
- buttons and links whose text is a campaign name, search term, image name or page path (`ClickTracker` sends up to
  120 characters of the clicked element's text to the dataLayer)

The Pixel sends the page address to Meta, an advertising platform, and Limited Use forbids passing Google data to
advertising platforms. Suggested fix (needs your OK, as it changes ad tracking): load the tags and `ClickTracker` only
on the public site (home, blog, landing pages, legal pages, sign-in and sign-up), and fire the sign-up conversion from
a short public welcome step right after sign-up instead of from inside the app. A new account hasn't connected
Google yet, so that step has nothing from Google to leak. Then update "Analytics and advertising tags" in the
privacy policy to say the tags run only on the public site.

### 3. BigQuery links created by the old test button

Integrations, Google Analytics used to have a "BigQuery export (Test)" button that linked the client's GA4 property
to the app's own BigQuery project with a daily export of raw GA4 events. Nothing used that export, and the button is
now removed. Check whether anyone clicked it:
- In each client's GA4 property: Admin, Product links, BigQuery links. Delete any link to the app's project.
- In the app's BigQuery project: delete any dataset named `analytics_<property id>`. (The `attribution` dataset is
  the tracking snippet's, and stays.)

### 4. Verify the domain

Verify `vizionality.com` (Google checks the top domain, not `utmbuilder.vizionality.com`) in Google Search Console
with a DNS TXT record, signed in as someone who is an Owner or Editor of the Google Cloud project.

### 5. Tidy the OAuth clients

The demo video must cover every OAuth client in the project. Delete clients you don't use, and keep localhost and
Vercel preview redirect URIs in a separate development project.

### Optional: ask for `analytics.edit` only when needed

`analytics.edit` is asked for at every Google connection but used only by "Mark as key event". Asking for it the
first time someone clicks that button (the way Google Ads is asked for) means most people never grant it, which
Google prefers. It adds one more consent screen to the video.

## What to enter in Google Auth Platform

**Branding**
- App name: the name on the homepage, `UTMBuilder` (the header shows `UTMBuilder`; Google compares them).
- User support email: the address on `/privacy`.
- Logo: 120 x 120 px, square, PNG or JPG, up to 1 MB.
- Application home page: `https://utmbuilder.vizionality.com`
- Privacy policy: `https://utmbuilder.vizionality.com/privacy`
- Terms of service: `https://utmbuilder.vizionality.com/terms`
- Authorized domains: `vizionality.com`
- Developer contact: your email.
- Click Verify branding, then Publish branding. The automatic check takes minutes; a review takes 2 to 3 business
  days. Data access can only be submitted once branding is published.

**Audience:** External, In production.

**Clients:** one web client. Authorized JavaScript origin `https://utmbuilder.vizionality.com`; redirect URI
`https://utmbuilder.vizionality.com/api/ga4/oauth/callback` only.

**Data Access:** add the scopes in the table above, paste the justifications below and add the video's link.

**Verification Center:** submit, then answer reviewer emails quickly (they reply to the developer contact). A
sensitive scope review takes about 10 business days, a restricted one about 6 weeks; neither is guaranteed.

## Scope justifications

Paste one per scope. Google asks why a narrower scope wouldn't work.

**`https://www.googleapis.com/auth/analytics.readonly`**
> UTMBuilder is a reporting dashboard for marketing agencies. After an admin connects Google Analytics, the app lists
> the GA4 properties the login can access so the admin can pick one for each client, then runs Analytics Data API
> reports to show users, sessions, key events, traffic sources, campaigns and landing pages in the app's dashboards,
> monthly client reports, campaign performance table and alerts. Reports are read when a page opens and aren't
> stored. This is the narrowest scope that lists properties and reads GA4 reports; the app changes nothing with it.

**`https://www.googleapis.com/auth/analytics.edit`**
> Used only by the "Mark as key event" button. When a property has no key events, the Conversions card suggests the
> property's own events that look like conversions (for example generate_lead), and an analyst can click "Mark as key
> event" on one. The app then calls the Admin API keyEvents.create for that single event. analytics.readonly can't
> create key events and no narrower scope can; the app changes nothing else in Google Analytics.

**`https://www.googleapis.com/auth/webmasters.readonly`**
> Shows the client's Google Search Console results on the app's SEO dashboard and in monthly client reports: clicks,
> impressions, click-through rate and position by query, page, country, device and date, plus the list of sites so
> the admin can pick one per client. It's the read-only Search Console scope, the narrowest available.

**`https://www.googleapis.com/auth/adwords`**
> Asked for separately, only when an admin connects Google Ads. A nightly sync uses GoogleAdsService.searchStream to
> read campaign performance, search terms and image assets for the accounts the admin links to a client, shown on
> the app's Google Ads report, its Campaigns page (search terms that spend without converting) and its Media Library.
> The Google Ads API has only this scope, so there's nothing narrower. The one write: when an analyst clicks Pause
> on a search term and confirms a dialog listing the campaigns, the app adds that negative keyword with
> CampaignCriterionService; Undo removes only negatives the app added. Nothing is changed automatically.

## Demo video

Upload to YouTube as unlisted. Record in English with the Google consent screen set to English, and keep the browser's
address bar visible. Zoom in on the address bar on each consent screen so the `client_id=` in the URL can be read.
Narrate or caption each step.

1. The homepage, `https://utmbuilder.vizionality.com`, and its Privacy Policy link in the footer.
2. Sign in to the app.
3. Integrations, Google Analytics, Connect. Show the consent screen with the address bar and the permissions listed,
   then Allow.
4. `analytics.readonly`: pick a property, then the Dashboard showing GA4 data, Campaign Performance and a monthly
   report.
5. `analytics.edit`: on a property with no key events, the Conversions card's suggestions; click "Mark as key event";
   then the same event marked as a key event in GA4 (Admin, Events).
6. `webmasters.readonly`: Integrations, Search Console; pick a site; the SEO dashboard.
7. `adwords`: Integrations, Google Ads, Connect Google Ads (the second consent screen, address bar visible; Google may
   ask for a passkey or 2-Step Verification, which is fine to show). Load Ads accounts, link one, Sync now. The Google
   Ads tab with data, the Media Library, then the Campaigns page: Pause a term, the confirm dialog listing the
   campaigns, Confirm; the negative keyword in Google Ads; Undo; the keyword gone. Use a test campaign.
8. Ask AI on a dashboard card and a report summary (data sent to Anthropic, described in the privacy policy).
9. Integrations, Disconnect; then `myaccount.google.com/connections` showing the app's access removed.
10. The privacy policy's "Data from Google APIs" section and its Limited Use statement.

Every OAuth client in the project and every consent flow (Analytics and Search Console, then Google Ads) must appear.

## Limited Use and AI

- The privacy policy carries Google's Limited Use statement, lists what each scope reads and what the app does with
  it, and says what goes to Anthropic, only when someone on the team uses Ask AI or a report summary.
- Limited Use allows transfers for user-facing features the user asked for. Ask AI and report summaries only run when
  someone clicks them. A one-line note next to those buttons ("Sends this card's numbers to Anthropic's Claude") would
  make the consent explicit; consider adding it before you submit.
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
