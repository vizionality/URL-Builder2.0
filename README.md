# UTMBuilder

A campaign tracking app for agencies and marketing teams: build and standardize UTM links, then see how the campaigns
perform with real data from Google Analytics 4, Search Console and Google Ads.

- **Build**: UTM Builder, Bulk Builder (projects, a Social posts project with every posted link, import from pasted
  links or CSV, templates, share links), Campaign Creator (naming format plus AI suggestions) and UTM Options, the
  team's shared list of sources, mediums and campaigns.
- **Report**: a customizable GA4 dashboard (AI Overview, Bot Detection, Attribution, Google Ads, SEO, Social Media with
  each post's results), Ask AI on each card, Campaign Performance (GA4 results and Google Ads spend for each campaign),
  Signals and Anomalies, and the Screener.
- **Google Ads**: nightly sync, a Search Terms page that finds wasted search terms (Pause adds a negative keyword, only
  after a click and a confirm), a Campaign Audit of each account's settings (Fix changes a location option or tracking
  template, admins only, after a confirm, with Undo), the Media Library and Impact Tests for ad images.
- **Content**: on-brand LinkedIn and Facebook drafts with Claude, an approval flow and GA4 results per post. A Bulk
  Builder row's Draft a post starts one with that page and campaign.
- **Agency mode**: many clients, team members with roles, Google logins per client and view-only client portals.

[CLAUDE.md](CLAUDE.md) is the detailed spec: every page, route, table and rule.

## Stack

Next.js (App Router) with React and TypeScript, Tailwind CSS, recharts, Supabase (auth, Postgres, storage), Google
APIs over REST (GA4 Data and Admin, Search Console, Google Ads, BigQuery), the Anthropic SDK for Claude, and Vitest.
Deployed on Vercel.

## Run it locally

Needs Node 20.9 or later.

```bash
npm install
cp .env.example .env.local   # then fill it in, see below
npm run dev                  # http://localhost:3000
```

### Configuration

`.env.example` lists every variable with what it's for. The minimum to sign in and build links is the three Supabase
values. Each other group turns on a feature:

| Feature | Variables | Also needed |
| --- | --- | --- |
| Sign-in and storage | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Run the migrations (below). For Continue with Google, turn on the Google provider in Supabase: Authentication > Providers. |
| GA4, Search Console, Google Ads | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | In the Google Cloud project: enable the Google Analytics Data API, Google Analytics Admin API, Google Search Console API and Google Ads API; add `<app URL>/api/ga4/oauth/callback` as a redirect URI. |
| Attribution | `BIGQUERY_SA_KEY` (`BIGQUERY_PROJECT_ID` optional) | The BigQuery API enabled in that project. Tables are created on first use. |
| AI (Campaign Creator, Ask AI, Content, report summaries, Campaign Plans) | `ANTHROPIC_API_KEY` (`AI_MONTHLY_BUDGET_USD` optional) | |
| Nightly Google Ads sync | `CRON_SECRET` | Vercel Cron, set up by `vercel.json`. |
| Daily email (drafts, alerts, connections to fix) | `RESEND_API_KEY`, `EMAIL_FROM`, `CRON_SECRET` | A Resend account with the sending domain verified (Resend: Domains, then the DNS records it lists). |
| Bot protection on sign-up | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | The secret key in Supabase: Authentication > Attack Protection. |

### Database

The schema is in `supabase/migrations`, one file per feature, named by date. Run them in order on a new project, either
in the Supabase SQL editor or with `supabase db push`. Each later feature's migration must run before (or right after)
the deploy that uses it; the app shows a setup notice until it has. New tables have row-level security turned on with no
policies: only the server reads and writes them, with the service role key.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest, `test/**/*.test.ts`) |
| `npx tsc --noEmit` | Type check |

The rules and calculations live in pure modules under `src/lib` (URL assembly, dates, report math, the indicator engine,
waste detection, attribution models, Impact Test statistics, Content approval steps and more), each with tests in
`test/`. Two tests guard the copy: `jsx-text-spaces` (a compiler quirk that drops spaces in JSX text) and `no-dashes`
(no em or en dashes in the app or its docs).

`scripts/google-ads-check.mjs` checks the Google Ads API end to end with a Google login saved in the app, read-only:

```bash
node --env-file=.env.local scripts/google-ads-check.mjs you@example.com [customer-id]
```

## Layout

| Path | What's there |
| --- | --- |
| `src/app/(app)` | The signed-in app. Client pages live under `/c/<client slug>/` |
| `src/app/(auth)`, `auth`, `invite` | Sign-up, sign-in, the OAuth callback and team invites |
| `src/app/api` | Route handlers (every server read and write) |
| `src/app/portal`, `t.js` | Client portal links and the attribution tracking script |
| `src/app/page.tsx`, `lp`, `blog`, `privacy`, `terms` | The public site, with `sitemap.ts` and `robots.ts` |
| `src/components` | UI, grouped by page (`dashboard/`, `content/`, `media/`, ...) |
| `src/lib` | Shared logic: pure, unit-tested helpers plus the stores and API clients |
| `supabase/migrations` | Database schema |
| `test` | Unit tests |

## Deploying

Push to `main` and Vercel deploys it. Set the environment variables in Vercel first, and run any new migration in
Supabase. Secrets (API keys, the service role key, the BigQuery key, OAuth client secret) stay server-only: never commit
them or give them a `NEXT_PUBLIC_` prefix.
