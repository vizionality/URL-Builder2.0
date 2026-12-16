---
paths:
  - "src/lib/content*.ts"
  - "src/lib/use-content-attention.ts"
  - "src/lib/use-attention.ts"
  - "src/components/content/**"
  - "src/app/**/content/**"
---
<!-- Spec for Content, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Content (/c/<slug>/content)
- Drafts on-brand LinkedIn and Facebook posts with Claude, sends them for approval, then they're copied and posted by
  hand (no publishing yet: posting to LinkedIn company pages and Facebook Pages waits for those platforms to approve
  the apps). Sidebar, Plan and build; `/content` redirects to the client. `components/content/ContentStudio.tsx`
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
  links and every draft's utm_content, for the Bulk Builder), `PUT /api/content/voice`, `POST /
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
- Find customer questions (under Key points; `components/CustomerQuestions.tsx`, shared with Campaign Plans): `GET
  /api/questions?q=<topic>` (analyst+, 10 a minute) searches the topic, up to 120 characters, on Google through
  SearchApi and returns up to 10 "People also ask" questions and 10 related searches (`questionsFrom`,
  `lib/customer-questions.ts`, unit-tested). Ticked ones are added after the key points (`questionsBlock`, within its
  limit), so Claude answers them in the next draft. Nothing is saved; only the topic goes to SearchApi.
