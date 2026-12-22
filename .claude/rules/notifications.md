---
paths:
  - "src/lib/notifications*.ts"
  - "src/lib/digest-data.ts"
  - "src/lib/email.ts"
  - "src/lib/email-layout.ts"
  - "src/lib/trial-reminder*.ts"
  - "src/app/api/cron/trial-reminders/**"
  - "src/components/notifications/**"
  - "src/app/api/notifications/**"
  - "src/app/api/cron/digest/**"
  - "src/app/unsubscribe/**"
---
<!-- Spec for Notifications (the daily email), moved word for word from CLAUDE.md; loads when this code is read or edited. -->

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
  Anomalies tab's checks (`runAnomalyChecks`, competitors' new ads included; not acknowledged, not connection alerts), each listed in one email only:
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

## Trial reminders
- Two emails to the owner of an account on the free trial: a week before it ends and on its last day (`reminderDue`,
  `lib/trial-reminder.ts`, pure, unit-tested). Each is a window, so a missed run is made up the next day. They say when
  the trial ends, that VizionIQ then locks and keeps everything, the prices (`PLAN_PRICES`), and link to Billing and the
  demo form. About the account, so they ignore the daily email's switch.
- Who (`dueReminders`, `lib/trial-reminder-store.ts`): confirmed emails on a running trial (`getPlanInfo`); not people on
  someone else's team, comped accounts, or anyone who has ever subscribed.
- Sent by Vercel Cron (`vercel.json`, 15:00 UTC): `/api/cron/trial-reminders` with `CRON_SECRET`, only when both email
  (RESEND_API_KEY, EMAIL_FROM) and billing (STRIPE_SECRET_KEY) are set up. Each is claimed first in `trial_reminders`
  (migration `20270112_trial_reminders.sql`, RLS-no-policies; key: person, trial end, kind); a failed one is tried again
  while its window is open. Until the migration runs, the job answers 503 and sends nothing.
- Every email shares one look: `lib/email-layout.ts`.
