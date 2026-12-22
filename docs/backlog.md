# Backlog

Open items and parked plans, so a new session can pick up where the last one stopped. Update it when something is
done or newly parked. Last updated Dec 21, 2026.

## The owner's to-do (outside the code)

- Plans and billing: done and live (Dec 17). Migrations run, live Stripe products, prices, portal and webhook set
  up, and a real $50 Essentials payment tested end to end, then refunded. Account owners on a trial, Essentials or
  Pro can subscribe on their own from the plans page or Billing; Managed is still set up by hand after a demo and
  invoiced (`docs/billing-setup.md`, "Paying by invoice instead"). VizionIQ has its own Stripe portal
  (STRIPE_PORTAL_CONFIGURATION, in Vercel since Dec 21), and the default one Beauty Match uses no longer shows
  VizionIQ's links or plan changes. Still open: which payment methods to allow.

- Trial reminder emails (Dec 21): run `supabase/migrations/20270112_trial_reminders.sql` in Supabase, and check that
  RESEND_API_KEY and EMAIL_FROM are in Vercel: no daily email has ever been recorded as sent. The first trials end
  around January 16, so the first reminder is due about January 9.

- Donations: DONATIONS_KEY is in Vercel (Dec 18). Next, on Integrations, Donations, paste a client's Givebutter API
  key or make a key request link for the client, and check what Test and connect reads.
- VizionIQ rename (Dec 17): in Google Cloud, Google Auth Platform, Branding, set the app name to VizionIQ (Google's
  verification compares it with the homepage); in Vercel, change EMAIL_FROM's name to VizionIQ if it still says
  UTMBuilder.
- Domain move, steps 5 and 6: redirect (308) `utmbuilder.vizionality.com` to `app.vizionality.com` and finish the
  switch (`docs/google-verification.md`, "Move the app to app.vizionality.com").
- Competitor Ads weekly watch: run `supabase/migrations/20261225_competitor_watch.sql` in Supabase.
- Competitor Ads: sign up at searchapi.io, add SEARCHAPI_API_KEY in Vercel and redeploy, and run
  `supabase/migrations/20261223_competitors.sql` in Supabase.
- Supabase Auth: set up custom SMTP, so sign-up and password emails come from your own domain.
- Google Cloud: check whether the OAuth consent screen is in Testing or In production.
- Google Cloud, Branding: `app.vizionality.com` now redirects to `https://vizionality.com/vizioniq`, and Google can turn
  down a home page that redirects. Choose the application home page before submitting; it must link to the same privacy
  policy as the Branding page.
- Submit the app for Google's verification (`docs/google-verification.md`).
- Test the team invite with your first client's owner before selling.
- Confirm Cloudflare Turnstile is set up (the site key in Vercel, the secret in Supabase Auth, Attack Protection).

## Next

### Campaign Plans: Create in Google Ads (built Dec 17, 2026)

The Launch tab's Create in Google Ads makes a plan's new Search campaigns in a linked Google Ads account, paused,
after an admin confirms: Check with Google first (validateOnly), then Create, one all-or-nothing googleAds:mutate
request per campaign (`lib/campaign-plan-google-ads.ts`, API v26). It sets Google Search only, people in its
countries, not EU political ads, bidding (Maximize clicks with its limit, Maximize conversions, Target CPA), the
language, negatives, sitelinks, callouts, snippets, ad groups, keywords and ads with pins. The owner runs
`supabase/migrations/20270111_campaign_plan_google_ads.sql`. Not yet run against a real account: the first run is
the owner's "VizionIQ: Google Search, Q1 2027" in Vizionality's account. Check the Google Cloud project's Google
Ads API access level (Explorer: 2,880 operations a day; a plan like the owner's is about 500 to check and 500 to
create). Later: Target ROAS, Maximize conversion value and Manual CPC; states and cities; promotions; analysts.
First real run Dec 17, 2026: both campaigns of the owner's plan made, paused, first try. Then (Dec 17): Create checks
every campaign with Google first and makes none unless all pass (one button; "Only check with Google" stays); the panel
fixes a blocked campaign's budget, bidding (Maximize clicks with an optional max CPC, Maximize conversions, Target CPA)
or countries on the spot and saves it to the plan; Google's errors read in plain words ("Headline 4 is longer than
Google allows (30 characters)"). Then (Dec 17): the card shows each created campaign's status as Google has it (read when the card
opens) with Turn on (a confirm that names its budget a day), Pause and Turn on all; it changes the status only.
Then (Dec 17): before Turn on, the card reads the account's conversion actions (live, while a campaign is paused)
and warns when none is primary, more strongly when the campaigns bid to conversions; the Turn on confirm repeats it.
Turning on before the start date is how a campaign starts on its own: Create sends the start date, and Google holds a
turned-on campaign until then, so the card reads it and says so ("Turn on (starts Dec 21, 2026)"); no scheduler in
VizionIQ (decided Dec 17: it would repeat Google's and add ways to fail). Next:
a deep link to each campaign in Google Ads (needs the account's ocid, which the app doesn't keep).

### Campaign Plans: the Google Ads Editor file (Dec 17, 2026)

The Launch tab's Editor file now carries each new Search campaign's settings (Google Search only, budget, dates,
bidding read from the plan's words, a language picked on the tab, countries), its sitelinks, callouts and structured
snippets, and the pins an ad's notes ask for. Still to do in Editor by hand: the location option (people in), the EU
political ads question, conversion goals, promotions, and locations that aren't countries. Not yet tried in Google
Ads Editor itself: import one plan and check every column lands (the column names come from Editor's help pages;
the snippet values' separator and the campaign negative's "Campaign Negative Phrase" type aren't documented there).
Google's web bulk upload reads a different format and is not supported.

### Audiences page (started Dec 15, 2026)

"Who gives, and how do we find more people like them?" Part 1 built: GA4 audiences, age, gender and interests
(`/c/<slug>/audiences`). Still to do, each with a plan first:
- Part 2 built: Google Ads audience results (audiences on ad groups and campaigns, age, gender) and the account's
  audience lists, read at each sync, kept 120 days, on the page's Google Ads card.
- Part 3 built: GA4 audiences show whether the ads use them, suggestions (Grow, Bid up, Cut back, Find more like
  them) by rules with the numbers behind each, and Claude in Campaign Plans gets the audience names (no numbers).
  Not built: picking a plan and ad group to put an audience into (the page copies the name instead).

### 1. Use less Claude

- Done Dec 15, 2026: `CLAUDE.md` is down to about 160 lines (from 1,360); each feature's spec moved word for word into
  `.claude/rules/<area>.md`, loaded only when that area's code is read or edited, with a map in `CLAUDE.md`.
  `test/no-dashes.test.ts` checks the moved files. Keep new specs in the area's file, not in `CLAUDE.md`.
- Decided Dec 15, 2026: multi-agent reviews and workflows only when the owner asks (a rule in `CLAUDE.md`). The app's
  AI stays on the most capable model: the last 90 days cost $0.39 in all (9 calls: Campaign Plans $0.33, Ask AI
  $0.04, Content $0.02, none for campaign name suggestions or report summaries), so a cheaper model would save cents
  and cost quality. Look again once clients use it for real.

### 2. Nonprofits first: Google Ad Grants and paid accounts (from Dec 16)

The first niche is nonprofits. Most have both a Google Ad Grants account and paid accounts (Google Ads, Meta), so
the app serves both. Build in this order, and bring a plan before writing code for each (what changes, what's
stored, how it splits into PRs):

1. The Google Ad Grants page. Part 1 built (December 2026): the Ad Grants switch on the Google Ads setup page and the
   Ad Grants Health page (sidebar) (CTR, conversions and grant use by month from the synced data, plus the rules to check by
   hand). Part 2 built: the account structure checks (Quality Score 1 or 2, single-word keywords, ad groups, sitelinks,
   location targeting, the $2 cap, ads per ad group as advice), read at each sync. Part 3 built: the hand checklist's
   ticks with how often each is due, and Ad Grants alerts (CTR, conversions, structure, checklist due) on the Anomalies
   tab and in the daily email.
2. The Onboarding page, nonprofit path first. Part 1 built (December 2026): the organization type and sector per
   client, the setup checklist, nonprofit steps, and Claude in Campaign Plans told the type. Still to do: what the
   answers change on dashboards, goals, reports, default layouts and UTM Options, and sector warnings in the plan
   checks (see below).
   Campaign Audit (December 2026), for every client's accounts that aren't Ad Grants accounts, from the team's audit
   script: part 1 built (the reads at each sync, the Account and Campaigns scorecards, the expected tracking template
   per client, Audit now; Ad Grants Health in the sidebar only for nonprofits). Fix built: admins change a failing
   campaign's location option to Presence, or its missing tracking template to the expected one, in Google Ads after a
   confirm (the owner allowed this second write on Dec 16, 2026; Undo, the list of changes and the expected template
   setting were taken off the page the same day, at the owner's request). Part 2 to build: the Ad group
   (ads per group, dominant match type against the campaign's name, lowest Quality Score, keywords, audiences,
   targeting), Ads (15 headlines, 4 descriptions, ad strength, approval), Extensions (asset counts by type, sitelinks,
   images) and Conversions (each action, its windows) scorecards, from the same snapshot.
3. Donations from nonprofit CRMs and donation platforms. Part 1 built (Dec 18): the Donations page (nonprofit
   clients), Givebutter read-only with the client's API key (nightly), CSV import with Givebutter, Donorbox and
   Bloomerang columns, donor codes instead of emails. Key request links (Dec 18): the client pastes their own key without an
   account. Donorbox and Bloomerang connections (Dec 18): Donorbox with its login email and API key (a paid
   Donorbox add-on) and its UTM fields; Bloomerang with a private key, gifts named by appeal, campaign or fund
   (no UTMs). Both untested against a live account: check the first Test and connect of each (Bloomerang's field
   names are from third-party clients). Cost per donor (Dec 18): Google Ads, Ad Grants and Meta spend against
   donations from their tagged ads, by channel and ad campaign, on the Donations page. On the monthly
   Report (Dec 18) with cost per donor, nonprofit clients only. Monthly goals for raised and new donors (Dec 18). Bloomerang appeals
   matched to ad campaigns by name for cost per donor (Dec 18). Next: the webhook and Ad Grants Health.
   Form submissions, part 1 (Dec 18): Engaging Networks (petitions, messages and calls to officials, surveys,
   forms, sign-ups, e-cards) read nightly with the client's private token, the Form submissions page and cost per
   sign-up; built for more CRMs (a shared form kind). Untested against a live account. Part 2 (Dec 18): monthly
   goals (form submissions, new supporters), the monthly Report section and importing older history from an
   export file. EveryAction (Dec 18): online form submissions from its Changed Entity Export,
   collected across syncs; its export column names are matched by name and reported at Test and connect, as
   they're not documented. Untested against a live account. Action Network (Dec 18): submissions, signatures,
   letter campaign messages and survey responses (source codes, no UTMs), up to 60 requests a read. Untested
   against a live account. Next: Engaging Networks donations, more CRMs (Salesforce, Neon), matching source codes
   to ad campaigns by name.
   Givebutter or Donorbox can send donations into Bloomerang: count each once.
4. Meta paid spend, read-only like Google Ads (LinkedIn later), so paid social shows beside the results. Part 1
   built (December 2026): connect Meta (Facebook Login for Business with ads_read and ads_management, used read-only, token encrypted) and pick each
   client's ad accounts on /integrations/meta-ads. Part 2 built: the nightly sync of daily campaign
   results (spend, reach, clicks, leads, purchases, every action type). Part 3 built: the Meta Ads dashboard tab and Meta on the monthly Report. Still
   to do: Ask AI on the tab's cards; then Meta on the Search Terms and Campaign Audit pages, with Google Ads / Meta
   tabs (owner's ask, Dec 16; more platforms later): both built (where and who; the Meta audit with tracking and
   UTMs, structure, delivery and approval, settings). Ask AI on the Meta Ads tab's cards built too (answers not saved). Meta
   ad images join Campaign Plans' Pick images (Dec 17). Meta paid spend is done; next platform: LinkedIn, when
   wanted. Waiting on Meta: the owner's business portfolio
   is restricted from advertising (review requested), so the app has no portfolio, Business Verification or App
   Review yet; until then only people with a role on the Meta app can log in.

#### Onboarding and Google Ad Grants

- Walk a new account through the integrations and set the app up for the organization:
  - Type: E-commerce, B2C, B2B, B2B with a sales team, Nonprofit. Some fit several (a shop that also sells
    wholesale): let them pick more than one, with one marked as the main one, which sets the main result.
  - Sector: health, finance, NGO, beauty, travel, and so on.
- Per client, not per account (an agency's clients differ): the Add client wizard asks too, and it can be changed
  later.
- The answers change real things, or it's just a survey:
  - what counts as the main result on dashboards, goals and reports (purchases and revenue,
    leads, donations);
  - the default dashboard layout, the monthly goals and UTM Options' starting sources and mediums;
  - what Claude suggests in Campaign Plans and Content (Shopping and Performance Max for e-commerce, LinkedIn for
    B2B, Google Ad Grants for nonprofits);
  - sector warnings in Campaign Plans' checks (health and finance ad policies, Meta's special ad categories).
- The walk-through reuses the Add client wizard (GA4, Search Console) and the Google Ads and Attribution setup pages,
  then inviting the team and setting goals, with a progress checklist.
- Google Ad Grants: for a nonprofit with Google Ads, ask whether each linked Google Ads account is an Ad Grants
  account (nonprofits often have a grant account and a paid one). A grant account gets a Google Ad Grants page with
  the requirements and whether it's on target or at risk of deactivation:
  - From the synced data: the account's CTR each calendar month against the 5% minimum (two months in a row under it
    deactivates the account: "On target", "At risk this month", "Under 5% last month"), conversions recorded each
    month, and how much of the $10,000 a month is used. The daily email can warn too.
  - New read-only Google Ads reads: keywords with Quality Score 1 or 2, single-word keywords (brand names and a few
    exceptions allowed), 2+ ad groups per campaign, 2+ ads per ad group, 2+ sitelinks, location targeting, and the
    $2 maximum cost per click unless the campaign uses Smart Bidding.
  - A checklist the team confirms, with reminders: the yearly program survey, logging in monthly and making a change
    at least every 90 days, the website rules, and conversions that mean something (not page views).
  - Checked December 2026: Google's current pages state the 5% CTR, the two months rule (deactivation until fixed;
    not reviewed until an account is 90 days old), 1 conversion a month and conversion-based bidding, the $329 a day
    budget, the survey, single-word keywords, Quality Score 1 or 2, 2 ad groups and 2 sitelinks. Not found on the
    current policy pages: the $2 bid cap (only in older program details) and the monthly login / 90-day change rule
    (kept in the hand checklist as advice). Rechecked Dec 15, 2026: Google's program basics page states the $2 cap for
    manual bidding, lifted for Maximize conversions, Target CPA and Target ROAS; 2 ads an ad group is now advice.
  - Before building: check Google's current Ad Grants policy (it changes), and update the privacy policy and
    `docs/google-verification.md` for the new reads. Nothing is ever changed in the Ads account.

#### Donations from nonprofit CRMs and donation platforms

- Why: nonprofits judge results by donations and donors, not sessions. Show donations, revenue, and first-time and
  recurring donors by campaign beside Ad Grants and paid spend: cost per donor, return on ad spend, and what the
  grant brought in. They feed Monthly goals and Reports too.
- Candidates (ask the first clients which they use, and build those first):
  - CRMs: Salesforce Nonprofit Cloud, Blackbaud Raiser's Edge NXT, Bloomerang, Neon CRM, Virtuous, DonorPerfect,
    Little Green Light, Bonterra (formerly EveryAction).
  - Donation platforms: GoFundMe Pro (formerly Classy), Givebutter, Donorbox, Fundraise Up, Give Lively.
- How: start with what works for every platform, a CSV import of donations and an incoming webhook (for Zapier or a
  platform's own webhooks), then read-only connections to the platforms the first clients use. Match donations to
  campaigns by the UTM fields the donation forms save (check each platform keeps them), which is where the UTM
  Builder's naming pays off.
- Read only, with as little donor data as the features need: amount, date, campaign fields, first-time or recurring.
  No names, emails or addresses unless a feature needs them. Update the privacy policy in the same PR.
- Sending donations back to Google Ads as conversions would help its bidding, but it's a write to the client's
  account, which How we work rules out today: the owner's call later.

## Parked

### Campaign Performance: removed (Dec 17)
- The page, its API route (`/api/campaigns/performance`) and sidebar item were removed on the owner's request; old
  links open the Dashboard. Shared helpers moved to `lib/campaign-metrics.ts` and `lib/use-report.ts`.

### SearchApi extras (built Dec 17)
- Built: who ranks for the client's searches and its Google Maps place (SEO tab, Home services), the weekly
  competitor watch, and Find customer questions in Content and Campaign Plans.

### Competitor Ads: next steps (built Dec 16)
- Add TikTok and LinkedIn (SearchApi didn't cover them when built), Google ad images (the creative endpoint), and a
  Google Sheets export. Verify the first real refresh: field names follow SearchApi's docs, checked only against them.

### Ask AI for a chart: next steps (built Dec 16)
- Let Claude add filters (a channel, campaign or page) to the card it picks, and offer Google Ads metrics from the
  synced data. Today it picks only from the GA4 chart menu.

### Screener rebuild (on hold since Dec 15)

Hidden on the owner's request (Dec 21): off the sidebar and plan cards, and old links open the Dashboard. To bring it
back: `components/screener/ScreenerReport.tsx` in the page, the item in `lib/nav.ts` with its line in
`lib/intro-tour.ts`, and its page in `lib/tiers.ts`.

The review found today's Screener mostly noise. On a client's daily Google Ads clicks per campaign, judged for each
day from Nov 7 to Dec 12, it flagged 173 of 288 campaign-days. In a simulation of campaigns where nothing changed it
flagged 74 to 92% of them (73 to 100% for a monthly email): its moving-average crossovers fire 64 to 70% of the time
at any volume, CUSUM fires on seasonal swings, and "% vs baseline" judges a single day.

The replacement, tested in that simulation and on that client's data, for one value and metric (`series` is daily
`{ value }` points, oldest first, with no gaps; `end` is the index of the last settled day):

```js
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
export function candidateAt(series, end) {
  if (end - 34 < 0) return null;
  const sum = (a, b) => { let s = 0; for (let i = a; i <= b; i++) s += series[i].value; return s; };
  // The last 7 days against the 28 before: the week's share of the 5 weeks against 1 in 5.
  const week = (e) => { const o = sum(e - 6, e); const b = sum(e - 34, e - 7); const n = o + b;
    return { o, exp: b / 4, z: n > 0 ? (o - n / 5) / Math.sqrt(n * 0.16) : 0 }; };
  const now = week(end);
  // Calibrate on this value's own past weeks (up to 52).
  const hist = [];
  for (let e = end - 7; e - 34 >= 0 && hist.length < 52; e -= 7) hist.push(week(e).z);
  let med = 0; let phi = 1.5;
  if (hist.length >= 8) { med = median(hist);
    const dev = hist.map((x) => x - med).sort((a, b) => a - b); const cut = Math.floor(dev.length * 0.05);
    const kept = dev.slice(cut, dev.length - cut); phi = Math.max(1, kept.reduce((s, x) => s + x * x, 0) / kept.length); }
  const z = (now.z - med) / Math.sqrt(phi);
  const change = now.exp > 0 ? now.o / now.exp - 1 : Infinity;
  let onDays = 0; for (let i = end - 34; i <= end - 7; i++) if (series[i].value > 0) onDays++;
  const regular = onDays >= 14;
  // A run of empty days, against the same weekdays in the 4 weeks before it.
  let run = 0; while (run < 28 && end - run >= 0 && series[end - run].value === 0) run++;
  let runExpected = 0; const runStart = end - run + 1;
  for (let i = runStart; i <= end && run > 0; i++) { const w = Math.ceil((i - runStart + 1) / 7);
    runExpected += median([0, 1, 2, 3].map((k) => series[i - 7 * (w + k)]?.value ?? 0)); }
  let kind = null;
  if (now.exp < 1 && now.o >= 10) kind = "new";
  else if (regular && (runExpected >= 10 || (now.exp >= 10 && now.o <= 0.05 * now.exp))) kind = "stopped";
  else if (Math.max(now.o, now.exp) >= 10 && Math.abs(z) >= 3 && Math.abs(change) >= 0.25) kind = change > 0 ? "up" : "down";
  return { flagged: kind !== null, kind, direction: change >= 0 ? "up" : "down", o: now.o, exp: now.exp, change, z, phi };
}
```

Results:

- Nothing changed: 0 to 2% flagged (seasonal 0 to 1%, a monthly email 3 to 12%).
- Stopped for a week: caught from 2 a day. Stopped for 3 days: caught from 5 a day.
- Down 40%: caught 39% of the time at 10 a day, 76% at 20, 97% and up from 50.
- Doubled: 93% at 5 a day, 99% and up from 10.
- New: 87% at 2 a day, 100% from 5.
- On the client's data it caught a campaign's drop (about 33 clicks a day to 8, around Oct 27) from the next day,
  with 48 flagged campaign-days instead of 173.

Changes planned but not tested yet (re-run the simulation after them):

- Stopped: drop `regular`, and judge both of its tests against the median of the same weekdays in the 4 weeks before
  (10 or more). That should end the monthly email's false Stopped (about 7% at 5 a day).
- A Down week at 5% of usual or less is labeled Stopped.
- Calibrate on ISO weeks from a weekly GA4 report, leaving out weeks with nothing in them or the 4 before.

The simulation: daily counts with negative binomial noise (K 40); weekday levels Sunday to Saturday 0.8, 1.12, 1.12,
1.1, 1.06, 0.98, 0.82; a two-season curve, 1 + 0.4 cos(4 pi (day of year - 121) / 365); a monthly email with 55%,
25% and 10% of its month on the 3 days after a send and a trickle after; 400 days, the last two only 35% and 90%
filled in; 300 runs at each of 0.5 to 300 a day.

What to build:

- One scan of campaigns, source / medium, landing pages and channels (the top 100 of each by sessions over the last
  35 days), for sessions and key events, with the client's bot filter and the property's time zone.
- Rows in plain words ("158 sessions in the last 7 days, usually 232"), flagged since (for Stopped, the last day with
  sessions), a 35-day mini chart, and hints: Google Ads spend and clicks for a campaign with that name, key events
  down while sessions held steady, low engagement that looks like bots.
- Links: the page itself, Signals' chart. Export.
- Remove the saved scans and the old settings; the `screener_scans` table can be dropped later.
- GA4: one batch for the top values, then a daily report (70 days) and a weekly report (56 ISO weeks,
  `isoYearIsoWeek`) for each dimension, filtered to those values.
- Later: feed the findings into the Anomalies tab and the daily email.

## Shelved (don't bring up unless the owner does)

- The AI privacy work.
