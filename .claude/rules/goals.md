---
paths:
  - "src/lib/goals*.ts"
  - "src/components/goals/**"
  - "src/app/api/goals/**"
---
<!-- Spec for Monthly goals, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Monthly goals (Clients page and dashboard)
- Monthly targets per client, each optional: leads (GA4 key events, `detectKeyMetric`), sessions (GA4), Google Ads
  spend and Google Ads cost per lead (synced spend divided by synced conversions; lower is better), and for a
  nonprofit client donations raised and new donors (from the app's stored donations, see `donations.md`) and form
  submissions and new supporters from forms (from the stored submissions, see `form-submissions.md`; `source` in
  `GOAL_INFO`). Pure logic in
  `lib/goals.ts` (unit-tested), the daily numbers in `lib/goals-progress.ts`, the editor, lines and card in
  `components/goals/`.
- Data (migration `20261014_client_goals.sql`, RLS-no-policies, only `lib/goals-store.ts` queries it): `client_goals`,
  one row per client and month (leads, sessions, ads_spend, ads_cpl, the money goals' currency, who saved it and
  when). A month uses the latest row at or before it, so goals carry over until someone changes them; a row with every
  goal empty ends the ones before. Progress is computed on read, never stored. The donation goals (migration
  `20270104_goals_donations.sql`: raised, new_donors and donations_currency, the currency most of the client's
  donations in the last year used when saved, `donationsCurrencyFor`) are optional in `GoalValues`, so rows and
  reports from before them still read; until the migration runs, reads and saves without a donation goal go
  through without those columns. The form goals (migration `20270106_goals_forms.sql`: form_submissions,
  new_supporters) work the same way: reads try every column, then without the form goals', then without the
  donation goals' too; a save without a goal whose columns are missing still goes through.
- `GET /api/goals` (any team member who can see the client, not share links; `month` from 3 years back to a year
  ahead, default this month in the client's time zone: its GA4 property's, else its Google Ads accounts', else UTC):
  the goals in effect, the month they were set in and a line per goal; `edit=1` gives only what the editor needs.
  `PUT` (analyst+, JSON only) saves a month with the version it read (`expectedUpdatedAt`; 409 with the latest when
  someone saved since). The write checks it too (`saveGoalRow`: an insert for a month without a row, else an update of
  the row with that version), so of two saves at once only one goes through. Money goals save in the currency most of
  the client's Google Ads accounts use, and spend counts only the accounts in the goals' currency. Donation goals are
  refused for a client that isn't a nonprofit (`isNonprofit`); the editor shows them for nonprofits (`nonprofit` on
  `GoalsEdit`), or when one is already set.
- Pacing: only complete days count (GA4 through yesterday in the property's time zone, with the client's bot filter;
  Google Ads through the day before each account's last sync). The projection adds the month's remaining days at this
  month's pace against each weekday's level in the 8 weeks before it (a plain run rate with under 4 weeks of history;
  counts lean on those weeks while the month has little data). Under 7 complete days it's an "Early estimate" without
  color. Leads and sessions: on track at 100% of the goal or more, slightly behind from 90%, else behind; met or
  missed once the month is over. Spend: on budget within 10% either way, else over or under. Cost per lead: on target
  at or below it, slightly above up to 15% over, else above. Statuses go by the whole percent shown. A goal without
  its data says why (no GA4 property, no linked Google Ads accounts, data still syncing, ...), with the kind of reason
  (setup, waiting, error, unavailable), so the monthly report's print and portal say it in the client's words instead
  of the team's steps (`clientGoalNote`). Donation goals (`readDonationDays` in `lib/goals-progress.ts`): days in UTC
  through yesterday; raised in the goal's currency; a new donor counts on the day of their first donation to the
  client ever; they pace at the month's own rate against the 8 weeks before, every weekday the same
  (`DONATION_PACE`), as donations come in bursts; on track and behind like leads. Without donations, or for a
  client that isn't a nonprofit, the goal says why; the raised line carries its own currency (`currency` on the line).
  Form goals (`readFormDays`): submissions by day, and new supporters each counted once on the day they submitted
  as new, paced like donations; without submissions the goal says to connect Engaging Networks.
- Clients page: each card shows this month's goals with Edit goals, or Set monthly goals (analyst+);
  `/api/clients/overview` adds `goals` for clients with goals around this month. Dashboard: the Monthly goals card
  (Edit goals for analyst+). The editor is a side sheet: a month picker, the goals (four, eight for a nonprofit), Clear all.
