import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { LegalPage } from "@/components/marketing/LegalPage";

const UPDATED = "December 21, 2026";
const USER_DATA_POLICY = "https://developers.google.com/terms/api-services-user-data-policy";

export const metadata: Metadata = pageMetadata({
  title: "Privacy Policy",
  template: true,
  description:
    "What Vizionality UTM Builder collects, how it uses, stores, shares and protects it, including data from Google APIs, and the choices you have.",
  path: "/privacy",
});

// Keep this page true to what the code does: when a change adds data, a
// provider, a Google permission or a place data goes, update the matching
// section here in the same change.
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated={UPDATED}>
      <p>
        This policy explains what Vizionality (&ldquo;we&rdquo;, &ldquo;us&rdquo;) collects when you use
        Vizionality UTM Builder (the &ldquo;Service&rdquo;): this website and the app you sign in to. It
        covers what we do with that information, who we share it with, how we protect it, how long we keep
        it and the choices you have, including for data we receive from Google APIs such as Google
        Analytics, Google Search Console and Google Ads.
      </p>

      <h2>The short version</h2>
      <ul>
        <li>
          We use data from your Google accounts only to give you and your team the Service&rsquo;s
          features, such as dashboards, reports, alerts, the daily email and the AI answers you ask for.
        </li>
        <li>We never sell it, use it for advertising or use it to train AI models.</li>
        <li>
          We change something in a Google account only when someone on your team clicks a button that
          makes that change.
        </li>
        <li>We only read from Meta ad accounts and never change anything in them.</li>
        <li>Our analytics and advertising tags run only on our public pages, never in the app.</li>
        <li>You can disconnect Google or Meta at any time and ask us to delete your account.</li>
      </ul>

      <h2>Information we collect</h2>

      <h3>Your account</h3>
      <p>
        We collect your email address and, if you sign in with Google, the name and profile picture Google
        shares with us. If you sign up with an email address and password, our sign-in provider (Supabase)
        stores the password in hashed form, and we never see it. We also keep when your account was
        created and last signed in, and your settings, such as whether the daily email is on.
      </p>

      <h3>Billing</h3>
      <p>
        When an account owner subscribes, Stripe, our payment provider, collects the card and billing details
        on its own pages, and we never see the card number. We keep the account&rsquo;s Stripe customer and
        subscription IDs, the plan, its status and its renewal, trial and cancellation dates, so we know what
        the account can use. If you start a free trial, we email you before it ends and keep a record of which
        of those emails went out.
      </p>

      <h3>Your team</h3>
      <p>
        If you invite people, we keep their email addresses, roles, the clients they can see and whether
        they can approve content. An activity log records changes made in the account, such as a new team
        member, a connected data source or a changed goal: what changed, for which client, who made the
        change and when.
      </p>

      <h3>What you create</h3>
      <p>
        Clients (names and websites), UTM links and Bulk Builder projects, UTM options, campaign names,
        campaign plans (their campaigns, budgets, keywords and ad text, the images picked for them from the
        Media Library, team notes, the brief the AI writes from, who changed their status and when, and their launch steps: who ticked each one and when, notes
        and the steps your team adds), dashboard layouts and pages, monthly goals, bot filter
        rules, saved tests and scans, content drafts with their approval notes, brand voice settings and facts
        about each client&rsquo;s business, and images you upload to the Media Library. We store these in our database so your team sees the same thing, and your browser keeps a
        copy of the builder data so pages open quickly.
      </p>

      <h3>Clients who review a campaign plan</h3>
      <p>
        When your team sends a campaign plan to a client, we save that version of the plan, without the team
        notes or the brief, and make a review link for it, with a password if your team sets one (stored
        hashed, never as typed). Anyone with the link and its password can read the latest version sent,
        comment on it, suggest new wording and approve it or ask for changes, without an account. We keep the
        name they type, what they write, their decision and when, and when the link was last opened. We
        don&rsquo;t ask for their email address, their IP address is used only to limit abusive traffic and
        isn&rsquo;t stored with what they write, and we don&rsquo;t email them: your team shares the link.
        Their decisions also show in your account&rsquo;s activity log, and all of this is deleted with the
        plan. Your team can also delete any comment sooner, which removes it from the review link too.
      </p>

      <h3>Data from your Google accounts</h3>
      <p>
        If you connect Google Analytics, Google Search Console or Google Ads, we read data from them.{" "}
        <a href="#google-data">Data from Google APIs</a>, below, sets out what we read, why, and how we
        store, share, protect and delete it.
      </p>

      <h3>Data from your Meta ad accounts</h3>
      <p>
        Connecting Meta is optional. An admin on your team logs in with Facebook Login for Business, which
        asks Meta for the <code>ads_read</code> and <code>ads_management</code> permissions. We use them only
        to read ad accounts and their results: we never create, change or delete ads. Meta shows the
        permissions before anyone agrees. We keep:
      </p>
      <ul>
        <li>
          The access token Meta gives us (which, because of <code>ads_management</code>, could change ads,
          so we treat it as sensitive), encrypted on our servers with a key only our servers hold, with the
          Meta login&rsquo;s ID and name and when the token runs out (about 60 days). It is never sent to
          your browser, and each request to Meta is signed with our app secret.
        </li>
        <li>
          Which ad accounts each client shows: their IDs, names, currencies and time zones. To let an admin
          pick them, we read the list of ad accounts the login can see when the setup page opens, without
          storing it.
        </li>
        <li>
          Each linked ad account&rsquo;s results, copied into our database every night so reports load
          quickly: per campaign and day, its name and objective, spend, impressions, reach, clicks, link
          clicks, and the actions Meta counted (such as leads and purchases, with purchase value). Also, per
          day, the same totals split by where the ads showed (such as Facebook Feed or Instagram Reels), by
          age group and gender, and by region; Meta gives these only as totals for each group, never about a
          person, and we keep them 120 days. Ads, their text and images, and anything about any one person who
          saw them are not read.
        </li>
        <li>
          For Campaign Plans, each night, each linked ad account&rsquo;s image library: each image&rsquo;s ID,
          name, size and Meta&rsquo;s address for it, and whether an active ad uses it, replaced at each read.
          When a plan shows an image picked from it, your browser (or your client&rsquo;s, on a review link)
          loads it straight from Meta&rsquo;s image host.
        </li>
        <li>
          For the Campaign Audit, each night (or when an admin clicks Audit now), the settings of each linked
          ad account&rsquo;s active campaigns, ad sets and ads: their names and IDs, objective, special ad
          category, end date, optimization goal, whether a pixel or dataset is attached, attribution
          setting, learning status, whether placements are automatic, whether each ad&rsquo;s link carries UTM
          parameters, each ad&rsquo;s review status, and each ad set&rsquo;s spend and frequency over the last 7
          days. We keep the latest read until the next one replaces it.
        </li>
      </ul>
      <p>
        We use this only to show your team the client&rsquo;s ad results in the Service. We never sell it,
        use it for advertising or use it to train AI models. An admin can disconnect Meta on the
        Integrations page at any time, which deletes the stored token straight away. You can also remove our
        app in your Facebook settings (Settings and privacy, Business integrations) or in Meta Business
        Settings.
      </p>

      <h3>Donations to your nonprofit clients</h3>
      <p>
        If your team connects a client&rsquo;s Givebutter, Donorbox or Bloomerang account (with an API key
        the client creates) or imports a CSV of donations, we keep, for each donation: its amount, currency and date, whether it
        recurs, the platform&rsquo;s ID for it and its campaign or appeal name, and the UTM fields the
        donation page link carried. We never keep donors&rsquo; names, emails, addresses or payment details.
        To count unique, first-time and returning donors, each donor&rsquo;s email is turned into a one-way
        code on our server (a keyed hash that can&rsquo;t be turned back into the email) and the email is
        discarded. Bloomerang&rsquo;s gifts carry its own donor ID instead of an email, so for Bloomerang that ID
        is turned into the same kind of one-way code. The API key (and, for Donorbox, which signs in with it,
        the email the client uses to sign in to Donorbox) is stored encrypted on our servers and used only to
        read donations; we never change anything in the client&rsquo;s account on the platform. An admin can disconnect it at any time,
        which deletes the key. Instead of sending the key to your team, the client can paste it on a private
        key request link an admin makes: it works once, for 7 days, needs no account, and we keep only a
        one-way hash of the link, when it was made, used or cancelled, and who made it. The totals (never
        single donors) appear on the client&rsquo;s monthly report, which your team can show the client
        through a portal link, and in the report summary&rsquo;s text sent to the AI.
      </p>

      <h3>Form submissions to your nonprofit clients</h3>
      <p>
        If your team connects a client&rsquo;s Engaging Networks account (with the private token the client
        creates, stored encrypted like an API key, with which of Engaging Networks&rsquo; regions holds the
        account), we read, each night, its petitions, messages and calls to officials, surveys, data capture
        forms, email sign-ups and e-cards from the last days, and keep, for each submission: when it was made,
        the kind of form, the page&rsquo;s ID and name, the appeal code, the UTM fields the page link carried
        and whether the supporter was new that day. The file Engaging Networks sends also holds supporters&rsquo;
        names, emails and addresses: we drop them as it&rsquo;s read and never keep them. Each supporter&rsquo;s
        email (or, without one, Engaging Networks&rsquo; supporter ID) becomes the same kind of one-way code as
        donors&rsquo;, to count unique and new supporters. We only read: the token could also import data into
        the account, and we never use it for that. An admin can disconnect it at any time, which deletes the
        token, and the client can paste it on a key request link as above. Your team can also import older
        submissions from an Engaging Networks export file: your browser reads the file and sends us only the
        fields above and each supporter&rsquo;s email, which becomes the one-way code and isn&rsquo;t kept. The
        totals (never single supporters) appear on the client&rsquo;s monthly report and in the report
        summary&rsquo;s text sent to the AI.
      </p>

      <p>
        The same goes for a client&rsquo;s EveryAction account: with the API key and application name the
        client gets from EveryAction (stored encrypted), we read its online form submissions (not
        contributions) from EveryAction&rsquo;s export, keep the same details for each, and drop names, emails
        and addresses as the file is read. Each supporter&rsquo;s email, or without one EveryAction&rsquo;s
        supporter ID, becomes the one-way code. We only read; an admin can disconnect it at any time, which
        deletes the key.
      </p>
      <p>
        And for a client&rsquo;s Action Network account: with the API key the client creates (stored encrypted),
        we read its form submissions, petition signatures, letter campaign messages and survey responses, and
        which supporters are new, keeping the same details for each (Action Network&rsquo;s source code in place
        of UTM fields). We don&rsquo;t read supporters&rsquo; names, emails or addresses: Action Network&rsquo;s
        supporter ID becomes the one-way code. We only read; an admin can disconnect it at any time, which
        deletes the key.
      </p>

      <h3>Visitors to your clients&rsquo; websites</h3>
      <p>
        If you add our attribution snippet to a website, it records visits and conversions for that
        client: a random visitor ID kept in the visitor&rsquo;s browser, the page they landed on (its path,
        without the query string), where the visit came from (the campaign&rsquo;s source, medium and
        name, or the referring site&rsquo;s domain), the type of ad click ID in the link (for example
        &ldquo;gclid&rdquo;, never its value), the time, and the conversions the site reports (the
        event&rsquo;s name, value, currency and transaction ID). It doesn&rsquo;t collect names, email
        addresses or other contact details, and IP addresses are used only to block abusive traffic, never
        stored with this data. Where the site uses Google consent mode, the snippet waits until the visitor
        allows analytics storage and stops if they withdraw it. We keep this data in Google BigQuery in the
        United States and delete it after 2 years. We process it on behalf of our customer, who is
        responsible for telling the site&rsquo;s visitors about it and for any consent the law requires.
      </p>

      <h3>Logs and bot protection</h3>
      <p>
        Our hosting provider (Vercel) records each request to the Service, including the IP address,
        browser type, the address requested and the time, and keeps these logs for a short period so we
        can run the Service, fix problems and stop abuse. On the email sign-up and sign-in forms,
        Cloudflare Turnstile checks that you&rsquo;re a person, using information about your browser and
        device.
      </p>

      <h3>Analytics and advertising tags</h3>
      <p>
        When we turn them on, Google Tag Manager (which runs Google Analytics, Google Ads, Microsoft Clarity
        and the OpenAI ads pixel) and the Meta Pixel load on our public pages only: the home page, the blog, our landing pages, this privacy policy and the terms,
        and the welcome page you see once, after creating an account. They never load in the app, on the
        sign-up and sign-in pages, in client portal links, in campaign plan review links, in team invites or
        on the unsubscribe page, so they never see your password, your clients, data from your Google
        accounts or anything you do in the app.
      </p>
      <p>
        They show us how people find the Service and when someone creates an account. Google and Meta
        receive the address of the page you&rsquo;re on, the site you came from (for our own pages, only
        our site&rsquo;s name, never the page), information about your browser and device, and these
        events: using the home page&rsquo;s try-it builder (with the link, when you copy one), and,
        on the welcome page, that an account was created, whether with email or Google, with a random ID
        that stands for the account, which product&rsquo;s page you signed up from and whether you started
        a free trial. Google also receives which links and buttons are clicked
        on those pages. The tags set their own cookies.
      </p>
      <p>
        <strong>Microsoft Clarity</strong>{" "}
        shows us how people use those pages, through heatmaps and
        recordings of visits: the pages you see, your mouse movements, clicks and scrolling. What you type
        into a form is hidden before anything is sent. We use this to improve our pages. Microsoft may also
        use it for security and advertising, as its{" "}
        <a href="https://privacy.microsoft.com/privacystatement" target="_blank" rel="noopener noreferrer">
          privacy statement
        </a>{" "}
        explains.
      </p>
      <p>
        <strong>The OpenAI ads pixel</strong>{" "}
        tells us whether our ads in ChatGPT lead to new accounts. It runs
        only on the welcome page, where it tells OpenAI that an account was created on our site. If you
        came from one of those ads, it can also send the ad&rsquo;s click reference. We don&rsquo;t send
        OpenAI your name, your email address or the random ID that stands for your account.
      </p>

      <p>
        <strong>Competitor Ads.</strong>{" "}
        When someone on your team follows a competitor, we save the name
        they give it and the competitor&rsquo;s public Facebook page, Google advertiser or website, and, each
        time they click Refresh, that competitor&rsquo;s public ads from the Meta Ad Library and the Google
        Ads Transparency Center (text, images, links and dates). We read them through SearchApi, which gets
        only those names, IDs and websites. When an admin turns on the weekly watch for a client, the
        Service reads that client&rsquo;s competitors this way once a week on its own, and keeps the ads that
        are new since the read before (for the alerts and the daily email) until the next read. To suggest competitors, the Service lists a client&rsquo;s top
        Google Ads search terms of the last 30 days (or, without any, asks the AI for likely searches from the
        client&rsquo;s name, website, sector and its homepage&rsquo;s title and description) for your team to
        edit; only when someone clicks Find who advertises are those searches, up to 5, and the area they
        type or pick from the places the client&rsquo;s Google Ads campaigns target sent to SearchApi, which runs them on Google and returns the ads shown. Nothing else about you,
        your clients or their data goes to SearchApi.
      </p>

      <p>
        <strong>Who ranks for your searches.</strong>{" "}
        For a client whose sector is Home services, when someone on your team clicks Refresh on the SEO tab,
        the Service takes the client&rsquo;s top 5 Search Console searches of the last 28 days (leaving out
        its own name) and sends those searches, and the area your team types, to SearchApi, which runs them
        on Google and returns the first page of results. We keep those searches and results until the next
        Refresh. Nothing else from Search Console goes to SearchApi. The same 5 searches, each with the area
        your team types, also go to SearchApi for Google Maps when someone clicks Refresh on &ldquo;Your
        place on Google Maps&rdquo;; we keep the businesses listed (names, ratings, review counts and
        websites) until the next Refresh, and the monthly report shows the latest read. To pick the
        client&rsquo;s own Google listing, the name your team types and the area go to SearchApi, and we keep
        the listing picked (its Google ID, name, address, categories, rating, review count and location)
        until your team changes or clears it.
      </p>

      <h2>How we use information</h2>
      <ul>
        <li>
          To run the Service: show your data to you and your team, build links and reports, send alerts and
          the daily email, and do what you ask for.
        </li>
        <li>To keep it secure: sign you in, check for bots, limit abusive traffic and investigate problems.</li>
        <li>To contact you about your account or the Service.</li>
        <li>
          To understand how people find and use our public website, to measure our own advertising and to
          improve the Service.
        </li>
        <li>To comply with the law.</li>
      </ul>
      <p>We use data from Google APIs only as described in the next section.</p>

      <h2 id="google-data">Data from Google APIs</h2>
      <p>
        Vizionality UTM Builder&rsquo;s use and transfer to any other app of information received from
        Google APIs will adhere to the{" "}
        <a href={USER_DATA_POLICY} target="_blank" rel="noopener noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>
      <p>
        Connecting Google is optional. An admin on your team connects a Google login and picks which Google
        Analytics property, Search Console site and Google Ads accounts each client uses, and Google shows
        the permissions on its consent screen before anyone agrees.
      </p>

      <h3>What we access</h3>
      <ul>
        <li>
          <strong>Sign in with Google</strong>: your name, email address and profile picture, to create
          your account and show who you are.
        </li>
        <li>
          <strong>Google Analytics, read only</strong> (<code>analytics.readonly</code>): the Analytics
          accounts and properties your Google login can see, so you can pick one for each client, and
          reports for the property you pick: users, sessions, views, engagement, events and key events,
          revenue, traffic sources and campaigns, landing pages, devices, browsers, screen sizes,
          locations down to the city, the audiences set up in the property, and the age, gender and
          interest groups Google reports (only as totals for each group; Google hides small ones).
        </li>
        <li>
          <strong>Google Analytics, edit</strong> (<code>analytics.edit</code>), asked for separately and
          only the first time someone on your team marks a key event, for that client&rsquo;s Google
          login: used for one thing only. When someone on your team clicks &ldquo;Mark as key event&rdquo;
          next to one of the property&rsquo;s events, we mark that event as a key event. We don&rsquo;t change
          anything else.
        </li>
        <li>
          <strong>Google Search Console, read only</strong> (<code>webmasters.readonly</code>): the sites
          your login can see and, for the site you pick, clicks, impressions, click-through rate and average
          position by search query, page, country, device and day.
        </li>
        <li>
          <strong>Google Ads</strong> (<code>adwords</code>), asked for separately and only when you connect
          Google Ads: the Ads accounts your login can reach, including through manager accounts, and for the
          accounts you link to a client, campaign names and daily results (cost, impressions, clicks,
          conversions and conversion value), search terms, and image assets with their results and where
          they&rsquo;re used, how each audience the ads use performed (remarketing and customer lists,
          interest, in-market and custom segments, and age and gender groups, as totals per group) and
          the names and sizes of the account&rsquo;s audience lists. For an account your team marks as a Google Ad Grants account, we also read
          the structure of its active Search campaigns (ad groups, ads, keywords with their Quality Score,
          sitelinks, location targeting and bids) to check it against the program&rsquo;s rules. For every
          other account, we read its settings for the Campaign Audit: the account&rsquo;s auto-tagging, call
          reporting, tracking template and optimization score; each active campaign&rsquo;s networks, bidding,
          ad rotation, location options, end date, ad schedule, languages, locations and custom parameters; its
          ad groups (with their custom parameters),
          keywords (match type and Quality Score), ads (how many headlines and descriptions, ad strength and
          approval), which kinds of assets it uses, and the account&rsquo;s conversion actions (name, status,
          category and windows). Each of these copies is replaced at each sync. Google offers no read-only permission for Google Ads. We change something in
          an Ads account in these cases only, each after someone on your team clicks and confirms it: Pause
          or Undo on the Search Terms page adds or removes that negative keyword in the campaigns the
          confirmation lists; and Fix on the Campaign Audit (admins only) changes one setting on the
          campaigns it lists (the location option to &ldquo;Presence&rdquo;, or a missing tracking template to
          the one your team expects). We keep a record of each such change (the campaign, the old and new
          value, who and when). Since December 2026 there is a third case, also after someone confirms it (admins
          only): Create in Google Ads on a campaign plan&rsquo;s Launch tab sends Google the plan&rsquo;s new Search
          campaigns (their settings, ad groups, keywords, ads and assets) and Google makes them, paused, in the
          account picked; it never changes existing campaigns, and we keep which campaign it made, who and when.
          On the same card, Turn on and Pause (admins only, Turn on after a confirmation that names the
          campaign&rsquo;s budget) change only the status of a campaign Create made; to show that status, we read
          those campaigns&rsquo; status, serving state, start date and budget from Google when the card opens, and while one is
          paused, the account&rsquo;s conversion actions that are on (name, whether primary, category) to warn before
          Turn on when none is primary, without keeping any of it. Nothing is changed automatically. A campaign plan&rsquo;s Google Ads Editor file is a download that your
          team imports into Google Ads Editor and posts themselves: we don&rsquo;t send it to Google.
        </li>
        <li>
          <strong>Your Google email address</strong> (<code>openid</code>, <code>email</code>): to show
          which Google login is connected.
        </li>
      </ul>

      <h3>How we use it</h3>
      <p>
        Only to provide the features you see in the Service: the dashboards and reports, Campaign
        Performance, a campaign plan&rsquo;s results against its budget, the SEO dashboard, Signals, alerts
        and bot detection, the Campaigns and Media Library pages, monthly goals, the Donations page&rsquo;s cost
        per donor (Google Ads cost against a nonprofit client&rsquo;s donations), the client portal pages and
        campaign plan review links you share, the AI answers, report summaries and campaign plan image picks
        your team asks for (see <a href="#ai">AI features</a>), and the daily email. We don&rsquo;t use it for
        advertising, we don&rsquo;t sell it, and we don&rsquo;t use it to train AI or machine learning
        models, ours or anyone else&rsquo;s.
      </p>

      <h3>How we store and protect it</h3>
      <ul>
        <li>
          The refresh token Google gives us, which lets the Service read the data above, is stored only on
          our servers and never sent to your browser.
        </li>
        <li>
          Google Analytics and Search Console data is read from Google when you open a page and isn&rsquo;t
          stored, except for the names and IDs of the properties and sites you pick, values you choose to
          import into UTM Options, AI answers and report summaries (which quote numbers), the alerts the
          Service finds, the record of what each daily email listed, and, for Home services clients, the
          top 5 Search Console searches saved with who ranks for them on Google and Google Maps.
        </li>
        <li>Google Ads data is copied into our database every night so reports load quickly.</li>
        <li>
          Images from your Google Ads accounts are resized and cached by our hosting provider for up to 31
          days. When the AI picks a campaign plan&rsquo;s images from them, our server makes small copies to
          send, keeps those only in memory for a short while, and saves with the plan just which images were
          picked, their names and the AI&rsquo;s reasons, until the plan is deleted.
        </li>
        <li>
          Our database is encrypted at rest, the tables that hold Google data can be read only by our
          servers, and inside the Service only people on your team see a client&rsquo;s data, limited to
          the clients and role an admin gives them.
        </li>
        <li>
          Our staff don&rsquo;t read this data unless you ask us to (for example, for support), it&rsquo;s
          needed for security (such as investigating a bug or abuse), the law requires it, or it has been
          aggregated and anonymized for our internal operations.
        </li>
      </ul>

      <h3>How we share it</h3>
      <p>We don&rsquo;t transfer it to anyone except:</p>
      <ul>
        <li>
          To provide the features above: to the service providers that run the Service for us (see{" "}
          <a href="#sharing">How we share information</a>), to Anthropic when someone on your team asks an
          AI question, asks for a report summary or asks the AI to pick a campaign plan&rsquo;s images from
          a client&rsquo;s Google Ads images (only once an admin has allowed that for the client), to Resend
          to send the daily email, and to the people you share a client portal link or a campaign plan review
          link with.
        </li>
        <li>For security, such as investigating abuse.</li>
        <li>To comply with the law.</li>
        <li>As part of a merger, acquisition or sale of our business, and only after asking for your consent.</li>
      </ul>
      <p>We never give it to advertising platforms, data brokers or information resellers.</p>

      <h3>How long we keep it and how to delete it</h3>
      <ul>
        <li>
          An admin can disconnect a Google login on the Integrations page at any time. We ask Google to
          revoke our access and delete the stored token straight away, and no more data is read with it. You
          can also remove our access in your Google Account at{" "}
          <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">
            myaccount.google.com/connections
          </a>
          .
        </li>
        <li>
          Google Ads data we copied is deleted once the Ads account is no longer linked to any client.
          Search terms, image results and audience results are deleted after 120 days, and our log of requests to Google Ads
          (which account, when and whether it worked) after 30 days.
        </li>
        <li>Everything else we keep from Google is deleted when you ask us to delete it or your account.</li>
      </ul>

      <h2 id="ai">AI features</h2>
      <p>
        Some features use VizionIQ&rsquo;s AI, which runs on an AI model made by Anthropic. We send Anthropic only what a feature
        needs, and only when someone on your team uses it:
      </p>
      <ul>
        <li>
          <strong>Campaign name suggestions</strong>: the description you type.
        </li>
        <li>
          <strong>Content drafts</strong>: the topic, key points, link and campaign you enter, and the
          client&rsquo;s brand voice settings and facts about its business.
        </li>
        <li>
          <strong>Campaign plans</strong>: the plan, the brief your team writes for it, the client&rsquo;s
          name, website, organization type and sector, the names of its GA4 audiences and Google Ads
          audience lists (names only, never their numbers), brand voice settings and facts about its business, and the past plan you pick for
          the AI to follow. To import a Word document, your browser reads the file and sends only its text:
          we save the plan made from it, not the document. When someone asks the AI to pick the plan&rsquo;s
          images, it also gets small copies of the images uploaded to the client&rsquo;s Media Library, with
          their names, sizes, channels, campaigns and statuses, and, only if an admin has allowed it for that
          client, small copies of the images in the client&rsquo;s linked Google Ads accounts, with their
          names and sizes, the campaign and ad group each one runs in now or whether it ran in the last 90
          days, and whether Google made it, and of the images in its linked Meta ad accounts, with their names
          and sizes and whether an active ad uses each one. Never their results (impressions, clicks, spend or
          conversions), and nothing else from Google Analytics, Search Console, Google Ads or Meta.
        </li>
        <li>
          <strong>Ask AI</strong> on a dashboard card: your question and a summary the Service makes of the
          numbers behind the card, such as Google Analytics figures for the dates in question, what changed
          by channel, source or page, Google Ads totals, and the social posts and UTM links your team made
          around those dates.
        </li>
        <li>
          <strong>Ask AI on the Meta Ads tab</strong>: your question, the client&rsquo;s name and a summary
          of its synced Meta ad results for the dates in question and the period before: totals, the days,
          the campaigns that moved most (their names and goals) and the placements, age groups and regions
          that moved most. These answers aren&rsquo;t saved.
        </li>
        <li>
          <strong>Ask AI for a chart</strong> in an empty space on a dashboard: only the chart you describe
          and the list of charts and metrics the dashboard offers. No numbers: the chart the AI picks is drawn
          from Google Analytics by the Service.
        </li>
        <li>
          <strong>Competitor suggestions</strong>, when a client has no Google Ads search terms: the
          client&rsquo;s name, website and sector, and its homepage&rsquo;s title and description.
        </li>
        <li>
          <strong>Report summaries</strong>: a summary of the month&rsquo;s numbers from Google Analytics,
          Search Console, Google Ads and Meta ads (spend, link clicks, leads, purchases and the campaigns with
          the most spend), for a nonprofit client its donation totals (raised, donations, donors, the
          campaigns that raised the most and cost per donor; never single donors) and form submission totals
          (by kind of form and campaign, and cost per sign-up), the client&rsquo;s goals
          and the posts that went out.
        </li>
      </ul>
      <p>
        We save the answers and drafts in your account so your team can see them again. Anthropic&rsquo;s
        commercial terms don&rsquo;t allow it to train its models on what we send, and we don&rsquo;t use
        your data to train AI models either. Please don&rsquo;t type sensitive personal information into
        these features.
      </p>

      <h2 id="sharing">How we share information</h2>
      <p>We don&rsquo;t sell personal information. We share it only as described here:</p>
      <ul>
        <li>
          <strong>Your team</strong>: people you invite see the clients an admin gives them access to.
        </li>
        <li>
          <strong>People you share with</strong>: a client portal link shows that client&rsquo;s
          dashboards, SEO data and the monthly reports you choose to anyone who has the link (and its
          password, if it has one) until you turn it off. A campaign plan&rsquo;s review link shows the
          latest version your team sent of that plan, with the images picked for it from the Media Library
          (including any from the client&rsquo;s Google Ads accounts), and the comments on it, to anyone who has the link (and
          its password, if it has one) until you turn it off or replace it; your team&rsquo;s replies there
          show the replier&rsquo;s name, if they set one, never an email address. A shared Bulk Builder
          project can be opened by anyone signed in to the Service who has its link.
        </li>
        <li>
          <strong>Service providers</strong> that run the Service for us and may use information only to do
          that:
          <ul>
            <li>Supabase: database, sign-in and file storage</li>
            <li>Vercel: hosting, logs and image caching</li>
            <li>Google Cloud (BigQuery): attribution tracking data</li>
            <li>Anthropic: AI features</li>
            <li>Resend: the daily email (your email address and what the email lists)</li>
            <li>SearchApi: reading competitors&rsquo; public ads for Competitor Ads (their names, IDs and websites, and the searches and area your team sends to find them), Google results for the SEO tab, and, when someone clicks Find customer questions in Content or Campaign Plans, the topic typed there</li>
            <li>Cloudflare: bot checks on the sign-in forms</li>
            <li>Stripe: subscriptions and payments (the account owner&rsquo;s billing details and card)</li>
          </ul>
        </li>
        <li>
          <strong>Google, Meta, Microsoft and OpenAI</strong>, when the analytics and advertising tags are on, from our public
          pages only, as described above.
        </li>
        <li>
          <strong>The law and safety</strong>: when the law requires it, or to protect the rights, property
          or safety of our users, the public or us.
        </li>
        <li>
          <strong>Business transfers</strong>: if Vizionality is part of a merger, acquisition or sale of
          assets, information may be transferred as part of it. We&rsquo;ll ask for your consent before data
          from Google APIs is transferred.
        </li>
      </ul>
      <p>Our providers may process information in the United States and other countries.</p>

      <h2>Cookies and browser storage</h2>
      <p>We use these cookies, which the Service needs to work:</p>
      <ul>
        <li>Supabase sign-in cookies, which keep you signed in.</li>
        <li>
          <code>lastClient</code>, which remembers the last client you opened (1 year).
        </li>
        <li>
          <code>ga4_oauth_state</code> and <code>ga4_oauth_return</code> (the page to come back to), while
          you connect a Google account or allow it to mark key events (10 minutes).
        </li>
        <li>
          A cookie that remembers you entered the password of a client portal link or a campaign plan review
          link (30 days).
        </li>
        <li>
          <code>welcome_next</code>, which remembers the page to open after the welcome page you see once,
          after creating an account (10 minutes), and <code>welcome_done</code>, set only if we
          couldn&rsquo;t save that you&rsquo;ve seen it, so it doesn&rsquo;t show again (30 days).
        </li>
        <li>
          <code>signup_product</code>, which remembers which product&rsquo;s page you came from while you
          continue with Google (1 hour).
        </li>
      </ul>
      <p>
        Your browser also stores a copy of your builder data and a few settings, such as chart choices,
        whether you&rsquo;ve taken the tour, that a new account was reported once and whether you chose the light or dark look, and, while the tab is open, the text of a document you imported
        into a campaign plan. The copy of your builder data is marked with a one-way code made from your
        account&rsquo;s ID: if someone else signs in on that browser, it&rsquo;s removed as soon as the app
        answers for them, and none of it is saved to their account. Changes that haven&rsquo;t saved to your
        account yet stay in the open tab, which asks before you leave it. Signing out removes the builder
        data and what the tab kept from your browser. On a campaign plan review page, it remembers the name
        the reviewer typed.
        When they&rsquo;re on, the analytics and advertising tags set
        their own cookies on our public pages. You can block or delete cookies in your browser settings, but
        you can&rsquo;t sign in without the sign-in cookies.
      </p>

      <h2>How long we keep information</h2>
      <ul>
        <li>
          Your account, your team and what you create: until you delete it in the Service or ask us to
          delete your account.
        </li>
        <li>Data from Google APIs: as described above.</li>
        <li>The activity log: 2 years.</li>
        <li>
          Records of the daily emails sent: 90 days. The record of when the daily email last went through
          your account and checked each client: until your account is deleted.
        </li>
        <li>Attribution tracking data: 2 years.</li>
        <li>Competitor Ads: a competitor&rsquo;s ads until the next Refresh replaces them, and the competitor until your team removes it.</li>
        <li>
          Meta: the token until an admin disconnects Meta or reconnects (which replaces it), and which ad
          accounts each client shows until your team changes them or the client is deleted. An ad
          account&rsquo;s copied results are deleted at the next nightly sync once no client shows it.
        </li>
        <li>
          Form submissions: until the client is deleted.
        </li>
        <li>
          Donations: until your team removes the imported ones or the client is deleted. A refunded donation
          from a connected platform is removed at the next nightly read.
        </li>
        <li>Server logs: a short period set by our hosting provider.</li>
      </ul>
      <p>
        When we delete your account, we delete the information it holds. Copies in our providers&rsquo;
        backups are removed as those backups expire.
      </p>

      <h2>Your choices and rights</h2>
      <ul>
        <li>Disconnect Google, or remove our access in your Google Account, at any time.</li>
        <li>
          Turn the daily email off on your Account page, or with the unsubscribe link in any daily email.
        </li>
        <li>
          Turn off client portal links on the Client portal page, and a campaign plan&rsquo;s review link on
          the plan&rsquo;s Review tab.
        </li>
        <li>Edit or delete drafts, uploads and the other things you create.</li>
        <li>
          Email us to get a copy of your information, correct it or delete your account. Depending on where
          you live, you may have other rights, such as objecting to how we use your information or
          complaining to a data protection authority.
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        Connections to the Service use HTTPS. Our database, file storage and BigQuery data are encrypted at
        rest, Google tokens and our other secrets stay on our servers, and every request checks the
        person&rsquo;s role and the clients they can see. No system is perfectly secure, so keep your
        password private and tell us right away if you think your account has been misused.
      </p>

      <h2>Children</h2>
      <p>
        The Service is for businesses. It isn&rsquo;t directed to children under 13, and we don&rsquo;t
        knowingly collect information from them.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        We may update this policy and will change the &ldquo;Last updated&rdquo; date above. If we change
        how we use data from Google APIs, we&rsquo;ll tell you and ask for your consent before using it in
        the new way.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about this policy or your data? Email us at{" "}
        <a href="mailto:admin@vizionality.com">admin@vizionality.com</a>.
      </p>
    </LegalPage>
  );
}
