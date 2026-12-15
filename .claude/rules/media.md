---
paths:
  - "src/lib/media*.ts"
  - "src/lib/impact-test.ts"
  - "src/components/media/**"
  - "src/app/**/media/**"
  - "src/app/**/impact-test/**"
  - "src/app/api/media/**"
---
<!-- Spec for Media Library and Impact Test, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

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
