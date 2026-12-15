---
paths:
  - "src/lib/goals*.ts"
  - "src/components/goals/**"
  - "src/app/api/goals/**"
---
<!-- Spec for Monthly goals, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

### Monthly goals (Clients page and dashboard)
- Monthly targets per client, each optional: leads (GA4 key events, `detectKeyMetric`), sessions (GA4), Google Ads
  spend and Google Ads cost per lead (synced spend divided by synced conversions; lower is better). The leads goal
  counts the client's main result (`lib/main-result.ts`, from the Onboarding page: GA4 purchases for e-commerce, the
  picked donation key event for a nonprofit, else key events) and is named for it ("Purchases", "Donations", "Cost
  per donation"): `GoalsView.labels` / `GoalsEdit.labels` (`goalLabels`), the same `leads` column. Pure logic in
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
