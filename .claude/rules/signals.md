---
paths:
  - "src/lib/indicators/**"
  - "src/lib/anomal*.ts"
  - "src/lib/signals-ga4.ts"
  - "src/components/signals/**"
  - "src/app/**/measurement/**"
  - "src/app/**/screener/**"
  - "src/app/api/anomalies/**"
  - "src/app/api/screener/**"
---
<!-- Spec for Signals, Anomalies and Screener, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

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
  Grants Health). Competitors: new ads a followed competitor launched, from reads of the last 7 days (see Competitor
  Ads). Connections: Google logins to reconnect, lost GA4 access
  (403), Ads accounts that can't sync, Ads data older than 36 hours. Alerts resolve on their own once the numbers are
  back to normal. Acknowledge / Reopen (analyst+, not for connection alerts): `POST/DELETE /api/anomalies/ack` saves
  in `anomaly_acks` (migration `20261006_anomaly_acks.sql`, RLS-no-policies, rows kept 180 days); a GA4 shift also
  marks its `indicator_signals` rows. Nothing is ever changed in an Ads account.

## Screener (indicator scan)
Parked since Dec 21, 2026 (`docs/backlog.md`): it's off the sidebar and the plan cards, and `/c/<slug>/screener` opens
the Dashboard. The page (`components/screener/ScreenerReport.tsx`), its API and saved scans stay.

The page runs the indicator engine across many GA4 dimension values (campaign,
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
