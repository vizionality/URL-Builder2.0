---
paths:
  - "src/lib/campaign-plan*.ts"
  - "src/lib/plan-*.ts"
  - "src/lib/docx-text.ts"
  - "src/lib/use-plan-attention.ts"
  - "src/components/campaign-plans/**"
  - "src/components/review/**"
  - "src/app/**/campaign-plans/**"
  - "src/app/**/review/**"
  - "src/app/api/review/**"
---
<!-- Spec for Campaign Plans, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Campaign Plans (/c/<slug>/campaign-plans)
- The campaigns a client will run, planned here before they go live: to send the client for approval, then to set
  them up from. Sidebar, Plan and build; `/campaign-plans` redirects to the client. Pages in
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
    ad account images, Google Ads and Meta in turn (`pickCandidates`): Google's (no logos, none disapproved, running
    now first) and Meta's (`meta_ads_images`, read at each nightly Meta sync by `lib/meta-images.ts`: the ad
    account's image library, up to 1,000, and the hashes its active ads use, 2 GET reads; migration
    `20261231_meta_ads_images.sql`, RLS-no-policies, only `lib/meta-store.ts` queries it, replaced each read, deleted
    once no client shows the account; used in an active ad first, then newest; only from Meta's image host,
    `isMetaImageUrl`: https and `*.fbcdn.net`), refs `m:<ad account>:<hash>`. Each goes as a copy shrunk to fit 400 x 400 as
    a JPEG (sharp, in `lib/plan-image-files.ts`: an upload's thumbnail, else its file; a Google one only from Google's
    image host, a Meta one only from Meta's, no redirects, 5 seconds, 12 MB; the copies stay in memory, up to 300)
    after a line about it (`uploadLabel`, `googleLabel`, `metaLabel`: name, size, channel, campaign and status, or where it runs now, else whether it ran
    in the last 90 days; never results). Claude picks as many a group as its campaign type takes (`maxImagesFor`: Google
    Performance Max and Demand Gen 20, Display 15, Microsoft Ads 16, Meta, LinkedIn and Other 10; `MAX_PICKS` 20 is
    the most a group keeps), filling it when that many fit, fewer when fewer do, that fit when it runs (season,
    weather, holidays) and what it promotes, each with a reason (12,288 output tokens a call) (`pickTask`, `picksFromClaude`, `applyPicks` in
    `lib/campaign-plan-images.ts`, unit-tested). The panel's Pick images runs after Write the copy, 12 groups at a
    time; 409 `no_images` when there's nothing to pick from.
- Picked images (`components/campaign-plans/PickImages.tsx`, `PickedImages` in `PlanDocument.tsx`): each group shows
  them under "From the Media Library" in a carousel that scrolls sideways (arrows move it a screenful; an image with
  its comments open widens; 4 a row in print) with the reason, and notes for the team only (From Google Ads, From Meta, No longer in the Media
  Library);
  its editor removes one or asks Claude to pick again (back to null); Flow counts them. `GET
  /api/campaign-plans/images?id=` (any team member) says where the browser finds each: an upload's signed thumbnail
  (1 hour, read again when the tab comes back after 45 minutes), a Google one through the image optimizer while it's
  in a linked account, a Meta one straight from Meta's image host (the address the last nightly read saved) while
  its ad account is linked (`components/media/Picture.tsx`); the client's page gets them with the review. A version keeps
  the picks, and the client can comment on a picked image (no new wording).
- Ad account images for Claude (Google Ads and Meta, one switch): off until an admin turns it on for the client in
  the Write with Claude panel ("Use Google Ads and Meta images", or the one platform linked), after a confirm that
  says what goes to Anthropic (`clients.claude_ads_images`, migration `20261215_claude_ads_images.sql`;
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
  to UTM Options. It says how that went once the account's copy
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
- Find customer questions (under the brief's "Anything else"): the same as Content's (`components/CustomerQuestions.tsx`,
  `GET /api/questions`) with "What's being promoted" as the topic; ticked questions and searches are added to the
  brief's notes (`questionsBlock`, within `BRIEF_LIMITS.notes`) for Claude's plan.
