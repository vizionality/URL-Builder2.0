---
paths:
  - "src/app/(auth)/**"
  - "src/app/auth/**"
  - "src/app/sign-out/**"
  - "src/components/auth/**"
  - "src/lib/supabase/**"
  - "src/proxy.ts"
  - "src/lib/safe-redirect.ts"
  - "src/lib/welcome.ts"
  - "src/lib/signup-*.ts"
  - "src/lib/request-guard.ts"
  - "src/app/**/account/**"
  - "next.config.ts"
---
<!-- Spec for Auth and the Account page, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

## Auth (accounts)
- Supabase Auth, two methods: email + password, and Continue with Google.
- Use @supabase/ssr for Next.js App Router: browser + server clients; the session is refreshed in the proxy
  (`src/proxy.ts`, which calls `lib/supabase/middleware.ts`).
- Pages: sign-up, sign-in, sign-out. Protect the app so only logged-in users reach it;
  redirect logged-out visitors to sign-in (and back to that page after). Otherwise sign-in lands on the
  Dashboard (`/dashboard`, the last client's), as do `/`, `/sign-in` and `/sign-up` while signed in. Signed out, `/` goes to
  VizionIQ's page on the agency site (see `marketing.md`), and signing out lands on `/sign-in`.
- Free trial and plans: after the welcome step, the proxy keeps each account to what its plan opens, and an ended
  trial to Account and Billing (`lib/tier-gate.ts`; see What each plan opens in `clients.md`).
- Welcome step (`lib/welcome.ts`, unit-tested): the proxy sends a new account's first full page load of the app
  (created in the last 30 days, no `signup_tracked` in its user metadata) to `/welcome`, keeping the page it asked for
  in the httpOnly `welcome_next` cookie (10 minutes), never in the URL. The welcome page (`components/auth/
  WelcomeStep.tsx`) reports account_created (see Marketing site), then `/auth/continue` saves `signup_tracked` and opens
  that page; if the save fails, the `welcome_done` cookie (30 days) keeps the account from coming back to it. Email
  sign-in ends with a full page load (`window.location.assign`) so the proxy sees it; Google sign-in arrives through
  the OAuth callback's redirect. What it reports is decided on the server (`lib/signup-event.ts`, unit-tested): nothing
  for an account already reported, older than 30 days, or invited to a team before it was made; otherwise the method,
  the account's id, `product` ("utm_builder" when they came from `/sign-up?product=utm_builder`, else "vizioniq";
  `lib/signup-product.ts`, kept in `user_metadata.signup_product` for email and a 1-hour `signup_product` cookie for
  Google) and `trial`. Never a name or email. Once GTM answers, the browser remembers it (`signup_sent:<id>`), so a
  refresh doesn't send it again, and Continue waits for it (4 seconds at most). The proxy's redirects keep its refreshed session cookies (`redirectKeepingSession`).
- Sign-up offers the free trial and says what it costs after it (`TRIAL_DAYS`); sign-in welcomes people back and
  links to it. Someone sent here by a team invite (`redirectedFrom` under /invite/) sees "join your team" instead of the
  trial on both, and the links between the two pages keep `redirectedFrom`. "Free to start" on the cards beside the form
  opens sign-up from sign-in and is a plain label elsewhere.
- Beside the sign-in, sign-up and welcome pages on large screens, `AuthBrandPanel` rotates through feature cards three
  at a time (`components/auth/OfferingCards.tsx`: Reporting Dashboard, Campaign Audit and Cost per Donor, then
  Donations, Ad Grants Health and Monthly Reports), 5 seconds a set. It holds while the pointer or keyboard focus is on
  them and has a Pause button; with reduced motion it doesn't rotate, and a button shows the other set. Every claim must
  be true of the app today.
- Env: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY.
- Forgotten passwords (`components/auth/PasswordForms.tsx`): "Forgot password?" on sign-in opens `/forgot-password`,
  which emails a link and gives the same answer whether or not the address has an account. The link opens
  `/reset-password?token_hash=...` (the email's template is in `docs/auth-emails.md`): the token is used only when the
  new password is sent (`verifyOtp`, then `updateUser`), so scanners don't spend it and it works in any browser. Saving
  signs the person in and signs out their other sessions. Supabase's standard link works too, through `/auth/callback`,
  in the browser that asked. A link that no longer works leads back to `/forgot-password?link=failed`. Both pages are
  public and untagged (see Marketing site).
- Bot protection: Cloudflare Turnstile (@marsidev/react-turnstile) on the email sign-up, sign-in and forgotten password
  forms (`components/auth/SecurityCheck.tsx`), token passed as `options.captchaToken`; submit stays disabled until a
  token exists and the widget resets after each attempt. NEXT_PUBLIC_TURNSTILE_SITE_KEY; the secret key
  lives in Supabase Auth > Attack Protection. Google OAuth doesn't use it.
- After sign-in (`?redirectedFrom`, the OAuth callback's `next`) only a path on the app is followed:
  `safeNextPath` (`lib/safe-redirect.ts`, unit-tested) reads it with the URL parser, as browsers do, so
  "/\host", tabs or "/.//host" can't lead to another site.
- Cross-site writes: the proxy (`lib/supabase/middleware.ts`) answers 403 to /api POST, PUT, PATCH and DELETE
  whose Sec-Fetch-Site is cross-site or same-site (`isCrossSiteWrite`, `lib/request-guard.ts`, unit-tested),
  except the tracking collector and the daily email's one-click unsubscribe (`OPEN_TO_OTHER_SITES`). `?share=` skips
  sign-in for /api GET and HEAD only (`isPortalRead`).
- Headers (`next.config.ts`): `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin` everywhere (other
  pages and sites learn only the origin, never an app address, a token or `redirectedFrom`, which the public pages'
  tags would otherwise read from the referrer; Turnstile still gets the origin); `X-Frame-Options: DENY` and
  `frame-ancestors 'none'` everywhere except client portal links (/portal), which can still be embedded.

## Account page (/account)
- Shows the logged-in user's profile: name, email, avatar (from Google metadata when present),
  sign-in method (Google or email), account created date, last sign-in.
- Edit display name via supabase.auth.updateUser({ data: { full_name } }).
- Change password for email/password users via supabase.auth.updateUser({ password }).
- Sign out (it removes the builder data kept in the browser, see Clients). Optional delete-account (needs a server
  route with the service_role key).
- Daily email card (`components/notifications/DailyEmailCard.tsx`): the person's own switch for the daily email (see
  Notifications), when the last one went out, Preview today's email (what it would say now, shown in a sandboxed
  frame) and Send it to me now (once email is set up). Notes say when the migration or the email settings are missing.
- Appearance card: Light, Dark or Match my device (`ThemeToggle`; also in the sidebar under the profile and in the
  phone menu), kept in this browser (see Shared layout in CLAUDE.md).
- Reachable from a profile menu in the sidebar.
