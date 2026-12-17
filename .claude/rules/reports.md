---
paths:
  - "src/lib/client-report*.ts"
  - "src/lib/use-print-title.ts"
  - "src/components/reports/**"
  - "src/components/portal/**"
  - "src/app/**/reports/**"
  - "src/app/api/reports/**"
---
<!-- Spec for Reports and the client portal's monthly reports, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Reports (/c/<slug>/reports)
- A client's month of results, to send them: GA4, the month's goals, Search Console, Google Ads, Meta Ads, donations
  and form submissions (nonprofits) and the posts that went out, each against the month before and the same month a year earlier (while the month is under way, its days so far
  against the same days of both). Sidebar, Reporting (every role); `/reports` redirects to the client;
  `?month=YYYY-MM` opens a month (this month back 36 months; default last month). `components/reports/ClientReport.tsx`
  and `ReportSummary.tsx`; pure helpers in `lib/client-report.ts` (unit-tested), the reads in `lib/client-report-data.ts`.
- `GET /api/reports?month=` (any team member who can see the client, and portal links for a month shown in the portal;
  computed on read, never stored): days in the client's time zone (its GA4 property's, else its Google Ads accounts',
  else UTC), from the month's first complete day. GA4 with the client's bot filter: totals, day by day against the
  month before, and the top 10 channels, source / mediums, campaigns and landing pages with their change. The goals as
  on the Monthly goals card. Search Console: totals, top searches and pages (it keeps 16 months, so older months leave
  it out). Google Ads from the synced rows only (never a Google Ads request; the accounts in the currency most of them
  use, the campaigns with the most spend). Both stop at their own last complete day, and then the month before and a
  year earlier count as many days (`periodsThrough`): Search Console's last day of final data, at least 4 days back
  (`gscThrough`), and the day before the oldest Google Ads sync. The page, print, portal, Claude's text and the CSV (a
  Dates row for a source that stops early) say so, and a source with no complete day of the month yet says it's
  waiting (Open setup for Google Ads only). Content's posted drafts and the Social posts rows with a Posted date in the
  month (up to 100), each with GA4 sessions and key events by its utm_content from the day before it went out, and the
  UTM links built in the Bulk Builder in those days by campaign. A source that isn't set up is listed once at the end
  ("Not in this report"); one that fails says so with Try again, and such a report isn't kept in the browser's cache.
- Meta Ads (after Google Ads; `readMeta` in `lib/client-report-data.ts`, `metaSummary`, `meta` on the report, optional
  for reports cached before it): from the synced `meta_ads_campaign_daily` rows only (never a Meta request), like
  Google Ads: the ad accounts in the currency most of them use, from the first day all of them have rows through
  the day before the oldest sync (`metaDataEnd`), so the month before and a year earlier count as many days. Tiles:
  spend, link clicks, leads, cost per lead, and purchases and ROAS when any of the three periods has purchases; the
  campaigns with the most spend (objective, spend and its change, link clicks, leads, cost per lead). Claude's text
  (`reportDataText`), the CSV (Meta Ads and Meta Ads campaigns rows) and the portal (`clientIssue` source `meta`)
  include it; a client without linked ad accounts lists it under "Not in this report".
- Donations (nonprofit clients only, after Meta Ads; `readDonations` in `lib/client-report-data.ts`,
  `donationsReport` in `lib/donation-report.ts`, `donations` on the report, missing for other clients and on reports
  cached before it): the app's stored donations (no platform request; days in UTC), in the currency most use. Tiles:
  raised, donations, donors, first-time donors, recurring, each against the month before and a year earlier (no
  data when there were no donations then); the 10 campaigns that raised the most with their change; and, when the
  client has Google Ads or Meta linked, cost per donor by channel (`summarizeRoi`, as on the Donations page) with
  its change against the month before. Claude's text, the CSV (Donations, Donation campaigns and Cost per donor
  rows) and the portal (`clientIssue` source `donations`) include it; a client without any donations lists it
  under "Not in this report".
- Form submissions (nonprofit clients only, after Donations; `readForms` in `lib/client-report-data.ts`,
  `formsReport` in `lib/form-report.ts`, `forms` on the report): the stored submissions (no CRM request; days in
  UTC). Tiles: submissions, supporters, new supporters against the month before and a year earlier; by kind of form
  and the 10 campaigns that brought the most, with their change; cost per sign-up by channel (cost per new
  supporter and its change) when Google Ads or Meta is linked. Claude's text, the CSV (Form submissions, by kind,
  Form campaigns and Cost per sign-up rows) and the portal (`clientIssue` source `forms`) include it; a nonprofit
  without submissions lists it under "Not in this report".
- Google Maps (Home services clients only, after Google search): the latest "Your place on Google Maps" read from the
  SEO tab, whenever it was, with its date and area (`readLocal` in `lib/client-report-data.ts`, `local` on the report,
  never a SearchApi request): found on how many searches, best spot, rating and reviews, and each search's spot with
  the top business, then up to 3 "How to move up" steps (`moveUpAdvice`, without "pick your listing"). Not in the
  summary or the CSV.
- Summary at the top: `client_reports` (migration `20261015_client_reports.sql`, RLS-no-policies, only
  `lib/client-report-store.ts` queries it), one per client and month: the text (up to 6,000 characters), who wrote or
  edited it and when, and the last day of data it was written from (a note says when the report has run on since).
  `POST /api/reports/summary` (analyst+, JSON only, 5 a minute per person) is one Claude call (the route's `MODEL`,
  server-side fallbacks, effort low) that streams JSON lines: `text` pieces, then `done` with the saved summary, or
  `error`. Claude reads only the app's compact text of the numbers (`reportDataText`: the comparisons, the segments
  that moved most across more GA4 breakdowns, Search Console's movers, goals, ads and posts), writes in plain words for
  the client and invents nothing. It finishes and saves if the page closes (`after`), gets until 8 seconds before the
  route's 60-second limit, and counts against the monthly AI budget (`ai_usage`, feature `report_summary`; cut off
  part way, at the most it can have cost: `cutUsage`). `PATCH` saves a summary someone wrote or edited and `DELETE`
  removes it; these and Claude's send the version they read (`expectedUpdatedAt`; 409 with theirs, shown under the
  editor). `GET` gives the month's summary, whether Claude is set up and, for admins, the month's AI spend. Viewers
  read and copy it.
- Export (CSV): the report's numbers with the month before and the same month a year earlier (`reportCsv`).
- Client portal: analysts show a month in the client portal from the strip above the summary (`ReportShare.tsx`), and
  every active portal link of the client then lists it under Monthly reports (see Client portal), with the summary and
  live numbers. `client_report_shares` (migration `20261016_client_report_shares.sql`, RLS-no-policies, only
  `lib/client-report-store.ts` queries it): one row per client and month, who showed it and when. `GET
  /api/reports/share` (any team member: the months shown, and for analyst+ the client's active links, newest first)
  and `POST / DELETE` (analyst+, JSON only, `{ month }`). The strip says who showed it and when; Copy link copies the
  newest link opened on that month (`portalReportLink`), Stop showing takes it out; with no active link it says nobody
  sees it yet and links to the Client portal page. Viewers see the strip only for a month that's shown.
- Print (the header's Print button, `window.print()`, or the browser's own print): CSS only, no PDF library. The app's
  sidebar, header, month picker, share strip and summary controls leave the page; the summary prints once without its
  byline; section headings move to the next page with what follows; tables wrap long names instead of scrolling; the
  daily chart prints as a fixed 720 x 240 copy scaled to the page; notes switch to the client's wording (`clientIssue`
  for a source that couldn't load, `clientGoalNote` for a goal that can't be measured; no bot filter rules, syncs or
  app pages); "Not in this report", empty sections and links into the app are left out; "Prepared on <date>." ends it.
  `usePrintTitle` (`lib/use-print-title.ts`) names the saved PDF ("<client> report, <month>", `printTitle`) while
  printing.
