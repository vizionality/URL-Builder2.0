# Project: UTM Builder Dashboard

## Goal
An agency dashboard for building, standardizing and tracking UTM campaign URLs, with real reporting from GA4, Search
Console and Google Ads, AI help (Ask AI, Content drafts, campaign name suggestions) and a public marketing site.
`README.md` covers setup; this file is the spec.

## How we work
Standing rules from the owner, for every session:
- Changes go on a new branch, never straight to main. Show the diff and wait for an OK before committing. Open a pull
  request only when asked, and merge only when told.
- Never print, log or commit secrets (API keys, client secrets, access and refresh tokens, the BigQuery key JSON). Read
  them only from environment variables or the database; keys go into Vercel or Supabase settings, never into chat.
- Database: always give the owner the SQL to copy, and run SQL on the production database only with their OK
  (read-only checks in a review they asked for are fine; say what was read). Never delete auth users without approval.
- Google Ads: never create or change anything in a client's account. The one write is Pause and Undo on the Campaigns
  page, after a person clicks and confirms.
- Never email clients. Local and browser checks never reach Google, Meta or Anthropic: mock them.
- Keep people's email addresses and personal details out of requests to outside services, commits and docs.
- Writing: no em or en dashes, in chat too. Plain words: what changed, what it means for the owner, what's next. On
  GitHub, `@` mentions only inside backticks, and no model names in commits or pull requests.
- Ignore sign-in notices from the MailerLite connector, and don't bring it up.
- Open items and parked plans are in `docs/backlog.md`: check it when picking up work, and update it when something is
  done or parked.

## Shared layout (match the mockups)
- Left sidebar: green logo block "UTMBuilder", subtitle "Campaign Tracker".
  Nav items with lucide-react icons (`lib/nav.ts`), in order: Dashboard, UTM Builder, Campaigns, Ad Grants Health,
  Media Library,
  Impact Test, Campaign Plans, Content, Campaign Performance, Audiences, Reports, Clients, Signals, Screener, Onboarding,
  Integrations, Team, Activity (items below a person's role are hidden). Active item highlighted light green, also on the pages an item
  stands for (`activeOn`, `isNavActive`; unit-tested): the UTM Builder on each of its tabs.
- Top header per page: title + subtitle left; Export and Save buttons right where the page has them (Save = green
  primary). A page with several views has a row of tabs under the header (`components/PageTabs.tsx`): the
  dashboard's pages and the UTM Builder's tabs.
- Light theme, rounded cards, soft borders, subtle shadows, green accent. Mobile-friendly.

## Pages
Builder and report pages are per client, under `/c/<slug>/` (see Clients); the paths below are relative to it.

### UTM Builder (/app)
- One sidebar item for four tabs under the header, like the dashboard's pages (`UTM_TABS` in `lib/nav.ts`,
  `components/UtmTabs.tsx`): Single URL (this page), Bulk Builder, Campaign Creator and UTM Options. Each keeps its
  own address; their headers all say UTM Builder, with the tab's own subtitle.
- Two columns: "Build Your UTM URL" form (Quick Template, Website URL*, UTM Source*, UTM Medium*, UTM Campaign*,
  UTM Content, helper text, Clear Form) and "Generated UTM URL" card (live assembled URL, copy, and add it to a Bulk
  Builder project, or to Social posts dated today, with its UTM Content, which records the row's `builtAt`; empty
  state when blank).
- Quick Template (`components/TemplatePicker.tsx`, templates in `lib/utmTemplates.ts`) fills source, medium and
  content for a platform and placement (Instagram, Google Ads, email, ...).

### Bulk Builder (/bulk, a UTM Builder tab)
- Projects: up to `MAX_PROJECTS` (5, `lib/storage.ts`) per client to switch, rename, create and delete, plus Social
  posts (below), with stat cards (Projects, UTMs in This Project, Total UTMs). `/bulk?project=<id>` opens a project. A
  campaign plan's tagged links save as a project of its own (Save to Bulk Builder, see Campaign Plans).
- Saving: rows save as they change, and for analysts and up a line under the table's title says how it went
  (`components/bulk/SaveStatusLine.tsx`, `useSaveStatus` in `lib/storage.ts`): Saving, Saved at <time>, or Not saved
  and why. Changes the account refused for now (too large, 413; signed out, 401) or that kept failing stay in this
  browser, on top of each copy read from the account, until they save: Try again, or the header's Save, which tries
  them again and says Saved! only when nothing is saving or left unsaved; leaving the page asks first (the browser's
  own prompt). Changes the account refuses for good (no access) are dropped, and its copy shows again at the next read.
  An add that would take the client's data past what `/api/client-data` saves (Add Row, a new project, Copy to
  project, the UTM Builder's add, a shared project's import) adds nothing and says the Bulk Builder is full
  (`BULK_FULL`, `saveRoom` in `lib/bulk-import.ts`). A save tried again applies its changes again to the account's
  latest copy, so adds give the same result each time (`withRowsAdded` in `lib/bulk-rows.ts`, `withNewProject` in
  `lib/social-posts.ts`; unit-tested).
- "Bulk UTM Builder" spreadsheet-style table. Columns: Website URL (text), UTM Source, UTM Medium and UTM Campaign
  (dropdowns from UTM Options; a value since removed from the options shows as "(removed)"), UTM Content (text,
  optional), Generated URL (auto, read-only), Actions (copy, delete). Rows saved before UTM Content existed read it
  back from their link, so editing them keeps it (`lib/bulk-rows.ts`: `rowContent`, `rowLink`, `editRow`;
  unit-tested).
- Buttons: Add Row, Import, Clear All, Copy All URLs, Share; Export (CSV). Generated URL updates live per row, and a
  row whose link is new or changed records when (`builtAt`, for Ask AI).
- Import (any project, Social posts too; `components/bulk/ImportPanel.tsx`, parsing in `lib/bulk-import.ts`,
  unit-tested): paste tagged links one per line or rows copied from a spreadsheet with their header row, or choose a
  CSV / TSV file (the app's own exports read back; commas, semicolons or tabs). Each link is split back into its
  website URL (keeping its other parameters and #fragment) and UTM fields; columns (Link or Website URL, UTM Source,
  UTM Medium, UTM Campaign, UTM Content, a date, Post link; names read loosely) win over the link's tags. A live
  preview shows the new rows, those skipped (already in the project, in Social posts from Content, or repeated) and
  each line that can't be imported, with why (a line or row over 10,000 characters is listed, not read:
  `MAX_LINE_CHARS`; the import reads in one pass, so crafted text can't hold the page up). Up to 500 new rows at a
  time (importing the same text again adds the rest). Rows keep the file's date (Social posts: Posted, plus the post
  link; elsewhere `builtAt`) or have none, never the day of the import; their values are added to UTM Options, the
  empty rows on screen give way, and Undo takes them out again. An import that would take the client's data past what
  `/api/client-data` saves (`MAX_SAVE_CHARS`, `lib/storage-merge.ts`) is refused, saying about how many rows fit.
- Social posts (`lib/social-posts.ts`, unit-tested; `components/bulk/SocialPostsTable.tsx`): a project every client
  has (id `social-posts`) beside the others, outside the 5, never renamed or deleted, saved once it's opened or gets a
  row. It shows the drafts marked as posted in Content with the tagged links that went out, read from Content each
  time (`GET /api/content/links`, `lib/use-content-links.ts`; never copied into the project): newest first, read-only,
  with Open in Content and Copy to project (an editable row in another project, its values added to UTM Options).
  Then rows added here for posts made elsewhere: the usual fields plus the Posted date (default today, not after it)
  and the live post's link. Copy All URLs, Share, Export (`social-posts.csv`, saying where each row came from) and the
  counts include both.
- In any project, a row whose UTM Content a Content draft already uses in another link is flagged
  (`reusesPostContent`, ignoring case): GA4 would mix their results.
- Draft a post (analyst+, rows of the regular projects whose website URL a post can link to): opens Content with the
  row's website URL (its UTM tags removed), campaign and, for a linkedin / facebook source, the platform filled in
  (`draftPostQuery`, `lib/content-bulk.ts`, unit-tested).
- Share: `POST /api/projects/share` (analyst+) saves a snapshot of the project (name and up to 500 rows) in
  `shared_projects` (migration `20260820_shared_projects.sql`, server-only, never updated) and returns its id for the
  link `/shared/<id>`. Signed-in visitors see it read-only (`components/SharedProjectView.tsx`): copy all URLs, or
  import a copy as one of their own projects.

### Campaign Creator (/campaigns, a UTM Builder tab)
- Two columns: "Create Campaign Name" form (Year dropdown, Quarter dropdown Q1-Q4,
  Initiative text lowercased+underscored, "AI Initiative Suggestions" textarea +
  "Generate AI Suggestions" button, Clear Form) and "Generated Campaign Name" card
  (output year_quarter_initiative, e.g. 2026_q1_summer_sale; copy).
- AI: POST description to /api/suggest-initiatives, which calls the Anthropic API
  server-side (ANTHROPIC_API_KEY) and returns 3-5 snake_case names. Never client-side.
  Analyst+ (viewers get the button turned off), descriptions up to 1,000 characters, 10 a minute per person. One
  Claude call through `@anthropic-ai/sdk` (the route's `MODEL`, server-side fallbacks, effort low; prompt and name
  parsing in `lib/initiatives.ts`, unit-tested); a refusal says so. It counts against the monthly AI budget: each
  call's cost saves in `ai_usage` (migration `20261013_ai_usage.sql`, RLS-no-policies, only `lib/ai-usage-store.ts`
  queries it; until the migration runs, suggestions work but aren't counted).

### Campaign Plans (/c/<slug>/campaign-plans)
- The campaigns a client will run, planned here before they go live: to send the client for approval, then to set
  them up from. Sidebar after Impact Test; `/campaign-plans` redirects to the client. Pages in
  `components/campaign-plans/`; pure logic, all unit-tested: `lib/campaign-plans.ts` (what a plan holds, cleaning what
  the browser sends, the edit ops, budgets, the list summary, next year's copy), `lib/campaign-plan-specs.ts` (each
  platform's campaign types, their level names and fields, and each ad format's text fields with the platforms'
  published counts and character limits: `chars` is rejected, `recommended` a warning), `lib/campaign-plan-checks.ts`,
  `lib/campaign-plan-text.ts` (dates, budgets, copy text, the Export's rows, the PDF's name),
  `lib/campaign-plan-launch.ts` (the launch steps and reminders, the Google Ads Editor file, the tagged links and the
  plan's Bulk Builder project) and `lib/campaign-plan-results.ts` (the plan against what ran).
- A plan: title, subtitle, dates, budget currency, executive summary, objectives, measurement and tracking, a launch
  checklist, team notes and the brief Claude writes from (neither printed nor shown to the client). Its campaigns: Google Ads (Search, Performance Max,
  Demand Gen, Video, Display), Meta (Leads, Sales, Traffic, Awareness, Engagement, App promotion), LinkedIn, Microsoft
  Ads (Search, Performance Max, Audience ads) or Other, each with its name, dates (else the plan's), budget a day, a
  month or for the dates, bid strategy, conversion goals, final URL, locations, offer, notes, "Already running" (adds
  to a live campaign: no budget or keywords needed) and "Set up paused"; Search and Google's Performance Max campaigns
  add campaign negatives and sitelinks, callouts, structured snippets and promotions. Their groups (ad groups, asset
  groups, ad sets; LinkedIn's campaigns) have a focus, audience, locations, keywords and negatives (exact, phrase,
  broad), search themes, images, the images Claude picked from the Media Library (`picks`, see Claude's `pick`),
  videos and ads; each ad its format's text (headlines, long headlines, descriptions,
  primary text, ...), paths, call to action and final URL. Up to 500 plans per client (counted again once a new one is
  saved, so plans made at once can't pass it together: `insertPlanWithin`), 50 campaigns a plan, 100
  groups a campaign, 20 ads a group and 500 KB a plan. Nothing is ever sent to an ad platform: campaigns are typed
  here or written with Claude, and people set them up themselves (the Google Ads Editor file is imported by hand, see
  Launch). Only the Results tab reads Google data (GA4 and the synced Google Ads rows, on read); Claude sees none of
  it, except a client's Google Ads images once an admin allows it (see `pick`).
- Data (migration `20261020_campaign_plans.sql`, RLS-no-policies, only `lib/campaign-plan-store.ts` queries them):
  `campaign_plans` (the plan as `content` JSON, cleaned by `cleanPlan`, beside its summary for the list: title,
  status, dates, campaigns per platform, monthly and total budget, currency, who made it and who last changed it) and
  `campaign_plan_events` (made, copied from another plan, drafted or imported with Claude, and each status change:
  who, when; saved after the change it records, and a step that fails to save is only logged: `addPlanEvent`). Until
  the migration runs, the pages say to run it (the routes answer 503 `setup`).
- `GET /api/campaign-plans` (any team member who can see the client, not share links): the client's plans, newest
  change first, each with its launch reminders due (`today`, see Launch), or one with its history (`id`). `POST`
  (analyst+, JSON only): a blank plan, or a copy of another (`from`;
  `nextYear` moves its dates and the years in its title a year later). `PATCH`: one edit (`op`: a campaign or group
  added, changed, moved or removed, or the plan's details) that carries the section as it was read; when someone
  changed that section since, 409 with the plan as it is now, and the editor offers theirs or to save its own over it
  (3 tries on a write race). Or `status` with `expectedStatus`. `DELETE` removes the plan, its history and its launch
  steps.
- Statuses, set by hand (analyst+) or by the client review (below): Draft, With client, Changes requested, Approved,
  Live, Ended; moving a plan with errors to With client or Live asks first. The list: search, tabs by status with counts, each plan's dates,
  campaigns, budget and platforms; New plan (Draft with Claude, Import a plan, blank or a copy). The plan: Edit
  details, Make a copy, Print, Export (CSV: every keyword and line of ad text with its characters and the limit; a
  keyword's count leaves out its match type's brackets or quotes), Delete; per campaign and group Edit, move,
  duplicate and delete. Every edit saves as it's made; Save draft (Save once it isn't a Draft), beside Send to client
  and again with it at the end of the Plan tab, reads the plan back to check and says when it last changed and what
  the client sees: nothing until it's sent, then the changes since the last version once the next is sent
  (`savedNote`). Tabs: Plan (the
  document; a budget table with each campaign a month and for its dates, by platform and in total, a daily budget
  counting 30.4 days a month; copy buttons for each list in Google Ads' paste format; the History), Flow (the plan as
  a tree of campaigns, groups and ads with budgets, counts and checks), Checks (`checkPlan`: text over the limits,
  too few or too many lines, repeats, negatives that block the plan's own keywords, missing names, links and dates
  that don't add up; errors first, each with Show), then Review, Launch and Results (below; `?tab=review`, `launch` or
  `results` opens on one). The editors are side sheets that check as people type. Viewers read, print and export.
- Claude (`components/campaign-plans/PlanAi.tsx`; prompts, reading Claude's replies and the link rule in
  `lib/campaign-plan-ai.ts`, unit-tested): `POST /api/campaign-plans/ai` (analyst+, JSON only, 30 calls a minute per
  person; `GET` says whether Claude is set up and, for admins, the month's AI spend) is one Claude call a request (the
  route's `MODEL`, server-side fallbacks, effort low, the shared context cached), by `action`:
  - `outline`: a new plan, from New plan's Draft with Claude (a brief: what's promoted, the offer, dates, budget,
    channels, areas, landing pages, anything else and a working title, plus a past plan whose layout to follow,
    `exampleId`, never its facts) or Import a plan (a .docx, read in the browser by `lib/docx-text.ts`, one pass over
    each part, unit-tested, so only its text is sent, or pasted text; up to 60,000 characters, copied as written).
    Streams JSON lines (`start`, `progress` with the campaigns so far, then `done` with the saved plan, or `error`);
    it isn't tied to the page (`after`), and a call stopped by the time limit saves the campaigns Claude finished,
    flagged as cut. The brief and the plan followed save with the plan (`brief`, `examplePlanId`; Edit details and
    Team notes show the brief).
  - `fill`: one ad group's keywords, negatives and ads, or one campaign's negatives and assets, saved only into what's
    still empty, against the plan as it is now (5 tries on a write race). The plan's Write with Claude panel lists
    what has none yet and writes them 3 at a time (Stop ends after the ones under way). For an imported plan it sends
    the document again (kept in the tab, sessionStorage `campaignPlanAi:<id>`; else choose or paste it again), so
    Claude copies its text instead of writing.
  - `rewrite`: the details, a campaign or a group as its editor has it, changed as an instruction says (up to 2,000
    characters); back in the editor, not saved, with Undo Claude's change. A section over 100,000 characters as JSON
    (`REWRITE_VALUE_CHARS`, more than a group with 20 full ads) is refused before the budget is read (413).
  - `fix`: the lines over their limits in a group's ads or a campaign's assets (up to 100), shortened: from the
    panel's Shorten them with Claude, each saved as a normal edit (a conflict leaves it), or the editors' Fix N lines.
  - `pick`: images from the Media Library for up to 12 groups a call (`groupIds`), of the campaign types whose ads
    carry images (`pickJobs`), saved only into groups Claude hasn't looked at yet (`picks` null; `[]` when none fit)
    on the plan as it is now (5 tries on a write race). Up to 60 images (`MAX_PICK_IMAGES`, half from each source when
    both have more): the uploads, newest first, then, only once an admin let Claude see them for the client, its
    Google Ads images (no logos, none disapproved, running now first). Each goes as a copy shrunk to fit 400 x 400 as
    a JPEG (sharp, in `lib/plan-image-files.ts`: an upload's thumbnail, else its file; a Google one only from Google's
    image host, no redirects, 5 seconds, 12 MB; the copies stay in memory, up to 300) after a line about it
    (`uploadLabel`, `googleLabel`: name, size, channel, campaign and status, or where it runs now, else whether it ran
    in the last 90 days; never results). Claude picks up to 4 a group that fit when it runs (season, weather,
    holidays) and what it promotes, or none, each with a reason (`pickTask`, `picksFromClaude`, `applyPicks` in
    `lib/campaign-plan-images.ts`, unit-tested). The panel's Pick images runs after Write the copy, 12 groups at a
    time; 409 `no_images` when there's nothing to pick from.
- Picked images (`components/campaign-plans/PickImages.tsx`): each group shows them under "From the Media Library"
  (4 a row in print) with the reason, and notes for the team only (From Google Ads, No longer in the Media Library);
  its editor removes one or asks Claude to pick again (back to null); Flow counts them. `GET
  /api/campaign-plans/images?id=` (any team member) says where the browser finds each: an upload's signed thumbnail
  (1 hour, read again when the tab comes back after 45 minutes), a Google one through the image optimizer while it's
  in a linked account (`components/media/Picture.tsx`); the client's page gets them with the review. A version keeps
  the picks, and the client can comment on a picked image (no new wording).
- Google Ads images for Claude: off until an admin turns it on for the client in the Write with Claude panel, after a
  confirm that says what goes to Anthropic (`clients.claude_ads_images`, migration `20261215_claude_ads_images.sql`;
  `PATCH /api/clients` with `claudeAdsImages`, admin only, JSON only; activity `clients.ads_images_on` and
  `clients.ads_images_off`). Until the migration runs, the switch says to run it (503 `setup`) and Claude picks from
  uploads only. Analysts are told an admin can allow it.
- What Claude reads: the plan, the brief, the client's name and website, its organization type and sector (see
  Onboarding page; `profileText`), the names of its GA4 audiences and Google Ads lists, never their numbers
  (`audienceNames`, `lib/audience-names.ts`, kept an hour per client; `audienceNamesText`), Content's brand voice and the facts about the
  business (`content_voices.facts`, see Content), the plan followed and, for `pick`, the images above; never GA4,
  Search Console or Google Ads numbers.
  Draft with Claude shows the facts to edit: changed ones save first, on the version read (`PATCH
  /api/content/voice`); when someone saved other facts since, theirs show under the box (Use theirs, Keep mine) and
  nothing is sent until one is picked.
  It writes a [placeholder] for anything it wasn't given. A link counts as given when it's in the brief or document,
  the facts, the plan or what was asked, or is the client's website (`givenLinks`; never the plan followed or the
  sample post, which show a layout and a voice): any other is dropped from final URLs and sitelinks, so the checks ask
  for one, and becomes [link] in image and video lines and creative notes, which show as links in the plan and the
  client's review (a line or note that was only such links goes: `groupWithKnownLinks`). Each call counts against the
  monthly AI budget (`ai_usage` features plan_outline, plan_copy, plan_rewrite, plan_fix and plan_images; a call cut off part way
  at the most it can have cost, all the output it was allowed: `cutUsage`, `lib/explain.ts`); admins see "AI this
  month" in the panel and New plan, nobody else sees costs. Claude gets until 8 seconds before the route's 60-second
  limit; a refusal says so. Without ANTHROPIC_API_KEY the Claude buttons don't show.
- Print: the Plan tab whichever tab is open (`usePrintTitle`: "<client>, <title>"), without the app, the editing
  controls, copy buttons, checks, team notes or history; campaign and group headings stay with what follows; ends
  "Prepared on <date>.".
- Client review (the team's side in `components/campaign-plans/PlanReview.tsx` and `ReviewParts.tsx`, the client's
  page in `app/review/[token]` and `components/review/ClientReview.tsx`; pure logic in `lib/campaign-plan-review.ts`,
  unit-tested: what a comment is about and where it sits in a plan, new wording put into a line, the client's copy of a
  plan, what changed between versions, the send and decision rules, what needs the team). Send to client (analyst+)
  saves the plan as it is now as the next numbered version (up to 100) with an optional note to the client: a version
  to review moves the plan to With client; once the client approved, the final version (the plan as it will run, with
  the changes they asked for: their approval stands, nothing more to approve) leaves the status as it is. A send carries
  the status the page read (`expectedStatus`), and the save checks it too: when the client decided, or the status
  changed, since the page read the plan, 409 `status` with the plan as it is now and what happened
  (`sendStatusProblem`), and the sheet shows it, nothing sent. The first
  send makes the plan's review link, like a client portal link: a random token, an optional password (6 to 200
  characters, scrypt), turned off at any time or replaced by a new one, one in use a plan. A new link asks for the
  password the plan's last link had, turned off or not (`lastLinkPasswordHash`), unless one is set for it (Send's
  password box says so); New link says which. Making one turns off only the link in use as read, so two made at once
  leave one (the second gets the first's). Nothing is emailed: the team copies the link. A version
  keeps the plan as the client saw it, without the team notes or the brief (`clientPlan`).
- The client's page, `/review/<token>` (public, noindex, never framed, no tags; `/review` and `/api/review` are public
  paths in the proxy, `/review/` is disallowed in robots): no account; the latest version sent with what changed since
  the one before (a final version: since the one approved). The client comments on the whole plan or any part or line
  (each has a comment button), on a line suggests new wording (counted against the platform's limit), replies to a
  thread, and approves the version or asks for changes (with a note, unless they left comments on that version the team
  hasn't resolved; the note goes to the team as a comment), under the name they type (kept in the browser, localStorage
  `planReviewName`). Only the latest version sent takes new comments and decisions, and a decision only while the plan
  is With client (409 `stale` otherwise: the page asks to reload). Comments on parts no longer in the plan list under
  their own heading; resolved ones fold away. A password unlocks a 30-day httpOnly cookie for that link and password
  (a new password locks everyone out again). The team's replies show the replier's name, else "The team" (never an
  email). Times render in the browser (`useInBrowser`); Print prints the plan alone. `GET /api/review?t=` (60 a
  minute per visitor and link), `POST /api/review/unlock` (10 tries in 10 minutes), `/api/review/comments` (30 a
  minute) and `/api/review/decision` (10 a minute), JSON only (`lib/plan-review-access.ts`); a link turned off, or a
  plan deleted or not sent, answers 404 "This link isn't active.", as does a token that can't be a link's (`TOKEN_RE`,
  checked before the rate limit, so its keys hold only real tokens). Text is cut by characters (`capChars`), never
  between an emoji's halves.
- The team's side: a strip above the tabs (where the review stands; edits since the last version sent, with See what
  changed and Send version N, or Send the final version after an approval; comments waiting; Copy link) and a Review
  tab: the link (copy, open, who made it, last opened, set, change or remove the password, new link, turn off), the
  comments, open and resolved (Reply, Resolve or Reopen, Show in plan, and on new wording Accept the wording: a normal
  edit when the line still says what the client read, which resolves it; Delete, after a confirm, removes a comment
  with its replies, or one reply, from both sides, and a deleted latest reply settles whether the thread still waits
  for the team: `waitingAfterDelete`), and the versions with what changed from one to another or to the plan now. Parts of the plan with open comments show their count. `GET
  /api/campaign-plans/review` (any team member; the link's address only for analyst+), `POST` (analyst+, JSON only,
  `action` send / link / unlink) and `POST /api/campaign-plans/comments` (analyst+, JSON only, `action` reply /
  resolve / reopen / apply / delete). The client's decision sets the status (Approved, with `approved_version`, or Changes
  requested) and is one of the plan's steps, under their name.
- Review data (migration `20261022_campaign_plan_review.sql`, RLS-no-policies, only `lib/campaign-plan-store.ts` and
  `lib/campaign-plan-review-store.ts` query them): `campaign_plans` gains the latest version sent (who, when), the
  version approved and the client's latest decision (their name, when); `campaign_plan_events` gains sent, final,
  client and link steps with the version and the client's name; `campaign_plan_links` (token, password hash, who made
  it, last opened at most hourly, turned off), `campaign_plan_versions` and `campaign_plan_comments` (the client's with
  their name and the team's replies: what it's about, where it was and what the line said then, new wording, waiting
  for the team, resolved, applied; up to 1,000 a plan and 1.5 MB of text in all, `MAX_COMMENT_BYTES`, so the
  comments always fit in one response: `commentFits`, checked again once a comment is saved, `insertCommentWithin`;
  a decision whose note no longer fits stands without it).
- Launch tab (`components/campaign-plans/PlanLaunch.tsx`): what to do to run the plan, worked out from it each time
  it's read (`planSteps`), and the team's own steps. Reminders, by day (Today, Tomorrow, In N days, N days late): Turn
  on a campaign set up paused or in the Editor file on its first day, Pause each campaign the day after its last, and
  for an "Already running" one, start and end the plan's changes (its new groups, its budget for the plan and back).
  Then the steps: import the Editor file, set each campaign up (what the plan says to set, Show in plan), put the
  tagged links on its Meta and LinkedIn ads, and each line of the plan's launch checklist. Each tick saves who and
  when (the box shows it while it saves); each step takes a note (up to 500 characters). Analysts add their own steps
  (up to 100 a plan, counted again once one is saved; up to 300 characters, an optional day that makes one a
  reminder), change and remove them. The
  tab counts the reminders due by today, however late, while the plan is Approved or Live; "N of M steps done".
  Saved ticks of steps the plan no longer has aren't shown. Viewers read.
- Google Ads Editor file (Download, on the Launch tab; `editorFile`): the plan's new Google Ads Search campaigns as an
  Editor import, UTF-16 "Unicode text", tab-separated, with Editor's English column names (`utf16Le` in `lib/csv.ts`).
  Each campaign Paused, with its budget a day (a monthly one over 30.4 days, one for the dates over its days) and its
  dates (a day already past is left out), its campaign negatives, ad groups, keywords and negatives by match type, and
  responsive search ads (3 to 15 headlines, 2 to 4 descriptions, paths, the final URL, else the campaign's). "Already
  running" campaigns and other types are left out (an import would change their live parts), and so are locations,
  languages, networks, bidding, conversion goals and assets; notes list what's left out and why (an ad short of
  headlines, descriptions or a final URL, a keyword written as a negative). Text that starts with "=" or "@" (wording a
  client suggested, say) would run as a formula if the file is opened in a spreadsheet, so it's left out with a note
  (`formulaLike`): a campaign or ad group so named with all it holds, else the keyword, negative, headline,
  description, path or final URL alone ("+" and "-" stay, as ad text like "-20% off" starts with them). People import
  it in Editor, check its summary and post it themselves.
- Tagged links (`taggedLinks`): each Meta and LinkedIn ad's final URL (else its campaign's, its UTM tags removed)
  tagged utm_source facebook or linkedin, utm_medium paid_social (GA4's Paid Social), utm_campaign the campaign's name
  and a utm_content from its group's and its own name (unique in the plan); an ad without a link, or in a campaign
  without a name, says why. Copy one or all; Save to Bulk Builder (analyst+) adds them to the plan's own project
  (`plan-<id>`, named after the plan, one of the client's 5), only the links it doesn't have, with their values added
  to UTM Options, so Campaign Performance counts them as built here. It says how that went once the account's copy
  saved (the change is applied to the team's latest copy, which may have 5 projects by then: `savedPlanLinks`), and
  while it saves or when it didn't, as the Bulk Builder's save line does (Try again).
- Results tab (`components/campaign-plans/PlanResults.tsx`; `GET /api/campaign-plans/results?id=`, any team member,
  not share links, computed on read, never stored): the plan against what ran, from its first campaign's start to the
  client's last complete day (yesterday in its GA4 property's time zone, else its Google Ads accounts', else UTC; up
  to 3 years). Each campaign in its own dates so far: its budget for its dates and to date (a daily one for each day,
  a monthly one by the share of each month so far, one for the dates spread over them); GA4 sessions, engaged sessions
  and key events of the sessions whose campaign is its name, ignoring case (the client's bot filter); and for Google
  Ads campaigns the synced spend, clicks and conversions of the Google Ads campaigns with its name (`campaignKey`;
  never a Google Ads request; the accounts in the plan's currency when some use it), with cost per conversion and
  spend against the budget for the same days (within 10% either way is on plan): spend runs from the synced data's
  first day to its last complete one (the day before the oldest last sync), and the budget is counted for those days
  only (`plannedBetween`). Campaigns that share a name (ignoring case and spaces at the ends) each show that name's
  sessions and spend, with a Shared name chip and no pace for Google Ads ones; the totals count each name once over
  its campaigns' days, and the total's pace covers only the names whose campaigns all have a budget ("for campaigns
  with a budget", with a note of the spend it leaves out). Meta, LinkedIn, Microsoft Ads and Other get GA4 only, as
  the app doesn't sync their spend. Tiles for the totals, notices for what's missing (GA4, Google Ads, still syncing,
  synced data that starts after the first day or stops before the last, another currency, no match by name, GA4
  rows past what one report returns: `ga4Cut`), Export (CSV, with a Shared name column).
- Launch data (migration `20261023_campaign_plan_launch.sql`, RLS-no-policies; `lib/campaign-plan-launch-store.ts`
  queries `campaign_plan_steps`, `lib/campaign-plan-store.ts` the plans): `campaign_plan_steps` (a row a plan and step:
  the tick with who, their user id and when, the note, and for the team's own steps their text, day and who added
  them; removed with the plan) and `campaign_plans.launch_reminders` (the plan's dated reminders, saved with each
  change and worked out on read for plans saved before, so the counts and the daily email don't read whole plans).
  Until the migration runs, the Launch tab lists the steps read-only and says to run it, a change answers 503 `setup`
  and no reminders count. `GET /api/campaign-plans/launch?id=` (any team member) and `POST` (analyst+, JSON only,
  `action` tick / note / add / edit / remove; a step the plan no longer has answers 409 `gone`).
- What needs the team (analysts and admins, for the clients they can see): the plans they sent that the client sent
  back or approved, and comments the client wrote last on them; and every Approved or Live plan's launch reminders due
  that nobody ticked, today's and up to 7 days late (by the browser's date, `?today=`, when it's within a day of UTC's,
  else UTC's: `reminderToday`). The list shows each sent plan's review line (waiting on the client, approved, changes
  asked), its open comments and each plan's reminders due, under a Needs you bar (this client's plans, then other
  clients'; a plan opens on its Review or Launch tab); the sidebar counts them on Campaign Plans and the phone menu
  shows a dot (`GET /api/campaign-plans/attention`, `lib/use-plan-attention.ts`, one shared copy through
  `lib/use-attention.ts` like Content's); the daily email lists them (see Notifications).

### Content (/c/<slug>/content)
- Drafts on-brand LinkedIn and Facebook posts with Claude, sends them for approval, then they're copied and posted by
  hand (no publishing yet: posting to LinkedIn company pages and Facebook Pages waits for those platforms to approve
  the apps). Sidebar after Campaign Plans; `/content` redirects to the client. `components/content/ContentStudio.tsx`
  (the approval box, results and history in `ReviewBox.tsx`); pure helpers in `lib/content.ts` (unit-tested), route
  helpers in `lib/content-api.ts`.
- Data (migrations `20261011_content.sql` and `20261012_content_approval.sql`, RLS-no-policies, only
  `lib/content-store.ts` queries them): `content_voices` (one per client: messaging pillars, tone, words to avoid,
  hashtags, a sample post, the "posting as" name and LinkedIn headline, and facts about the business: showrooms,
  brands, warranty, service area, up to 4,000 characters, migration `20261021_client_facts.sql`, which Claude uses for
  posts and Campaign Plans; until it runs, the voice still saves and the facts say to run it; `PATCH
  /api/content/voice` saves the facts alone), `content_generations` (each Claude call: topic, link, campaign, the
  drafts, status ok / refused / cut, tokens, cost), `content_drafts` (saved drafts: platform,
  topic, angle, post, link, utm_campaign, utm_content unique per client, status draft / in_review / changes_requested /
  approved / posted, who sent it and their note, the latest decision and its note, who approved, who marked it
  posted, when and the live post's link; up to 500 per client) and `content_draft_events` (each step: saved, edited,
  sent, taken back, approved, changes requested, approval taken back by an edit, posted, posted undone; who, when,
  note).
- Brand voice (`components/content/VoiceSheet.tsx`; analysts and up edit, everyone reads): `PUT /api/content/voice`
  saves it and `PATCH` the facts alone, each only on the version it read (`expectedUpdatedAt`, null when the client
  has none yet: an insert, else an update of the row with that version); when someone saved since, 409 with theirs.
  The editor then puts its changes on theirs part by part (`mergeVoice`, `lib/content.ts`, unit-tested) and saves
  again at once; a part both changed differently is left to choose (Keep mine, Use theirs), saying who saved and when.
  The PUT carries the facts only when they changed, so it never puts back facts saved meanwhile from Campaign Plans.
- Composer: platform, the pillars to lean on, topic, optional key points, link and campaign, 1 to 3 drafts.
  `POST /api/content/generate` (analyst+, 10 a minute per person) is one Claude call (same pattern as Ask AI: the
  route's `MODEL`, server-side fallbacks, effort low) that streams JSON lines: `start` (link, campaign and each draft's
  utm_content), `text` pieces, then `done` or `error`. Claude invents no facts ([placeholders] instead) and writes
  `{{link}}` where the link goes; the app fills it with the tagged link: utm_source linkedin / facebook, utm_medium
  social, utm_campaign typed or `yyyy_qN_<topic words>`, and a utm_content per draft (`li_<topic words>_<5 random
  characters>`), so GA4 can tell the posts apart. The person's last generation from the past 24 hours shows again
  after a reload. The Link field suggests the pages the client's Bulk Builder rows and earlier drafts link to, the
  Campaign field the Bulk Builder's campaigns then UTM Options', the most recently used first (`composerSuggestions`,
  `lib/content-bulk.ts`). A Bulk row's Draft a post opens the page with `?link=&campaign=&platform=`, read once and
  checked again (`readDraftPrefill`), then taken out of the URL; the topic is left to the writer.
- Each draft: a LinkedIn / Facebook style preview (Desktop / Phone, folded at "see more": LinkedIn about 210
  characters or 3 lines on desktop and 140 on phones, Facebook about 477 and 125) and a checklist the app works out:
  length, opening line before the fold, words to avoid, hashtag count (LinkedIn 5, Facebook 3), the tagged link in the
  post, links without UTMs, [placeholders] and markdown. Which pillars a draft covers is Claude's read, not re-read
  after edits. Copy post copies the text with the tagged link filled in.
- Saved drafts: status tabs with counts (All, Drafts, Waiting for approval, Changes requested, Ready to post, Posted),
  search and platform filter, copy, edit in a side sheet (Insert link puts `{{link}}` back), delete (not once posted:
  Undo posted first; DELETE answers 409 with the draft as it is), Write your own, Export (CSV, with the approval steps
  and results); `?draft=<id>` opens one. Saves send the version they read (`expectedUpdatedAt`); if someone changed it
  since, the sheet shows their version (409). `GET /api/content`, `GET /api/content/links` (the posted drafts' tagged
  links and every draft's utm_content, for the Bulk Builder and Campaign Performance), `PUT /api/content/voice`, `POST /
  PATCH / DELETE /api/content/drafts` (JSON only). Viewers read and copy; share links get nothing.
- Approval: writers (analyst+) write and send drafts; approvers are admins, the owner and anyone with "Can approve
  content" on the Team page (viewers too, who approve without editing), on the clients they can see. Send for approval
  (optional note) -> Waiting for approval; an approver approves (optional note) or requests changes (note needed) ->
  Changes requested, where the writer edits and sends it again; Take back returns a waiting draft to Drafts. Approvers
  who can edit may approve straight away (Save and approve, also from Claude's drafts), and such a draft comes back to
  them as its sender; viewer-approvers only approve drafts someone sent. Editing what gets posted (platform, post, link,
  campaign) takes an approval back. Approved drafts are Ready to post: copy it, post it by hand, then Mark as posted
  (the live post's link, optional, and when, default now, within the past year); Undo posted puts it back to Approved.
  Posted drafts can't be edited or deleted; their sheet links to the Bulk Builder's Social posts, which lists their
  tagged links. Every step is checked by `planChange` (rights, the current status, an empty or too
  long post) and recorded in `content_draft_events`; the sheet shows the History (`GET /api/content/history?id=`).
  `POST /api/content/drafts` takes `action` submit / approve; `PATCH` takes `action` submit / withdraw / approve /
  request_changes / post / unpost with `note`, `postUrl`, `postedAt` (steps need `expectedUpdatedAt`; edits need
  analyst, approve and request changes need an approver). In the app only, no email: a "Needs you" bar on the page
  (drafts waiting for your approval, your own sent back or ready to post, and other clients with any), a count on
  Content in the sidebar and a dot on the phone menu button (`GET /api/content/attention`, `lib/use-content-attention.ts`:
  one shared copy, refreshed on focus at most every 30 seconds, every 5 minutes and after each step).
- Results of posted drafts: `GET /api/content/results` (any team member) reports GA4 sessions, engaged sessions and key
  events by `sessionManualAdContent` (the draft's utm_content, case-insensitive) from the day before it was posted to
  today, with the client's bot filter, for drafts posted in the last year (up to 250). Shown in the sheet, on the
  list's rows and in the Export.
- Budget: one monthly AI budget per account shared with Ask AI, Campaign Creator's suggestions, report summaries and
  Campaign Plans (`lib/ai-budget.ts`, `AI_MONTHLY_BUDGET_USD`); admins see "AI this month" under the composer,
  nobody else sees costs. Claude gets until 8 seconds before the route's 60-second limit; a call stopped there keeps
  the drafts it finished, and its cost counts either way (a call cut off part way at the most it can have cost, all
  the output it was allowed, as its thinking isn't counted until the end: `cutUsage`).

### Dashboard (/dashboard)
- A GA4 report modeled on the Hearthside Looker Studio dashboard. Header: session medium
  and session campaign dropdowns plus a Looker-style date picker (presets with This/Last submenus, Include today, Start/End calendars; default This year to date).
- Tiles: seven summary scorecards (Views, Total users, New users, Sessions, Engagement rate,
  Avg session duration, Generate Lead) with %Δ vs the previous period; Total Users Overview
  (monthly, this year vs previous year; metric dropdown: total/new/returning users, sessions,
  engaged sessions); Channel Group pie; Top States bar; US Geo Map (metric dropdowns on the pie,
  on Top States shared with the map and its city view, and on Top Traffic Sources: total/new
  users, sessions, engaged sessions, key events; Top Traffic Sources omits key events)
  choropleth (react-simple-maps + us-atlas, bundled, no runtime fetch); Top Traffic Sources,
  Landing Pages, and Conversions (by default as separate 50/50 table and trend cards, `<section>.table` /
  `<section>.trend`; the combined full-width card stays in the catalog), each a paginated table plus a trend with a Day/Week/Month/Quarter
  grain (rolled up in the browser; total users is bucketed by GA4 since users can't be summed).
- Monthly goals card (widget `goals`, after the scorecards in the Google Analytics page's default layout, not AI
  Overview's): the client's goals for a month and their pacing, with its own month picker (see Monthly goals). Not on
  share links, no Ask AI.
- Data: `/api/ga4/overview` (scorecards, monthly, channel, states, geo, filter options) and
  `/api/ga4/breakdowns` (sources, pages, conversions). Per-user OAuth, computed on read.
  Pure formatters live in `lib/report.ts` (unit-tested).
- Filters: search-and-select multi-selects (medium, campaign, source, page path) plus
  cross-filters set by clicking a chart (source/medium cells, landing page, channel slice,
  Top States bar), shown as removable chips. Shared parsing in `lib/ga4-filters.ts`.
  The dropdown lists load with the report once per date range (`options=1`). A selected value a list doesn't
  have (set by clicking a chart, or not among the top values) stays listed and ticked, so opening and closing
  the dropdown keeps it (`lib/multi-select.ts`, unit-tested).
  Clicking a Geo Map state zooms in to a city heat map plus a ranked list (`/api/ga4/cities`).
  City coordinates come from `src/data/us-cities.json` and `src/data/ca-cities.json` (GeoNames,
  CC BY 4.0), server-side only. The World map's North America view shades US states and Canadian
  provinces (`src/data/canada-provinces.json`, Natural Earth, public domain) and drills into one for
  a city heat map (`/api/ga4/cities?country=`).
- Customizable layout: a "Customize" right sidebar lists the widget catalog (`lib/dashboard-widgets.ts`,
  unit-tested) with search, add/remove and Reset to default. The ordered widget ids save per user +
  property in `dashboard_layouts` (migration `20260925_dashboard_layouts.sql`, RLS-no-policies) via
  `GET/PUT/DELETE /api/dashboard/layout`. A layout that fails to load (the GET answers 503 on anything but a
  missing table) shows the default with a Try again notice and editing off, so no edit saves over the saved
  layout. The overview and breakdowns routes take `parts` so hidden
  widgets cost no GA4 requests. Drag and drop (@dnd-kit): grip handles reorder widgets, catalog items
  drag onto the dashboard, and widgets drag back to the sidebar to remove (`applyDrop`, unit-tested).
  Widths: a 12-column row; drag a widget's right edge to resize (25/33/50/75/100%, arrow keys too).
  Saved as "id|span" entries in the same `widgets` array. A non-full widget dropped on a full-width
  one pairs them 50/50 (`dropWithSpans`). All scorecards share one Summary row.
  Shrinking a widget leaves an empty slot ("gap:<n>|span", dashed "drag a widget here" box) instead of
  pulling the next widget up (`resizeWithGap`); dropping a widget on a slot fills it at its width.
  `normalizeLayout` keeps rows explicit after every change: unused row width is a slot, neighbouring
  slots merge, slot-only rows disappear. Moving a widget to another row or removing it leaves a slot.
  Any card fits anywhere: a scorecard dropped in a slot or beside a widget stands on its own (it gets a
  width, `inSummary` false); dropped on a Summary scorecard or added with Add, it joins the Summary row.
  Chart types: the Customize panel has a chart-type picker (number, line, area, bar, donut, pie, map,
  stacked area, horizontal bar, table). Picking one lists every card in that chart: metrics as numbers
  or over time, breakdowns (channel, source, device, country, ...) as donut/pie/bars/table, and US /
  world maps. Generated in `lib/chart-widgets.ts` (ids `c.<chart>.<subject>`, unit-tested), fetched via
  `/api/ga4/widgets` (request id `id~metric` for cards with a metric dropdown, `id@week` etc. for a time
  chart's grain, bucketed by GA4 date ranges so users and rates stay correct). World shapes: world-atlas.
  Undo/redo (buttons, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z) covers the last 50 layout changes this visit.
  Version history: `dashboard_layout_versions` (migration `20260926_dashboard_layout_versions.sql`,
  RLS-no-policies) snapshots each save, grouping edits within 10 minutes into one version and keeping
  the newest 30 per user + property. `GET /api/dashboard/layout/versions` lists them; the Customize
  panel's History tab restores one (a restore is saved as its own version and can be undone).
  Extra GA4 widgets (off by default): bounce rate, views per session, engaged sessions, event count,
  key events scorecards; device, new vs returning, browsers, countries, cities, sessions by hour;
  Top Pages and Campaigns tables. Specs in `lib/extra-widgets.ts` (unit-tested), served by
  `GET /api/ga4/widgets?ids=` (one report each, batched, only for widgets on the layout).
- No property connected -> a connect-GA4 prompt, not sample data.
- Pages: tabs under the header (`components/dashboard/DashboardTabs.tsx`): Google Analytics (/dashboard), AI
  Overview, Bot Detection, Attribution, Google Ads, SEO Dashboard, Social Media, and a More menu for custom pages
  (/dashboard/p/[id]; names in the browser data key `dashboardPages`, synced per client like the other builder data;
  up to 20 per client; ids, keys and list changes in `lib/dashboard-pages.ts`, unit-tested). Analysts create, rename
  and delete them there (delete asks first). Each custom page is a Google Analytics page with cards of its own
  (`GaDashboard customPage`): it starts empty, with Add widgets and Copy the Google Analytics page (its cards and
  widths), and has the same catalog, Customize, drag, undo and History. Its layout saves under "client:<slug>:p:<id>"
  (`?page=p:<id>` on the layout and versions routes). A PUT needs the page in the client's saved list (404 `no_page`
  otherwise; the browser tries again 3 times, 1.5 seconds apart, as a new page's name may still be saving), and
  deleting a page deletes its layout and history. A page that isn't in the list says so, with a link back. Share links
  read only the Google Analytics page.
- Social Media (/dashboard/social, `components/dashboard/SocialReport.tsx`; pure helpers in `lib/social-report.ts`,
  unit-tested): `GET /api/social/report` (any team member, not share links; up to 3 years; computed on read, never
  stored) reads GA4 with the client's bot filter: the sessions GA4 files under its Organic Social and Paid Social
  channel groups (it may count YouTube as Organic Video, which isn't included), against the previous period, by
  network (`networkOf` groups session sources such as linkedin.com, lnkd.in, fb, ig and t.co; each network keeps its
  color) and landing page. Then the posts that went out: Content's posted drafts and the Bulk Builder's Social posts
  rows with a Posted date (`client_data`, read on the server by `lib/client-data-store.ts`, as Ask AI does), each with
  GA4 sessions, engaged sessions and key events by its utm_content from the day before it went out to today (the
  newest 250 with a tagged link). The browser puts each post on its own calendar. Page: scorecards (social sessions,
  engagement rate, key events, new users, share of all sessions, posts published) with the change vs the previous
  period, a bar chart stacked by network (sessions, engaged sessions or key events; Day / Week / Month / Quarter) with
  a diamond where posts went out, Networks and Top landing pages tables, and the posts (sort by sessions or key
  events; View post, Open in Content or in Social posts). Export (CSV) writes the posts. Without GA4 the posts still
  list. GA4 returns up to 100,000 rows a report: when the day by day report or the posts' results have more (its row
  count, `batchRunReportsWithMeta`), a notice says what leaves days out and to pick a shorter range (`cutNotice`).
- SEO Dashboard (/dashboard/seo): Google Search Console via the same Google OAuth connection (scope
  webmasters.readonly; older connections reconnect once). Each client's site is picked on Integrations and saved in
  `clients.gsc_site_url`. `GET /api/gsc/sites`, `POST /api/gsc/site`,
  `GET /api/gsc/report` (totals + previous period, daily, queries, pages, countries, devices). Pure helpers
  in `lib/gsc-report.ts` (unit-tested), API calls in `lib/gsc.ts`.

- Key event suggestions: when Conversions is empty, the card lists the property's own events that look like
  conversions (`lib/key-event-suggestions.ts`, unit-tested rules) with a "Mark as key event" button.
  `GET /api/ga4/key-events` (events + suggestions), `POST` creates the key event via the Admin API (needs Editor
  access on the property and the analytics.edit scope). Connecting Google doesn't ask for analytics.edit: it's asked
  for alone, incrementally, the first time someone marks a key event. Without it the POST answers 403 `needs_edit`
  (with the login's address) and the card offers admins Allow in Google (`/api/ga4/oauth/start?edit=1&next=<this
  dashboard page>`, the client's GA4 login as `login_hint`; others are told an admin can). The callback saves the
  new token only for that login and only with the scope, then returns to the page with `?ga4=edit_allowed` (or
  `edit_missing`, `edit_other_login`, `edit_error`), which the card shows once and takes out of the address; the
  person clicks Mark again (nothing is marked from the address).
- Ask AI: a sparkle button on each Google Analytics dashboard card (beside the drag handle; bottom right on
  scorecards) opens a chat bubble next to it (`components/dashboard/AskAiChat.tsx`: right of the button, else
  left, below or above; a sheet from the bottom on phones; grows with the messages; Esc, a click outside or the
  button again closes it) about that card's metric (`askMetricFor`; the card's own breakdown first, `focusFor`).
  The app does the digging, not the AI. `GET /api/ga4/explain?mode=periods` suggests periods from the card's daily
  series (spike / drop days against the same weekday, the 7 days that moved most, last 7 days, whole range), shown
  as suggested questions. `GET /api/ga4/explain` compares a period with its baseline (up to 7 days: the same days
  of the 3 weeks before, leaving out a week far from the others; longer: the period before), split by up to 12
  breakdowns, ranks what moved (rates split mix-aware so the parts add up), flags bot-like segments, and adds
  synced Google Ads totals, the social posts that went live around then (Content's posted drafts, Social posts rows
  by their Posted date) and the UTM links built in the Bulk Builder (rows' `builtAt`): from 2 weeks before the period
  to its end, the newest 5 of each, each link once (`linksAround`), with their UTM Content
  (each answer's free "Numbers from GA4" fold). Pure
  logic in `lib/explain.ts` (unit-tested), GA4 reads in `lib/explain-ga4.ts`.
  Typed questions name their own dates and metric ("in October", "last week", "Q3", "leads"), read by
  `lib/ask-question.ts` (no AI, unit-tested); otherwise the chat's last dates, else the dashboard's. A line above
  the input shows the dates it will use, with Change.
  Each question is one Claude call: `POST /api/ai/explain` (explain mode for a suggested question, or a typed
  question that follows on from the chat's last answer, `parentId`) sends just that compact summary
  (`aiDataText`, a few thousand tokens) to Claude (the route's `MODEL`, `@anthropic-ai/sdk`, server-side
  fallbacks on, effort low) and streams JSON lines back: `numbers`, `text` pieces, then `done` or `error`. The
  answer still finishes and saves if the chat closes (`after`). Claude gets until 8 seconds before the route's
  60-second limit (and isn't asked when gathering the numbers left less than 10 seconds); an answer stopped there is
  saved as cut, so its cost still counts (at the most it can have cost: `cutUsage`). Answers save per client in
  `ai_answers` (migrations `20261007_ai_answers.sql` and `20261008_ai_answers_card.sql` for the card, `widget_id`;
  RLS-no-policies, only `lib/ai-answers-store.ts` queries it); `GET /api/ai/explain?widget=` lists a card's chat
  (same filters) when it reopens. The same metric, dates, filters, bot rules, question and earlier answer reuse a
  saved answer at no cost (a period ending in the last 3 days is redone after 6 hours, as GA4 fills those days in).
  Monthly cap per account (`AI_MONTHLY_BUDGET_USD`, default $20, shared with Content, Campaign Creator's
  suggestions, report summaries and Campaign Plans through `lib/ai-budget.ts`) and
  10 asks a minute per person; admins see the month's spend in the bubble's header and each answer's cost; nobody
  else sees costs. Any signed-in team member (viewers too), never share links. No Search Console data yet.
- AI Overview (/dashboard/ai): the same GA4 report (`components/dashboard/GaDashboard.tsx`, `aiOnly`)
  limited to sessions from AI assistants: every request carries `ai=1`, which `lib/ga4-filters.ts` turns
  into a case-insensitive regex on sessionSource (`AI_SOURCE_PATTERNS`: chatgpt, openai, perplexity,
  gemini, copilot, claude.ai, deepseek, ...). Its layout saves separately (property key "<id>:ai",
  `?page=ai` on the layout routes). Search Console's API has no AI Overviews / AI Mode breakdown, so
  nothing from GSC is shown there.

- Bot Detection (/dashboard/bots, tab after AI Overview): `GET /api/ga4/bots` reports sessions, engaged
  sessions, engagement seconds and new/total users by country, city, source/medium, browser, screen
  resolution and landing page, plus a daily trend. `lib/bot-signals.ts` (unit-tested) scores each segment:
  engagement rate, seconds per session, new-user share, datacenter countries / cities, headless screen
  sizes, "(not set)" values; levels bot / suspicious / ok (min 5 sessions), and flags unengaged spike days.
  Page: scorecards (incl. bot sessions: likely-bot segments OR bot filter rules, counted once), sessions / engaged / bot sessions trend with spike bars, per-dimension tables (only flagged by
  default) with score and reasons, and remedies.
- Bot filter: per-client rules (`bot_filters`, migration `20261003_bot_filters.sql`; one dimension value
  each: country, city, source/medium, browser, screen size, landing page) plus `clients.bot_filter_enabled`.
  `applyBotFilter` (`lib/bot-filter.ts`) sets `PageFilters.exclude` in the overview, breakdowns, widgets and
  cities routes (and Signals / Screener), and `pageFilterExpr` adds a NOT (OR of inList) clause, so the dashboard, AI Overview, maps
  and the portal leave that traffic out. `?nobots=1` skips it ("Show raw traffic" chip on the dashboard).
  Managed on Bot Detection (which always shows raw traffic): "Add to bot filter" per row, "Add all likely
  bots" per table, a panel with the on/off switch, rules (remove) and manual add. `GET/POST/DELETE/PATCH
  /api/bot-filter` (changes need analyst); changes clear the browser report cache.

- Attribution (/dashboard/attribution tab; first-party, separate from GA4): a one-line GTM Custom HTML snippet
  `<script async src="<app>/t.js?k=KEY"></script>` per client (`clients.tracking_key`, extra
  `clients.conversion_events`; migration `20261004_attribution.sql`). `/t.js` (`lib/tracker-script.ts`,
  unit-tested in a fake browser) records a touch per visit whose source changes (UTMs, click ids, referrer;
  30-min idle), starting with every visitor's first touch, watches the dataLayer / gtag for `generate_lead`,
  `purchase` (value, currency, transaction id) and extras, waits for Google consent (analytics_storage) when
  consent mode is present (and stops sending once consent is withdrawn, or denied by a consent mode that loads
  later), and beacons to public `POST /api/collect`. Both public endpoints are rate-limited per IP (`/t.js` 300
  a minute, the collector 600, then 120 per key and IP), and the collector's tracking-key cache is capped. Touches and conversions
  stream into the app's own BigQuery (`lib/bigquery.ts`: REST + google-auth-library, service account in
  `BIGQUERY_SA_KEY`, project `BIGQUERY_PROJECT_ID`; dataset `attribution`, tables `touches` / `conversions`
  created on first use, day-partitioned on ts with a required partition filter, clustered by owner, client,
  visitor, 2-year partition expiry). Clients need no BigQuery of their own. `GET /api/attribution` runs two
  queries: per-conversion paths within a 7/30/60/90 day lookback (purchases deduped by transaction id),
  credited under six models (`lib/attribution.ts`, unit-tested), and first-touch acquisition (visitors whose
  first touch is in range, by channel, converted, days to convert). Setup at
  `/c/<slug>/integrations/attribution` (`/api/attribution/settings`: key, extra events, last-received status).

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
  LinkedIn for B2B). Not yet (backlog): the main result on dashboards, goals and reports, default layouts and UTM
  Options, sector warnings in the plan checks.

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

### Google Ads (read-only except Pause on the Campaigns page)
- Direct Google Ads API v26 over REST (`lib/google-ads.ts`; pure helpers in `lib/google-ads-core.ts`, unit-tested).
  Read-only except Pause on the Campaigns page: otherwise only listAccessibleCustomers and searchStream. The one write
  is campaignCriteria:mutate (`addNegativeKeyword` / `removeNegativeKeyword`, called only from
  `/api/google-ads/negatives`), sent only when an analyst or admin clicks Pause or Undo there and confirms it in a
  dialog: it adds one negative keyword per campaign, or removes one the app added. Nothing is ever changed
  automatically (no auto-pause, no writes from the sync or cron), and nothing else in an Ads account is ever created
  or changed. The route takes JSON requests only, so other sites can't trigger it.
  No developer token (Google retired them on 2026-09-09): access comes from the Cloud project that owns the OAuth
  client (Explorer access: 2,880 operations a day; `GOOGLE_ADS_DAILY_OPS` raises the app's budget after an upgrade).
- OAuth: the adwords scope is asked for only from the Google Ads page (`/api/ga4/oauth/start?ads=1`, incremental via
  include_granted_scopes; `ads=all` reconnects a revoked login; `login_hint` preselects the login).
  `google_accounts.scopes` records the granted scopes (callback and each token refresh); `needs_reconnect_at` is set
  when Google answers invalid_grant. A login that only granted Ads never becomes the default GA4 connection.
- Setup page (`/c/<slug>/integrations/google-ads`): each linked account's status (Up to date / Waiting for first sync /
  Needs attention with the reason), Sync now, requests used in the last 24 hours; admins pick the Google login and
  Load Ads accounts (walks manager accounts through the top manager as `login-customer-id`, at most 40 reads), grouped
  by manager, with the accounts linked to the client's GA4 property pre-ticked; up to 25 per client.
  `GET/PUT /api/google-ads/accounts` (admin), `GET /api/google-ads/status`, `POST /api/google-ads/sync` (admin).
- Data (migration `20261005_google_ads.sql`, RLS-no-policies): `google_ads_accounts` (one row per owner + customer ID,
  shared by every client that shows it: login, manager, currency, time zone, status, sync times),
  `google_ads_client_links`, `google_ads_campaign_daily` (campaign x day: cost_micros, impressions, clicks,
  conversions, conversions_value, in the account's own time zone and currency), `google_ads_api_calls` (one row per
  request, never tokens; the budget counts the last 24 hours, the nightly cron deletes rows older than 30 days).
  Only `lib/google-ads-store.ts` queries these tables, always with the service role. updated_at has no trigger:
  every write that changes a row sets it.
- Search terms (migration `20261009_google_ads_search_terms.sql`, RLS-no-policies): `google_ads_search_terms` (day x
  campaign x ad group x term x match type, with Google's term status; Performance Max rows have ad_group_id '') and
  `google_ads_negatives` (negatives added from the Campaigns page: keyword, EXACT / PHRASE, source term / pattern, the
  criterion resource name Undo removes, status active / existing (already in Google Ads, never removed) / removed,
  who and when; one live row per campaign + keyword + match type). `google_ads_accounts` gains terms_backfilled_at,
  terms_deep_synced_at, terms_synced_at and terms_error.
- Sync: Vercel Cron (`vercel.json`, 10:00 UTC) calls `/api/cron/google-ads` with `CRON_SECRET`. One searchStream per
  account: 90 days the first time, 30 days once a week (late conversions), otherwise the last 3 days; those days are
  replaced: the new rows are written first (`upsertInChunks`), then the rows of those days the run didn't write are
  deleted, so a run cut short keeps the earlier rows instead of leaving days empty (search terms and images too,
  unit-tested). The nightly run stops 480 operations short of the daily limit, setup screens 80 short. Rate limits and
  outages retry with backoff (3 tries); quota, project-not-approved and API-disabled stop the run. Errors become
  statuses with plain-language messages (`adsStatusMessage`).
  After the campaigns, the same sync reads search terms on their own 90 / 30 / 3 day schedule: `search_term_view`
  (Search and Shopping) and `campaign_search_term_view` for Performance Max, each part skipped when the account had
  no clicks in that kind of campaign and replaced on its own. A failure is saved in terms_error and never fails the
  campaign sync. Search terms are kept 120 days (the nightly cron deletes older rows).
  Then the Media Library's images, read-only, on their own 90 / 30 / 3 day schedule (see Media Library).
- Google Ads tab (/dashboard/ads, after Attribution, `?account=<customer ID>` opens one account; `components/dashboard/GoogleAdsReport.tsx`): `GET /api/google-ads/report`
  reads the synced rows only (never Google Ads; `reportRows` pages through them). Scorecards (spend, impressions, clicks,
  CTR, avg. CPC, conversions, cost per conversion, ROAS) with %Δ vs the previous period, a Day/Week/Month/Quarter trend
  with a metric picker, a sortable campaigns table, an account filter and Export (campaigns CSV). Totals never add up
  different currencies: one account, or all accounts in one currency (default: the currency most accounts use). Days
  before the first sync's 90-day window are left out and a previous period that reaches before it isn't compared.
  Sums, derived metrics (ratios from sums, cost in micros until then), buckets, sorting and formats live in
  `lib/google-ads-report.ts` (unit-tested).
- Ad Grants Health (`/c/<slug>/ad-grants`, sidebar after Campaigns, every role; `/ad-grants` redirects to the client;
  `lib/ad-grants.ts`, pure, unit-tested; `components/ad-grants/AdGrantsReport.tsx`): admins mark a
  linked account as an Ad Grants account on the setup page (`google_ads_accounts.ad_grants`, migration
  `20261216_ad_grants.sql`; `PATCH /api/google-ads/accounts` with `customerId` and `adGrants`, JSON only; activity
  `sources.ad_grants`; only the app's own row changes). Until the migration runs, the setup page and the page say to
  run it. Without a marked account the page links to the setup page; `?account=` picks one when there are several.
  It reads `GET /api/google-ads/grants` (any team member, not share
  links; synced rows only, never a Google Ads request): the current month and the 12 before, calendar months in the
  account's time zone, counting only complete days (through the day before the last sync) and leaving months before
  the synced data unknown, not zero (`grantCheck`). Google's rules (checked December 2026, links in `GRANT_LINKS`):
  account CTR of 5% each month, Smart campaigns left out (On target, At risk this month, Under 5% last month, Under
  5% two months in a row: Google can deactivate it until fixed); at least 1 conversion a month (None last month,
  None yet this month); up to $329 a day in US dollars, so spend against $329 x the month's days, the month's pace
  and what goes unused (only for accounts in USD). Then the rules the data can't check (`MANUAL_RULES`: the yearly
  survey, keeping the account active, the website rules, conversions that mean something), each linked to Google's
  policy. Account structure (`lib/ad-grants-structure.ts`, pure, unit-tested): for marked accounts only, each sync
  (after search terms) reads the enabled Search campaigns, ad groups, ads, keywords, sitelinks (campaign and account)
  and location targeting, 7 SELECT-only reads (`STRUCTURE_QUERIES`, call kind `grants`), into one snapshot per
  account in `google_ads_grant_structure` (migration `20261217_ad_grants_structure.sql`, RLS-no-policies, only
  `lib/google-ads-store.ts` queries it; replaced each read, a failed read keeps the last snapshot with its error;
  never fails the campaign sync; until the migration runs the reads are skipped and the page says to run it). The
  checks on read (`structureChecks`): Quality Score 1 or 2 (no score is exempt), single-word keywords (own brand
  names allowed), 2+ ad groups a campaign, 2+ sitelinks counting the account's, location targeting, the $2.00 max CPC
  under manual bidding and Maximize clicks (USD accounts only; lifted for conversion-based bidding), and 2+ ads an ad
  group as advice; each lists up to 100 lines to fix. The hand rules (`MANUAL_RULES`, each with how often it's due:
  survey yearly, account activity monthly, website every 6 months, conversions every 3) are a checklist: analysts tick
  one as checked today (`POST /api/google-ads/grants`, JSON only, `{ customerId, rule }`; activity `ads.grants_checked`)
  into `google_ads_grant_checklist` (migration `20261218_ad_grants_checklist.sql`, RLS-no-policies, the last tick per
  account and rule with who and when; until it runs the rules show without ticks). Alerts (`lib/ad-grants-alerts.ts`,
  unit-tested; read by `lib/ad-grants-data.ts`, shared with the page): `runAnomalyChecks` adds, for each marked account,
  the CTR status (at risk this month: warning; under 5% last month or two in a row: critical), no conversions last month
  (critical) or none yet after 14 counted days (warning), each failing structure rule (warning) and each checklist rule
  due (info), on the Anomalies tab (kinds `grants_*`, acknowledgeable, linking to the page), so the daily email lists
  each once like the other alerts.
- Campaigns page (`/c/<slug>/search-terms`, sidebar after UTM Builder; `components/search-terms/SearchTermsReport.tsx`):
  `GET /api/google-ads/search-terms` reads the synced terms only (never Google Ads; same account / currency scope as the
  Google Ads tab) and applies `lib/search-term-waste.ts` (pure, unit-tested). A term is flagged with 3+ clicks and
  either no conversions on spend of at least the usual cost per conversion, or a cost per conversion and spend of at
  least 2x it (the usual: the campaign's when it has 5+ conversions, else the account's); nothing is flagged in a
  range without conversions. Waste patterns: one- and two-word phrases that pass the same tests across 2+ terms against
  the overall cost per conversion (low-intent ones such as free, jobs, how to, diy from one term with half that spend),
  pruned so a pair and a word covering the same terms show once, with cautions when a pattern would also block
  converting terms or covers 25%+ of spend.
  Scorecards, the patterns list and a To review / All terms / Paused table (search, channel and campaign filters,
  sortable; stacked rows on phones), Copy in Google Ads' paste format (`[exact]`, `"phrase"`) and Export (CSV).
  Pause adds an exact match negative for a term in its campaign, or a phrase match negative for a pattern in each
  Search / Shopping campaign where it spent; Undo removes only negatives the page added. Both open a confirm dialog
  listing the campaigns first (the page behind it is inert while it's open). `POST/DELETE
  /api/google-ads/negatives` (analyst+, up to 20 campaigns a request, only accounts linked to the client and terms the
  synced data has in that campaign). Performance Max takes negatives only in Google Ads itself, so its terms get Copy
  only. Viewers see the page without Pause / Undo.
- Local check: `node --env-file=.env.local scripts/google-ads-check.mjs you@example.com [customer-id]`.

### Media Library (/c/<slug>/media)
- Every image asset of a client: the images in its Google Ads accounts (synced, read-only) and images the team uploads
  for other channels (LinkedIn, Meta, email, new variants). Sidebar after Campaigns; `/media` redirects to the client.
  `components/media/MediaLibrary.tsx`; pure helpers in `lib/media-library.ts` (unit-tested).
- Data (migration `20261010_media_library.sql`, RLS-no-policies): `google_ads_images` (the account's image library:
  name, Google's image URL, size, policy review), `google_ads_image_links` (where each image is set up: Performance Max
  asset groups, Responsive Display ads), `google_ads_image_daily` (day x image x source x campaign x field type:
  impressions, clicks, cost_micros, conversions, conversions_value; sources pmax, ads (Demand Gen and App), account /
  campaign / ad_group (image assets on Search, Performance Max brand logos)), `media_assets` (uploads: name, type,
  size, width / height, channel, campaign, status draft / in review / approved, utm_content unique per client, who and
  when) and the private storage bucket `media-library` (10 MB, PNG / JPEG / WebP / GIF, no storage policies).
  `google_ads_accounts` gains images_backfilled_at, images_deep_synced_at, images_synced_at and images_error. The
  Google Ads tables are queried only by `lib/google-ads-store.ts`; `media_assets` and the bucket only by
  `lib/media-store.ts`, always with the service role.
- Sync (after campaigns and search terms, SELECT only): the asset library (up to 5,000 images), daily results from
  asset_group_asset, ad_group_ad_asset_view, customer_asset, campaign_asset and ad_group_asset, and where images are
  set up (asset groups, Responsive Display ads, which Google gives no per-image results for). Each part only when the
  account ran that kind of campaign in the window or the last 30 days, 3 requests at a time, retried once in a plainer
  form when Google rejects a field. Parts save on their own; failures go to images_error and the 90 / 30 day
  timestamps only advance once every results part has loaded. Result days are kept 120 days (nightly cron).
- `GET /api/media` (date range, `client=`): the synced rows only (never Google Ads), the uploads with signed view URLs
  (1 hour), and the uploads' GA4 results: sessions, engaged sessions and key events by `sessionManualAdContent`
  (utm_content, case-insensitive, 250 values per report, the client's bot filter). Uploads: `POST /api/media/uploads`
  (analyst+, JSON only, 20 a minute per person) signs one-time upload URLs (2 hours) for 1 to 20 files; the browser
  uploads each file and a 480px WebP thumbnail it makes (none where the browser can't make WebP) straight to storage,
  then `POST /api/media/assets` saves them after checking each stored file's size and type (a mismatch is removed).
  Files no saved image uses (a save that failed, an upload that stopped, a deleted client's) are removed by the
  nightly cron once a day old (`pruneUnsavedUploads`, up to 5 seconds a night, unit-tested).
  `PATCH` edits name, channel, status, campaign and utm_content; `DELETE` removes rows, then files. 1,000 uploads per
  client.
- Score (0 to 100, `scoreItems`): each rate is smoothed toward its group's pooled rate, then 50 + 50 x tanh(log2 of
  rate / pooled rate): 50 is the group's average, about 88 twice it, about 12 half of it; the score averages the rates
  the group has any of. Google images: CTR and conversion rate against the account's other images in the same
  placement and role (image or logo), with 1,000+ impressions and 3+ such images. Uploads: key event rate and
  engagement rate against the channel's other uploads with 100+ GA4 sessions (3+). Otherwise "Not enough data"; no
  score for images Google gives no per-image results for. 60+ green, 40 to 59 amber, below 40 rose.
- Page: Upload images (analyst+) and Export (CSV); account filter, "Google Ads updated", date range (default last 30
  days); notices for setup, the first sync, sync problems and GA4; tiles (Images, Ran in these dates, Scored, Need
  attention: disapproved or limited); search (names, campaigns, utm_content), Source / Channel / Status / Sort (score,
  newest, name), Grid / Table, 60 at a time. A card opens a side sheet: score note, results, by placement and campaign,
  where it's set up, and for uploads the tagged link (`buildUtmUrl` with the image's utm_content) plus edit and delete.
- Images: Google's go through the app's image optimizer (`next.config.ts` remotePatterns: tpc.googlesyndication.com
  /simgad only, as the optimizer is public; cached 31 days), then Google's own URL, then a placeholder. Uploads use plain
  `<img>` with their signed URLs (`components/media/Picture.tsx`, shared with Impact Test and Campaign Plans).
- Impact Test (`/c/<slug>/impact-test`, sidebar after Media Library, `components/media/ImpactTest.tsx`; pure logic in
  `lib/impact-test.ts`, unit-tested; old `/c/<slug>/media/test` links redirect with their query): compare 2 to 6 images
  of one kind (Google Ads images with each other, or uploads with uploads). In the Media Library, "Select to compare"
  (grid or table; `/media?select=1` opens in it, the page's New test) picks them, lettered A to F in pick order, and
  Compare opens `?items=g:<customer>:<asset>,...|u:<uuid>,...&start=&end=` (`testQuery`). Without `items` the page lists
  the saved tests, each with its images and where it stands now (the test page's headline, `summarize`, naming the
  images): results load for the newest 25, 3 at a time, through the same URL the test page uses (so an opened test
  shows at once); a test that has kept updating for more than a year says so instead (`rangeTooLong`).
  `GET /api/media/test` (items, startDate, endDate up to a year, `client=`; any team member): Google images from the
  synced rows only (never Google Ads), only in the client's linked accounts, as daily rows per placement; uploads get
  daily GA4 sessions, engaged sessions and key events by `sessionManualAdContent` (utm_content, case-insensitive, the
  client's bot filter). The browser runs the test, so the placement filter (All, or one placement 2+ images ran in) is
  instant.
- Test rules (`runImpactTest`): only the days every image ran are compared (from the latest first day with results to
  the earliest last day); an image with no results in the dates is left out. Metrics: Google images CTR (binomial),
  conversion rate (per click, Poisson) and cost per conversion (conversions per unit of spend, shown inverted; only when
  every image's account has one currency); uploads engagement rate (binomial) and key event rate (per session,
  Poisson). Day-to-day swings beyond chance (Pearson X2 / df of an image x day fit, at least 1) widen everything.
  A metric needs 7+ days together and 5+ expected events per image, then every pair is tested and Holm-corrected at
  95%: the leader is the winner only when it's clearly ahead of every other image. Otherwise "Keep testing" with
  roughly how many more days (and impressions, clicks, spend or sessions) at the current pace give an 80% chance of a
  clear result, or "Too close to call" when that's over 180 days. Each card shows each image's value with its 95%
  interval (Wilson / Poisson score), and a chart shows each image's running value. Warnings when images ran mostly in
  different placements, mix logos and images, or uploads ran on different channels. Export (CSV).
- Saved tests: what to compare (items, the names then, start, and an end date or null to keep updating), never results,
  in the browser data key "impactTests" (`useStoredState`, synced per client to `client_data`; analyst+ save and
  delete, everyone with the client sees them; up to 100, `cleanSavedTests`). It syncs like the other browser data
  (`lib/storage.ts`, see Clients): each save or delete is applied to the account's latest copy, so one person's save
  doesn't drop a test someone else saved since.

### UTM Options (/options, a UTM Builder tab)
- Three cards (Sources, Mediums, Campaigns): "Add new" input + add button, value chips
  with x to remove, Reset to Defaults. "About UTM Parameters" explainer section.
- Import from GA4 (with a property connected): the last 90 days' session sources, mediums and campaigns
  (`/api/ga4/report` utm-breakdown; GA4's placeholders such as "(not set)" and "(direct)" left out) are added to the
  lists.
- These values populate the Bulk Builder dropdowns.

### Campaign Performance (/campaign-performance)
- Each campaign's GA4 results next to its Google Ads spend, in a date range (default the last 28 days). It replaced
  Campaign Sessions: `/campaign-sessions` links redirect here, query kept. `components/campaigns/CampaignPerformance.tsx`;
  pure helpers in `lib/campaign-performance.ts` (unit-tested).
- `GET /api/campaigns/performance` (any team member, not share links; up to 3 years; computed on read, never stored):
  one GA4 report by sessionCampaignName (sessions, engaged sessions, key events, revenue; the client's bot filter; the
  10,000 campaigns with most sessions, and GA4's totals so the tiles count every campaign) and the client's synced
  Google Ads campaigns (never a Google Ads request; the accounts in the currency most of them use, as on the Google Ads
  tab). With `campaign` (repeated for each GA4 spelling of one name) it answers for that campaign instead: sessions by
  utm_content, source / medium, landing page and day, its Google Ads campaigns and their daily spend.
- One row per name, ignoring case and spaces at the ends (`campaignKey`): GA4's spellings of a name add up (flagged
  "N spellings", as GA4's own reports keep them apart), and a Google Ads campaign joins the row with its name (GA4
  reports auto-tagged traffic under it). GA4's placeholders such as "(direct)" and "(organic)" aren't campaigns. Built
  here: the Bulk Builder's rows (every project, Social posts too), UTM Options and posts marked as posted in Content.
- Page: tiles (campaign sessions and their share of all sessions, engagement rate, key events, revenue when there is
  any, campaigns built here with sessions, Google Ads spend), then the table, 25 a page: views All, Built here, Google
  Ads and Not built here (sessions under a name that wasn't built here and didn't spend in Google Ads: often a naming
  mismatch), search (names and spellings), sortable columns: sessions, engagement rate, key events, key event rate,
  revenue, spend and cost per key event (Google Ads spend per GA4 key event, only when the synced data covers every day
  of the dates: from their first day to their last, which needs the nightly sync to have filled it in; `adsComplete`).
  Badges: Built here, Google Ads, No sessions yet, No GA4 sessions (spend without GA4 sessions: check auto-tagging and
  the GA4 link). Without GA4 the built campaigns and their spend still list. Notices for Google Ads data still
  syncing, starting after the first day or complete only up to a day before the last (`adsCoverage`; the spend tile
  says how far it goes), failing or in other currencies. Export (CSV) writes the rows shown.
- A campaign opens a side sheet: its numbers, a Day / Week / Month / Quarter chart (sessions, engaged sessions, key
  events or Google Ads spend), UTM Content and links (GA4 sessions per utm_content, with the links built here for the
  campaign: copy, Open in Content, Open in Bulk Builder for analyst+; a built link with no sessions yet still shows),
  Source / medium, Landing pages and its Google Ads campaigns (Open in the Google Ads tab).

### Audiences (/c/<slug>/audiences)
- Who visits and converts, for "who gives, and how do we find more like them" (sidebar after Campaign Performance,
  every role; `/audiences` redirects to the client). `components/audiences/Audiences.tsx`; pure helpers in
  `lib/audiences.ts` (unit-tested). `GET /api/audiences` (any team member, not share links; up to 3 years; computed on
  read, never stored): GA4 with the client's bot filter, the dates and the same number of days before
  (`previousRange`), users, sessions, engaged sessions, key events and revenue for the property's own audiences
  (`audienceName`, up to 200), age, gender and interests (`userAgeBracket`, `userGender`, `brandingInterest`, top 50),
  plus the totals. GA4's placeholders ("(other)", "unknown") list last. Audiences count only from the day they were
  made in GA4, and a visitor can be in several (the page says both). Age, gender and interests need Google signals and
  GA4 hides small groups: with nothing but placeholders the page says so (`hasDemographics`). Export (CSV, every
  breakdown, Google Ads too).
- Google Ads audiences (`lib/ads-audiences.ts`, pure, unit-tested): each sync, after search terms, reads per account
  (SELECT only, call kind `audiences`, on the search terms' 90 / 30 / 3 day schedule with its own
  `audiences_*` timestamps and error on `google_ads_accounts`) audiences added to ad groups and to campaigns
  (`ad_group_audience_view`, `campaign_audience_view`: remarketing and customer lists, interest and in-market, custom
  and combined segments), `age_range_view` and `gender_view` (each part saved on its own, tried once in a plainer form,
  the window advancing only once every part loaded; never fails the campaign sync), then the account's lists
  (`user_list`, up to 2,000, replaced each time). Tables (migration `20261220_ads_audiences.sql`, RLS-no-policies, only
  `lib/google-ads-store.ts` queries them): `google_ads_audience_daily` (part x day x campaign x ad group x criterion,
  kept 120 days, the nightly cron deletes older) and `google_ads_user_lists`. The page's Google Ads card
  (`readAdsAudiences`, `lib/campaign-data.ts`; synced rows only, the accounts in the currency most use, the days every
  one has results for): each audience summed across campaigns by type and name (`adsAudienceRows`) with spend, clicks,
  CTR, conversions, cost per conversion and ROAS (when there's conversion value), and age and gender; notes for Ad Grants
  spend being the grant and for Performance Max and Smart campaigns giving no results per audience.
- Both together (`lib/audience-suggestions.ts`, pure, unit-tested): each GA4 audience says whether the ads use it
  (`adsUse`, by name: Used in ads, In Google Ads not used yet (one of the accounts' lists), Not in Google Ads), with
  its name to copy into a plan's audience field. Suggestions on top, by rules from the client's numbers (`RULES`), each
  with the numbers behind it: Grow (a GA4 audience with 100+ sessions and 5+ key events whose key event rate's 95%
  Wilson lower bound is 1.2x the site's, or revenue per session 1.5x, that the ads don't use; what to do depends on
  whether it's a list already), Bid up and Cut back (Google Ads audiences against the account, whose baseline is the
  age rows: ROAS when there are conversion values, else cost per conversion, Ad Grants by conversions per click; 5+
  conversions to call one better, spend of 2 conversions at the account's cost to call one worse), Find more like the
  best one, or "No suggestions yet". Nothing is ever changed in an Ads account.

### Monthly goals (Clients page and dashboard)
- Monthly targets per client, each optional: leads (GA4 key events, `detectKeyMetric`), sessions (GA4), Google Ads
  spend and Google Ads cost per lead (synced spend divided by synced conversions; lower is better). Pure logic in
  `lib/goals.ts` (unit-tested), the daily numbers in `lib/goals-progress.ts`, the editor, lines and card in
  `components/goals/`.
- Data (migration `20261014_client_goals.sql`, RLS-no-policies, only `lib/goals-store.ts` queries it): `client_goals`,
  one row per client and month (leads, sessions, ads_spend, ads_cpl, the money goals' currency, who saved it and
  when). A month uses the latest row at or before it, so goals carry over until someone changes them; a row with every
  goal empty ends the ones before. Progress is computed on read, never stored.
- `GET /api/goals` (any team member who can see the client, not share links; `month` from 3 years back to a year
  ahead, default this month in the client's time zone: its GA4 property's, else its Google Ads accounts', else UTC):
  the goals in effect, the month they were set in and a line per goal; `edit=1` gives only what the editor needs.
  `PUT` (analyst+, JSON only) saves a month with the version it read (`expectedUpdatedAt`; 409 with the latest when
  someone saved since). The write checks it too (`saveGoalRow`: an insert for a month without a row, else an update of
  the row with that version), so of two saves at once only one goes through. Money goals save in the currency most of
  the client's Google Ads accounts use, and spend counts only the accounts in the goals' currency.
- Pacing: only complete days count (GA4 through yesterday in the property's time zone, with the client's bot filter;
  Google Ads through the day before each account's last sync). The projection adds the month's remaining days at this
  month's pace against each weekday's level in the 8 weeks before it (a plain run rate with under 4 weeks of history;
  counts lean on those weeks while the month has little data). Under 7 complete days it's an "Early estimate" without
  color. Leads and sessions: on track at 100% of the goal or more, slightly behind from 90%, else behind; met or
  missed once the month is over. Spend: on budget within 10% either way, else over or under. Cost per lead: on target
  at or below it, slightly above up to 15% over, else above. Statuses go by the whole percent shown. A goal without
  its data says why (no GA4 property, no linked Google Ads accounts, data still syncing, ...), with the kind of reason
  (setup, waiting, error, unavailable), so the monthly report's print and portal say it in the client's words instead
  of the team's steps (`clientGoalNote`).
- Clients page: each card shows this month's goals with Edit goals, or Set monthly goals (analyst+);
  `/api/clients/overview` adds `goals` for clients with goals around this month. Dashboard: the Monthly goals card
  (Edit goals for analyst+). The editor is a side sheet: a month picker, the four goals, Clear all.

### Reports (/c/<slug>/reports)
- A client's month of results, to send them: GA4, the month's goals, Search Console, Google Ads and the posts that went
  out, each against the month before and the same month a year earlier (while the month is under way, its days so far
  against the same days of both). Sidebar after Campaign Performance (every role); `/reports` redirects to the client;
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

## GA4 integration (real data)
- Reading GA4 uses the Google Analytics Data API over REST with the client's Google login (OAuth refresh
  token from `getGa4Connection`, exchanged by `getAccessToken`) and its numeric Property ID (NOT the
  Measurement ID, which only sends data). No service account and no GA4 client library.
- Every server GA4 report goes through `lib/ga4-api.ts` (`runReport`, or `runReportWithMeta` for the property's time
  zone, currency, row count and totals; `batchRunReports`, or `batchRunReportsWithMeta` for each report's row count:
  retries 429 and 503, `Ga4Error`, `ga4FailureMessage`, `detectKeyMetric`).
- /api/ga4/report: POST { startDate, endDate, reportType } for the client in `client=`, with the client's bot filter;
  reportType `utm-breakdown` (campaign, source and medium x sessions, for UTM Options' Import from GA4). Returns rows.
- No property connected -> a connect prompt, never sample data.

## Builder data (browser, synced per client)
- `useStoredState` keys (`lib/storage.ts`), stored as "<key>@<slug>" and synced to `client_data` (see Clients):
  - utmOptions { sources[], mediums[], campaigns[] }. Defaults:
    sources [google, facebook, newsletter, twitter]; mediums [cpc, banner, email, social];
    campaigns [spring_sale, product_launch, black_friday].
  - bulkProjects { projects: [{ id, name, rows: [{ id, baseUrl, source, medium, campaign, content?, generatedUrl,
    builtAt?, postedAt?, postUrl? }] }], activeProjectId }. `content` is the row's UTM Content and `builtAt` when its
    current link was made (older rows have neither; `rowContent` reads their UTM Content from the link). Social posts
    is the project with id `social-posts`, whose rows add `postedAt` (YYYY-MM-DD) and `postUrl`.
  - dashboardPages (custom dashboard page names) and impactTests (saved Impact Tests).
- `/api/client-data` takes only those four keys. The GA4 property comes from the server (`useGa4PropertyId` reads
  `/api/ga4/connection`), never from browser storage.

## URL assembly rules (must be correct)
- encodeURIComponent all values; if base already has a query, append with &;
  keep UTMs before any #fragment; trim whitespace; validate base is http(s).

## Env vars (Vercel; `.env.example` explains each)
- Public: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  NEXT_PUBLIC_SITE_URL (else VERCEL_PROJECT_PRODUCTION_URL, which Vercel sets), NEXT_PUBLIC_GTM_ID,
  NEXT_PUBLIC_META_PIXEL_ID.
- Server-only: SUPABASE_SERVICE_ROLE_KEY. GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (GOOGLE_OAUTH_REDIRECT_URI
  optional). BIGQUERY_SA_KEY (BIGQUERY_PROJECT_ID optional): attribution storage. ANTHROPIC_API_KEY: Campaign Creator
  AI, Ask AI, Content, report summaries and Campaign Plans. AI_MONTHLY_BUDGET_USD: optional, their shared spending
  cap per account per month (default 20). CRON_SECRET: Vercel sends it to cron routes (Google Ads nightly sync, the
  daily email). GOOGLE_ADS_DAILY_OPS: optional, the Cloud project's Google Ads operations a day (default 2880, Explorer).
  RESEND_API_KEY and EMAIL_FROM (e.g. `UTMBuilder <digest@yourdomain.com>`, on a domain verified in Resend): the daily
  email; without both, nothing is sent.

## Rules
- Next.js App Router, Tailwind, recharts; Google APIs over REST. Keep other deps light;
  custom table, no heavy grid libs. One-click copy everywhere.
- Save persists the page's data (browser storage, synced per client); Export downloads relevant data as CSV.
- Any metric not from the app's own data must come from GA4 (or Search Console / Google Ads) when connected, or be
  clearly labeled sample data when not. Never present fake numbers as real.
- No em or en dashes in the app, its copy or its docs: a colon, comma, parentheses or "to" instead
  (`test/no-dashes.test.ts` checks src, docs, README.md, CLAUDE.md and .env.example; place names in `src/data` are
  exempt).
- One shared copy of each helper: calendar dates (`lib/dates.ts`: `isIsoDate`, `dateParam`, `addDays`, `daysBetween`,
  `weekdayOf`, `todayUtc`, `todayIn`; in the browser `localToday` and `formatWhen`), money (`formatMoney` in
  `lib/google-ads-report.ts`, with a "text" style for sentences), copy to clipboard (`copyText`, `lib/clipboard.ts`,
  which falls back to a prompt), Escape to close (`lib/use-escape.ts`), JSON-only requests (`isJsonRequest`,
  `lib/request-guard.ts`; 415 otherwise), the utm_content rule (`UTM_CONTENT_RE` / `cleanUtmContent`, `lib/utm.ts`),
  the punctuation after a link found in text (`trimLinkEnd`, `lib/utm.ts`),
  reading a streamed JSON lines response in the browser (`readJsonLines`, `lib/ndjson.ts`), naming the PDF a page
  prints to (`usePrintTitle`, `lib/use-print-title.ts`), checking a cron route's CRON_SECRET (`cronAuthorized`,
  `lib/cron-auth.ts`), sending an email (`sendEmail`, `lib/email.ts`), showing what depends on the browser's clock or
  time zone only once hydrated (`useInBrowser`, `lib/use-in-browser.ts`), the sidebar's shared counts of what needs
  someone (`attentionStore`, `lib/use-attention.ts`) and server reads that can match more rows than Supabase returns
  at once (1,000) or more ids than fit in a request's address (`allRows` and `paged` read a page at a time by id,
  `chunked` splits id lists 100 at a time: `lib/db-paging.ts`).
- Text someone pastes, uploads or imports is read in one pass: no pattern that goes back over a long run again and
  again (a run then `$`, as in /[.,)]+$/, or a tag search that can run past the next "<", as in /<a[^>]*?>/); a loop
  or a pattern that stops at the next "<" instead. Tests time such crafted input (`test/bulk-import.test.ts`,
  `test/docx-text.test.ts`).
- Rate limits: `rateLimit` (`lib/rate-limit.ts`, in memory per server instance, best effort) drops its own expired
  windows once a minute and refuses keys over 256 characters without storing them (`MAX_KEY_CHARS`); routes only call
  `rateLimit`, and public routes check a token's shape before it goes into a key.
- JSX text: the compiler (SWC) drops the space at the start of text that follows an element or {expression} on the
  same line when the text runs onto another line and contains an entity such as &apos;. Put {" "} before such text
  (`test/jsx-text-spaces.test.ts` fails on it).
- Cards (`components/Card.tsx`) fit their content: no h-full on Card, which stretches every card in a page's main to the
  page's height. A row whose cards share the tallest one's height stretches them itself: a grid stretches its own
  cells, and a dashboard cell (`SortableWidget`) or a wrapped grid item sets h-full on the `[data-card]` inside.
- Privacy policy (`app/privacy/page.tsx`) stays true to the code: what the app collects, each Google permission and
  the one thing `analytics.edit` and `adwords` may change, what's stored and for how long, and where data goes
  (providers, Anthropic, Resend, tags). A change that adds any of these updates the policy in the same PR, and a new
  use of Google data needs users told and asked first. Google's verification checks the policy against the app
  (`docs/google-verification.md`).

## Marketing site (public)
- Home (`app/page.tsx`: the live `HeroBuilder`, features in `components/marketing/FeatureSections.tsx`), landing
  pages for ad campaigns (`app/lp/*`: every claim must be true of the app today), the blog (`app/blog`, posts in
  `lib/blog/posts`), privacy and terms, `sitemap.ts` and `robots.ts` (the app, its API and client pages disallowed).
- Tags: Google Tag Manager and the Meta Pixel (`components/analytics/SiteAnalytics.tsx`, only when
  NEXT_PUBLIC_GTM_ID / NEXT_PUBLIC_META_PIXEL_ID are set) run on the public pages only: `TAGGED_PAGES` in `lib/tags.ts`
  (home, blog, landing pages, privacy, terms and the welcome page; unit-tested), and only in a tab whose first page was
  one of them. There every link to another page of the site loads it in full (`fullLoadTarget`), so the tags never
  reach the app, sign-in, sign-up, client portal links, campaign plan review links, invites, shared projects or
  unsubscribe (where addresses and
  buttons carry Google data or tokens), and the referrer they read is only the origin (`Referrer-Policy:
  strict-origin`, see Auth); the Pixel doesn't follow page changes (`disablePushState`). Events
  (`lib/analytics.ts`, dropped off those pages; Pixel calls made before it loads are queued): account_created (from the
  welcome page, with the Pixel's CompleteRegistration), builder_used_no_signup and copy_utm (the home page's builder)
  and ui_click (each click on a tagged page, for GTM triggers). The privacy policy names those pages and events: change
  them together.
- Testimonials (`lib/marketing/testimonials.ts`) show only once real ones are added. Never invent quotes.
- Onboarding: `components/OnboardingTour.tsx` walks a new person through the UTM Builder and its tabs (Bulk Builder,
  Campaign Creator, UTM Options), then Campaign Performance, the first time they sign in; finishing or skipping saves
  `tour_completed_v1` in their user metadata (and a flag in the browser).

## Auth (accounts)
- Supabase Auth, two methods: email + password, and Continue with Google.
- Use @supabase/ssr for Next.js App Router: browser + server clients; the session is refreshed in the proxy
  (`src/proxy.ts`, which calls `lib/supabase/middleware.ts`).
- Pages: sign-up, sign-in, sign-out. Protect the app so only logged-in users reach it;
  redirect logged-out visitors to sign-in (and back to that page after). Otherwise sign-in lands on the
  Dashboard (`/dashboard`, the last client's), as do `/`, `/sign-in` and `/sign-up` while signed in.
- Welcome step (`lib/welcome.ts`, unit-tested): the proxy sends a new account's first full page load of the app
  (created in the last 30 days, no `signup_tracked` in its user metadata) to `/welcome`, keeping the page it asked for
  in the httpOnly `welcome_next` cookie (10 minutes), never in the URL. The welcome page (`components/auth/
  WelcomeStep.tsx`) reports account_created (see Marketing site), then `/auth/continue` saves `signup_tracked` and opens
  that page; if the save fails, the `welcome_done` cookie (30 days) keeps the account from coming back to it. Email
  sign-in ends with a full page load (`window.location.assign`) so the proxy sees it; Google sign-in arrives through
  the OAuth callback's redirect. The proxy's redirects keep its refreshed session cookies (`redirectKeepingSession`).
- Env: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY.
- Bot protection: Cloudflare Turnstile (@marsidev/react-turnstile) on the email sign-up and sign-in form
  (`components/auth/AuthForm.tsx`), token passed as `options.captchaToken`; submit stays disabled until a
  token exists and the widget resets after each attempt. NEXT_PUBLIC_TURNSTILE_SITE_KEY; the secret key
  lives in Supabase Auth > Attack Protection. Google OAuth doesn't use it.
- After sign-in (`?redirectedFrom`, the OAuth callback's `next`) only a path on the app is followed:
  `safeNextPath` (`lib/safe-redirect.ts`, unit-tested) reads it with the URL parser, as browsers do, so
  "/\host", tabs or "/.//host" can't lead to another site.
- Cross-site writes: the proxy (`lib/supabase/middleware.ts`) answers 403 to /api POST, PUT, PATCH and DELETE
  whose Sec-Fetch-Site is cross-site or same-site (`isCrossSiteWrite`, `lib/request-guard.ts`, unit-tested),
  except the tracking collector and the daily email's one-click unsubscribe (`OPEN_TO_OTHER_SITES`). `?share=` skips
  sign-in for /api GET and HEAD only (`isPortalRead`).
- Headers (`next.config.ts`): `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin` everywhere (other
  pages and sites learn only the origin, never an app address, a token or `redirectedFrom`, which the public pages'
  tags would otherwise read from the referrer; Turnstile still gets the origin); `X-Frame-Options: DENY` and
  `frame-ancestors 'none'` everywhere except client portal links (/portal), which can still be embedded.

## Account page (/account)
- Shows the logged-in user's profile: name, email, avatar (from Google metadata when present),
  sign-in method (Google or email), account created date, last sign-in.
- Edit display name via supabase.auth.updateUser({ data: { full_name } }).
- Change password for email/password users via supabase.auth.updateUser({ password }).
- Sign out (it removes the builder data kept in the browser, see Clients). Optional delete-account (needs a server
  route with the service_role key).
- Daily email card (`components/notifications/DailyEmailCard.tsx`): the person's own switch for the daily email (see
  Notifications), when the last one went out, Preview today's email (what it would say now, shown in a sandboxed
  frame) and Send it to me now (once email is set up). Notes say when the migration or the email settings are missing.
- Reachable from a profile menu in the sidebar.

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
- Plans (`lib/plans.ts`, unit-tested; `user_plans` table, default 'business'): Business = 1 client and
  1 Google login, Agency = unlimited. Enforced in `POST /api/clients` and the OAuth callback
  (`?ga4=plan_limit`). No billing yet: set a plan in Supabase.
- Several Google logins (`google_accounts`, migration `20260929_google_accounts_and_plans.sql`, which
  copies each user's login and points existing clients at it). Each client stores `google_account_id`
  (GA4) and `gsc_google_account_id` (Search Console); `getGa4Connection` reads with those logins.
  Connecting a new email only adds a google_accounts row, never replaces the default login.
- Add client wizard (`/clients/new`): name + website, GA4 property from any login (grouped, searchable,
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

## Activity log (/activity)
- Who changed what across the account, for admins and the owner (sidebar after Team, not client-scoped;
  `app/(app)/activity/page.tsx`). Pure helpers in `lib/activity.ts` (unit-tested): each action, the details it keeps
  and the sentence it reads as (`describeActivity`). Content drafts and dashboard layouts keep their own history
  (`content_draft_events`, `dashboard_layout_versions`), so they aren't repeated here.
- Data (migration `20261017_activity_log.sql`, RLS-no-policies, only `lib/activity-store.ts` queries it):
  `activity_log`, one row per change: owner, the client it was about (slug and its name then; none for the account's
  own changes: the team and Google logins), who made it (user id and email then), the action (`<group>.<what>`), its
  details (names and values, never tokens, passwords or keys: `cleanDetails` drops such keys and caps the size) and
  when. Written once, never updated; the nightly cron (`/api/cron/google-ads`) deletes rows older than 2 years.
- Recorded by the routes that make the change (`recordActivity`), only once it went through and only when something
  changed. The row is written after the response (`after()`); a failure is logged and never fails the change. Covered:
  team invites, role, client and approval changes, removals and joins; Google logins connected (with what they can
  read), allowed to mark key events and disconnected; a client's GA4 property, Search Console site, linked Google Ads
  accounts and which are Ad Grants accounts, Ad Grants checklist ticks, key events marked, the attribution tracking key and extra conversion
  events; Pause and Undo on the
  Campaigns page; clients added, their organization type and sector, dashboards locked and unlocked, Claude let see a client's Google Ads images or
  stopped; portal links created and turned off, report months
  shown and hidden in the portal, Bulk Builder projects shared (the Share request carries `client=`); bot filter rules
  added and removed, the filter turned on or off; monthly goals; report summaries written by Claude, edited and
  removed; the brand voice and the facts about the business; Media Library uploads, edits and deletes; campaign plans
  created (blank, copied, drafted by Claude or imported), their status changes and deletes, the versions sent to the
  client (for review or final), their review links (made, replaced, password set or removed, turned off), the
  client's decisions (under the name they typed, "(client)"), review comments the team deleted and their launch steps
  (ticked, unticked, notes, the team's own added, changed or removed).
- `GET /api/activity` (admins and the owner, not share links): newest first, 50 a page (`before` the last entry's
  id, `limit` up to 200), filtered by `client` (or `account=1` for the account's own changes), `group`, `person`
  (user id) and `q` (searches who, the client, the action and its details); `people=1` adds the people and clients
  to filter by. An admin limited to some clients sees those clients' entries and the account's own.
- Page: filters for the client (or the account), type, person and search; entries by day ("Today", "Yesterday",
  then the date), each with its sentence, who, the client and the type; Load more; Export (CSV, the newest 5,000
  entries the filters match, times where the reader is).

## Notifications (daily email)
- One email a day to each person something needs, so nobody has to open the app to find out. Pure logic in
  `lib/notifications.ts` (unit-tested: who gets what, the subject, the plain-text and HTML versions), the account's
  data in `lib/digest-data.ts`, sending in `lib/email.ts` (Resend's REST API with `RESEND_API_KEY` and `EMAIL_FROM`;
  3 tries on network errors, 429 and 5xx; an `Idempotency-Key` per person and day). No email service, no email.
- Who: each account's owner (unless they belong to another team) and the team members who joined, for the clients
  they can see (`accountRecipients`). It's on for everyone until they turn it off. What: drafts waiting for their
  approval (approvers) and their own drafts sent back or ready to post (writers), as Content's "Needs you" bar counts
  them (`attentionKind`); for analysts and admins, the campaign plans they sent that the client sent back or left
  comments on (every day until dealt with) or approved (once, within 30 days: `planApprovalKey`; the name the client
  typed shows in quotes with "(client)", or as "the client" when it reads like a link or an address:
  `clientNameText`) and the launch
  reminders of Approved and Live plans that nobody ticked (every day, up to 7 days late); new alerts from the
  Anomalies tab's checks (`runAnomalyChecks`; not acknowledged, not connection alerts), each listed in one email only:
  one an email of the last 30 days listed counts as still open (a line, not listed again); and for admins and the
  owner, the connection alerts (Google logins to reconnect, lost GA4
  access, Ads accounts that can't sync or whose data is old; one login counts once). Up to 5 of each per client, then
  a link to the rest. No email on a day nothing new needs them.
- Sent by Vercel Cron (`vercel.json`, 12:00 UTC, `DIGEST_HOUR_UTC`): `/api/cron/digest` with `CRON_SECRET`. The
  accounts whose emails today aren't all dealt with yet, the one that waited longest first (`runOrder`: never reached,
  then the earliest day reached, then the account whose client's checks waited longest). Each account gets its share
  of the checks' time (until 35 seconds in) by its number of clients, at least 8 seconds (`checkBudget`), and checks
  its clients 3 at a time, those never checked first, then the one checked longest ago (`checkOrder`); a client not
  checked in time is named at the end of the email instead. Emails go out until 50 seconds. The drafts, the plans sent
  to clients, the launch reminders and what the emails of the last 30 days listed are read apart: one that can't be
  read is left out of that day's emails, which say so (without the earlier emails, new alerts and client approvals
  wait for the next day), instead of stopping them. Each person's email is built, claimed (one row per person and day)
  and sent on its own, so one failure doesn't stop the others'. A rerun the same day takes only the accounts not
  reached (an email that failed or wasn't sent in time, or a part left out) and sends only what didn't go out. Every
  read takes all its rows, a page at a time and 100 ids a request (`lib/db-paging.ts`). Without RESEND_API_KEY and
  EMAIL_FROM it only cleans up.
- Data (migration `20261018_notifications.sql`, RLS-no-policies, only `lib/notifications-store.ts` queries it):
  `notification_settings` (one row per person: the daily email on or off, the unsubscribe token) and
  `notification_digests` (one row per person and day: sending / sent / failed, the counts, the alerts it listed,
  Resend's message id or the error). The cron deletes rows older than 90 days. `notification_runs` (migration
  `20261214_notification_runs.sql`, same rules): one row per account, the last day its emails were all dealt with and
  nothing was left out (`reached_on`) and when each client's checks last finished (`checked`, `mergeChecked`), kept while
  the account exists. Until it runs, the accounts go in a fixed order and nothing is recorded.
- Unsubscribe: every email links to `/unsubscribe?t=<token>` (public, noindex, a confirm button) and carries
  `List-Unsubscribe` and `List-Unsubscribe-Post` headers for the mail app's own button (RFC 8058): `POST
  /api/notifications/unsubscribe` (public, 30 a minute per IP, open to other sites; a GET goes to the page). The
  Account page's Daily email card turns it back on.
- `GET/PUT /api/notifications/settings` (the person's switch, when the last one went out, whether email is set up),
  `GET /api/notifications/preview` (the person's email as of now, built the same way; 6 a minute), `POST
  /api/notifications/test` (sends that to them now; 3 an hour, nothing saved).

## Measurement / Signals (indicator engine)
A statistical indicator engine over the connected GA4 property's daily series,
surfaced on `/c/<slug>/measurement/signals` under the `(app)` shell.

- Ownership is per-user + `property_id` (this repo has no workspaces / `site_id`).
  Every server query filters on `user_id` and `property_id`.
- `indicator_signals` (migration `20260904_indicator_signals.sql`) stores one
  row per fired signal only. Indicator values are computed on read server-side
  and never persisted, so alerts fire once instead of repeating. RLS is enabled
  with no policies: server-only access via the service role.
- Metrics: sessions, conversions (GA4 keyEvents), conversion rate
  (keyEvents / sessions). Cost-based metrics (cost per acquisition, ROAS) aren't
  charted here yet (Google Ads data is on the Google Ads tab) and are shown disabled, not hidden.
- `lib/indicators/` is pure TypeScript with unit tests. Count metrics use
  classical multiplicative deseasonalization + two-sided CUSUM with a lagged
  baseline and a count-volume guardrail; rate metrics use Wilson score
  intervals. No RSI / MACD / oscillators. The two most recent days are excluded
  from signal generation (GA4 restates recent days) and rendered as provisional.
- Anomalies tab (after Conversion rate; `?view=anomalies`, `components/signals/AnomalyFeed.tsx`): one feed of unusual
  changes, computed on read by `GET /api/anomalies` (one client's checks in `lib/anomaly-checks.ts`, `runAnomalyChecks`,
  which the daily email runs too; detectors in `lib/anomaly-detect.ts`, shared types and helpers in
  `lib/anomalies.ts`, both unit-tested; the lookback and gap filling shared with the Signals route in
  `lib/signals-ga4.ts`, GA4 reads through `lib/ga4-api.ts`). GA4 (same
  400 days, bot filter and engine as the charts): level shifts in sessions, conversions and conversion rate (settled
  CUSUM signals grouped into episodes, stored in `indicator_signals` like the Signals tab does), conversions at zero
  while sessions come in, and days with no data (both against the same weekdays of the 4 weeks before, up to the
  property's last complete day). Google Ads (synced rows only, never a Google Ads request): a campaign's day well above
  the same weekday's median of 6 weeks, a campaign or the whole account that stops spending (paused ones excluded),
  CTR / cost per click / cost per conversion over the last 7 days against the 4 weeks before (CPA ends 2 days early),
  and conversions at zero for 3+ days while clicks continue; for Ad Grants accounts, the program's rules (see Ad
  Grants Health). Connections: Google logins to reconnect, lost GA4 access
  (403), Ads accounts that can't sync, Ads data older than 36 hours. Alerts resolve on their own once the numbers are
  back to normal. Acknowledge / Reopen (analyst+, not for connection alerts): `POST/DELETE /api/anomalies/ack` saves
  in `anomaly_acks` (migration `20261006_anomaly_acks.sql`, RLS-no-policies, rows kept 180 days); a GA4 shift also
  marks its `indicator_signals` rows. Nothing is ever changed in an Ads account.

## Screener (indicator scan)
`/c/<slug>/screener` runs the indicator engine across many GA4 dimension values (campaign,
source, medium, landing page) and returns the ones triggering a condition (CUSUM
break, percent off baseline, SMA crossover), ranked, with a volume floor.

- A rebuild is planned and on hold: a review found these conditions mostly noise. The plan, the tested replacement
  check and its results are under Parked in `docs/backlog.md`.

- `lib/indicators/screen.ts` is the pure scan engine (unit-tested).
- `GET /api/ga4/screen` reports `[date, dimension] x metric` over a 400-day
  lookback ending on the property's today (its time zone), caps to the top 100 values
  by metric, and runs the scan. Results are computed on read and never persisted.
  The scan judges the last settled day: today and yesterday, which GA4 is still
  filling in, are left out like the Signals tab's provisional days (`settledThrough`),
  and percent off baseline compares with the same weekday. The page says which day it
  checked through (`checkedThrough`).
- Clicking a result deep-links into `/measurement/signals?dimension=&value=&metric=`,
  which applies a GA4 dimensionFilter and charts that one value (compute-only, not
  persisted or acknowledgeable).
- Saved scans persist only the CONFIG (migration `20260906_screener_scans.sql`,
  `screener_scans`, RLS-no-policies, scoped by `user_id`); results are always
  recomputed live, so a saved scan never goes stale. `GET/POST/DELETE
  /api/screener/scans` manage them; names are auto-suggested from the config.
