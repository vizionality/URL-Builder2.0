---
paths:
  - "src/lib/form-submissions*.ts"
  - "src/lib/engaging-networks.ts"
  - "src/lib/everyaction.ts"
  - "src/lib/action-network.ts"
  - "src/components/forms/**"
  - "src/app/**/form-submissions/**"
  - "src/app/api/form-submissions/**"
---
<!-- Spec for Form submissions (nonprofit clients); loads when this code is read or edited. -->

### Form submissions (/c/<slug>/form-submissions)
- A nonprofit client's petitions, messages and calls to officials, surveys, data capture forms, email sign-ups and
  e-cards from its CRM, matched to campaigns by the UTM fields the page link carried. Sidebar, Reporting, after
  Donations, only for nonprofit clients (`onlyFor`); `/form-submissions` redirects to the client; opened for another
  client, the page says it's for nonprofits. `components/forms/FormSubmissionsReport.tsx`; pure logic in
  `lib/form-submissions.ts` (`summarizeSubmissions`, `asRoiRows`), unit-tested.
- Any CRM: each reader maps its own form codes to a shared `FormKind` (petition, message, call, survey, signup, form,
  ecard, other) and hands over `Submission`s; `source` names the CRM (`FORM_SOURCES`). Engaging Networks is the
  first; another CRM adds a reader and widens the source check.
- Data (migration `20270105_form_submissions.sql`, RLS-no-policies, only `lib/form-submissions-store.ts` queries
  it): `form_submissions`, per client, source and the CRM's ID: when (UTC), the form kind and the CRM's code, the
  page's ID and name, `supporter_key` (the donor code: HMAC of the lowercased email with DONATIONS_KEY, else of the
  CRM's supporter ID), whether the supporter was new (their record created the day they submitted), the appeal code
  and utm_source, medium, campaign, content, term. Never names, emails or addresses. The same migration lets
  `donation_connections` and `donation_key_requests` hold Engaging Networks.
- Engaging Networks (`lib/engaging-networks.ts`, read-only, from its developer docs): the connection lives with the
  donation platforms (`PLATFORM_INFO.engagingnetworks`, kind `forms`; the Donations setup page, titled "Donations and
  forms", and its key request links). The client's private token (a Super Admin makes it under Account settings,
  Tokens) is stored encrypted like an API key, with the region that accepted it (`findEnRegion`: us, us2 or ca, a
  one-day read each) in place of a login. GET `https://<region>.engagingnetworks.app/ea-dataservice/export.service`
  with `token`, `startDate` and `endDate` (MMDDYYYY, days in US/Eastern), `type=standardcsv` and `configTypes` for
  the form codes only (`EN_FORM_TYPES`: PET, ETT, TWT, CTT, SVY, EMS, DCF, ECF; not email broadcasts, question
  answers, unsubscribes or donations). Errors come back as a 200 with an `ERROR` line (a token error is a
  reconnect); a network error's text is never passed on, as the address holds the token; files over 40 MB are
  refused. Columns by header name (any delimiter): Supporter ID, Supporter Email, Date Created, Campaign Number,
  Campaign Type, Campaign ID (the page name), Campaign Date and Time (Eastern, `easternToIso`), Campaign Data 35
  (appeal code), External Reference 1 to 5 (utm_source to utm_term; when the export has none, Test and connect
  says to turn them on under API Options). A row's ID is its supporter, page, code and time. Names, emails and
  addresses in the file are dropped as it's read. The service reaches back 31 days: the first read takes them all
  in one request, then each night the last 7 (`lib/donations-sync.ts`, the donations cron).
- EveryAction (`lib/everyaction.ts`, read-only, from its API docs; migration `20270107_everyaction.sql` widens the
  platform and source checks and adds `donation_connections.pending_job`): the application name (as the login,
  `loginKind` name) and the API key (`<GUID>|1`), HTTP Basic to `https://api.securevan.com/v4`; the key needs
  Changed Entity Export access, which EveryAction grants. Test and connect lists the export's fields (GET
  `/changedEntityExportJobs/fields/ContactsOnlineForms`). A sync collects the job an earlier one started (`pending_job`:
  its ID and window start, `pendingJob` / `setPendingJob`, read apart from the other columns so connections still load
  before the migration), else starts one (POST `/changedEntityExportJobs`, resource ContactsOnlineForms, changed
  since the last read less a day, at most 89 days back; `requestedFields` are the account's fields this reader knows,
  `wantedFields`) and checks it up to 3 times, 5 seconds apart; a job not ready by then is collected at the next sync
  (the first time, the status stays pending and Test and connect says so). Complete: the CSV files are downloaded from
  the links it gives (https, without the key) and read by column name (`EA_COLUMNS`, compared without case or
  punctuation: the export's names come from each account's API and aren't documented, so Test and connect reports
  which columns it read for form name, date and form type, whether it has UTM columns and which it lacks,
  `columnReport`). The form type (or name) gives the kind (`eaKind`; contribution, ticket, membership and payment
  forms are left out); the supporter code is from the email, else the VAN ID; new when a new-contact column says so;
  the source code is kept as the appeal code; times with no offset are read as UTC. Synced through the job's
  `dateChangedTo`.
- Action Network (`lib/action-network.ts`, read-only, from its API docs; migration `20270108_action_network.sql`
  widens the platform and source checks): the API key (a partner feature) in the `OSDI-API-Token` header to
  `https://actionnetwork.org/api/v2`; Test and connect reads one page of forms (`anCheck`). A read takes the people
  created since the window start (to tell new supporters: a person created the day they submitted), then for each of
  `AN_ACTIONS` (forms' submissions as form, petitions' signatures as petition, letter campaigns' outreaches as
  message, surveys' responses as survey; not events or donations) the actions, most recently changed first, and each
  one's items with `filter=created_date gt '<day>'`, 25 a page. No UTM fields exist: the referrer data's source code
  (`?source=`) is the appeal code, so cost per sign-up can't match these to ads. The supporter code is from the
  person's ID (no email is read). At most 60 requests a read, 200 ms apart (`AN_MAX_REQUESTS`): beyond that the read
  is cut short (truncated). 90 days the first time, then the last 7.
- The page (`GET /api/form-submissions`, any team member, not share links, up to 5 years; days in UTC): tiles
  (submissions, supporters, new supporters) against the period before, cost per sign-up (when Google Ads or Meta
  is linked: `summarizeRoi` on `asRoiRows`, so the same matching as cost per donor; spend in the currency most of
  the client's linked ad accounts use, `adSpend` with no currency), submissions by day, by kind, by page and by
  campaign (the utm_campaign, else the page name). Export (CSV of the campaigns).
- Import older history (analysts, the page's "Import older history"): an Engaging Networks transactions export with
  the standard column names (the nightly read reaches back only 31 days). The browser reads it (`readEnRows` in
  `lib/form-submissions.ts`, the shared one-pass `parseDelimited`, any delimiter; up to 50 MB and 100,000 form
  rows; says which needed column, Campaign Type or Campaign Date, is missing) and sends only the form rows' kept
  cells, 5,000 a request, to `POST /api/form-submissions/import` (JSON only, 30 a minute), which makes each a
  submission with `enSubmission` (the same as the nightly read, so the same IDs: days both cover count once) and
  turns the email into a supporter code. Activity `sources.forms_imported`.
- Monthly goals (`goals.md`): form submissions and new supporters from forms, for nonprofits.
- Monthly Report (`reports.md`): a Form submissions section for nonprofits.
- Not yet (backlog): Engaging Networks donations, more CRMs (Salesforce, Neon), matching source codes to ad
  campaigns by name.
