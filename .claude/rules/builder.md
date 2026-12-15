---
paths:
  - "src/components/bulk/**"
  - "src/components/UtmTabs.tsx"
  - "src/components/TemplatePicker.tsx"
  - "src/components/SharedProjectView.tsx"
  - "src/lib/bulk-*.ts"
  - "src/lib/social-posts.ts"
  - "src/lib/storage*.ts"
  - "src/lib/utmTemplates.ts"
  - "src/lib/initiatives.ts"
  - "src/lib/content-bulk.ts"
  - "src/lib/use-content-links.ts"
  - "src/app/**/app/**"
  - "src/app/**/bulk/**"
  - "src/app/**/campaigns/**"
  - "src/app/**/options/**"
  - "src/app/**/shared/**"
  - "src/app/api/suggest-initiatives/**"
  - "src/app/api/projects/**"
  - "src/app/api/client-data/**"
---
<!-- Spec for UTM Builder, Bulk Builder, Campaign Creator and UTM Options, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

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

### UTM Options (/options, a UTM Builder tab)
- Three cards (Sources, Mediums, Campaigns): "Add new" input + add button, value chips
  with x to remove, Reset to Defaults. "About UTM Parameters" explainer section.
- Import from GA4 (with a property connected): the last 90 days' session sources, mediums and campaigns
  (`/api/ga4/report` utm-breakdown; GA4's placeholders such as "(not set)" and "(direct)" left out) are added to the
  lists.
- These values populate the Bulk Builder dropdowns.
- Starting values per main organization type (`UTM_STARTING_VALUES`, `utmStartingValues` in `lib/onboarding.ts`;
  the type from `GET /api/clients`' `mainType`): Reset to Defaults uses them, and while the lists are still the
  general defaults a card offers "Use them". Saved lists never change by themselves.
