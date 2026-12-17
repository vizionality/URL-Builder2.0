---
paths:
  - "src/lib/activity*.ts"
  - "src/app/**/activity/**"
  - "src/app/api/activity/**"
---
<!-- Spec for Activity log, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

## Activity log (/activity)
- Who changed what across the account, for admins and the owner (sidebar, under the line with Onboarding, Team and Clients, not client-scoped;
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
  accounts and which are Ad Grants accounts, Ad Grants checklist ticks, the tracking template the Campaign Audit expects, key events marked, the attribution tracking key and extra conversion
  events; donation platforms and Engaging Networks connected or disconnected, key request links, donation and form
  submission imports; Pause and Undo on the
  Search Terms page; Fix on the Campaign Audit; clients added, their organization type and sector, dashboards locked and unlocked, Claude let see a client's Google Ads images or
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
