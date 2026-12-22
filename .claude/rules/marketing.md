---
paths:
  - "src/app/page.tsx"
  - "src/app/lp/**"
  - "src/app/blog/**"
  - "src/lib/blog/**"
  - "src/components/marketing/**"
  - "src/components/analytics/**"
  - "src/lib/tags.ts"
  - "src/lib/analytics.ts"
  - "src/lib/marketing/**"
  - "src/app/privacy/**"
  - "src/app/terms/**"
  - "src/app/sitemap.ts"
  - "src/app/robots.ts"
  - "src/app/opengraph-image.tsx"
  - "src/lib/page-metadata.ts"
  - "src/components/OnboardingTour.tsx"
  - "src/lib/intro-tour.ts"
---
<!-- Spec for Marketing site, tags and the onboarding tour, moved word for word from CLAUDE.md; loads when this code is read or edited. -->

## Marketing site (public)
- The home address sends signed-out visitors to VizionIQ's page on the agency site (`homeRedirect`,
  `lib/home-redirect.ts`, from the proxy; 307, with utm_ parameters and ad click IDs only) and signed-in ones to the
  Dashboard, so nobody sees the home page below; its code is kept in case it comes back. It isn't in the sitemap.
- Home (`app/page.tsx`: the live `HeroBuilder`, features in `components/marketing/FeatureSections.tsx`), landing
  pages for ad campaigns (`app/lp/*`: every claim must be true of the app today; `lp/nonprofit-reporting-dashboard`
  offers the free trial (`lib/trial.ts`) and a demo (`DEMO_URL`), with the agency site's screenshots in
  `public/images/vizioniq`; `lp/google-ad-grant-health` leads with the demo and offers the trial second (Ad Grants Health is in it),
  and its claims follow `lib/ad-grants*.ts`; both frame screenshots with `components/marketing/ProductShot.tsx`, which sweeps each screen in top to bottom and
  can glide a soft dot over it, and list every integration with `components/marketing/Integrations.tsx`, kept in step
  with `PLATFORM_INFO`; `lp/small-business-marketing-software` and `lp/dental-marketing-dashboard` are short pages for
  paid search on one layout, `components/marketing/TrialLanding.tsx`: the trial leads, a demo is second, the header has
  only the trial button, the screens are labelled Sample data, and the dental page's HIPAA answer is the agency site's
  approved wording, word for word. Their buttons (`TrialActions.tsx`) carry the address's utm_ values and click IDs along,
  `lib/campaign-params.ts`), the blog (`app/blog`, posts in
  `lib/blog/posts`), privacy and terms, `sitemap.ts` and `robots.ts` (the app, its API and client pages disallowed).
- Metadata: every public page builds its title, description, canonical and share tags with `pageMetadata`
  (`lib/page-metadata.ts`, unit-tested), which adds the generated share image (`app/opengraph-image.tsx`, public in
  the proxy) and fits descriptions to 160 characters (`fitDescription`: whole sentences, else a cut with an
  ellipsis). Sign-in and sign-up set a title and description only (robots.txt keeps them out of search).
- Tags: Google Tag Manager and the Meta Pixel (`components/analytics/SiteAnalytics.tsx`, only when
  NEXT_PUBLIC_GTM_ID / NEXT_PUBLIC_META_PIXEL_ID are set) run on the public pages only: `TAGGED_PAGES` in `lib/tags.ts`
  (home, blog, landing pages, privacy, terms and the welcome page; unit-tested), and only in a tab whose first page was
  one of them. There every link to another page of the site loads it in full (`fullLoadTarget`), so the tags never
  reach the app, sign-in, sign-up, client portal links, campaign plan review links, donation key request links, invites, shared projects or
  unsubscribe (where addresses and
  buttons carry Google data or tokens), and the referrer they read is only the origin (`Referrer-Policy:
  strict-origin`, see Auth); the Pixel doesn't follow page changes (`disablePushState`). Events
  (`lib/analytics.ts`, dropped off those pages; Pixel calls made before it loads are queued): account_created (from the
  welcome page, with `method`, `user_id`, `product` and `trial`, and the Pixel's CompleteRegistration; see Auth), builder_used_no_signup and copy_utm (the home page's builder)
  trial_click and demo_click (the paid search pages' buttons, with `page` and `placement`; GTM only, not the Pixel)
  and ui_click (each click on a tagged page, for GTM triggers). The privacy policy names those pages, events and
  the tools the GTM container runs (Google Analytics, Google Ads, Microsoft Clarity, the OpenAI ads pixel): change
  them together, including when a tag is added or removed in GTM.
- Testimonials (`lib/marketing/testimonials.ts`) show only once real ones are added. Never invent quotes.
- Walkthroughs (`components/OnboardingTour.tsx`), each shown once per person and replayed from Account. Finishing or
  skipping saves a flag in their user metadata and the browser:
  - The intro to the app (`intro_completed_v1`), the first time they reach the Dashboard: the client, each sidebar group
    with a line on every page in it, the trial, then where to start (Onboarding for admins; connecting Google Analytics
    after the trial, where the steps point at the plans). Steps and copy in `lib/intro-tour.ts` (unit-tested), by role, plan and
    client type (`visibleNavItems`, the sidebar's own filter). A new sidebar page needs a line in `PAGE_INTROS`. On a
    phone it lights up the menu button.
  - The UTM Builder and its tabs (`tour_completed_v1`), the first time they open it.
