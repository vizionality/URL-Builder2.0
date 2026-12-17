import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowRight, BellRing, CalendarCheck, Check, ClipboardCheck, Gauge, Megaphone, MousePointerClick, Target, Wallet } from "lucide-react";
import { pageMetadata } from "@/lib/page-metadata";
import { DEMO_URL } from "@/lib/trial";
import { SiteHeader } from "@/components/marketing/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Integrations } from "@/components/marketing/Integrations";
import { ProductShot, type ShotRegion, type ShotStop } from "@/components/marketing/ProductShot";

const DESCRIPTION =
  "VizionIQ checks your Google Ad Grant against the program's rules every night: click-through rate, conversions, grant use and account structure.";

export const metadata: Metadata = pageMetadata({
  title: "Google Ad Grant health checks | VizionIQ",
  description: DESCRIPTION,
  path: "/lp/google-ad-grant-health",
});

// The ads page for Ad Grants Health. Schedule a demo (the agency site's request form, DEMO_URL) leads, with Start a
// free trial beside it: the 30-day trial opens everything, Ad Grants Health included (lib/trial.ts), and the note
// under the buttons says what stays free after it.
// Every claim must be true of the app today: the rules, statuses and checks are those in lib/ad-grants.ts,
// lib/ad-grants-structure.ts and lib/ad-grants-alerts.ts (see Ad Grants Health in .claude/rules/google-ads.md).
// The screenshots are the app's own screen with an invented organization's sample data.

// The screenshots' parts, in the order they appear, and where the pointer goes (fractions of each image).
const HERO_PARTS: ShotRegion[] = [
  { top: 0, bottom: 1, right: 0.16 },
  { top: 0, bottom: 0.105, left: 0.16 },
  { top: 0.105, bottom: 0.52, left: 0.16 },
  { top: 0.52, bottom: 1, left: 0.16 },
];
// "At risk this month", then December's click-through rate in the table.
const HERO_POINTER: ShotStop[] = [
  { x: 0.243, y: 0.269, click: true },
  { x: 0.461, y: 0.707, click: true },
];
const STRUCTURE_PARTS: ShotRegion[] = [
  { top: 0, bottom: 0.12 },
  { top: 0.12, bottom: 0.55 },
  { top: 0.55, bottom: 0.63 },
  { top: 0.63, bottom: 1 },
];
// "Show 3" under the Quality Score check, then "Mark as checked" on the website rules.
const STRUCTURE_POINTER: ShotStop[] = [
  { x: 0.05, y: 0.128, click: true },
  { x: 0.913, y: 0.81, click: true },
];

const RULES = [
  {
    icon: MousePointerClick,
    title: "5% click-through rate, every month",
    text: "Each month's account-wide rate, with its status: on target, at risk this month, under 5% last month, or under 5% two months in a row, when Google can deactivate the account until it's fixed. Smart campaigns are left out, as Google leaves them out.",
  },
  {
    icon: Target,
    title: "At least one conversion a month",
    text: "Flags a month that ended with no conversions, and a month that's 14 days in without one yet, while there's still time to fix the tracking.",
  },
  {
    icon: Wallet,
    title: "Your daily allowance",
    text: "Up to $329 a day: what you've spent against the month's allowance, where this pace ends the month, and how much grant is going unused. For accounts billed in US dollars.",
  },
];

const STRUCTURE = [
  "Keywords with a Quality Score of 1 or 2",
  "Single-word keywords (your own brand names are allowed)",
  "Campaigns with fewer than 2 ad groups",
  "Campaigns with fewer than 2 sitelinks, counting the account's",
  "Location targeting on every campaign",
  "The $2.00 maximum bid under manual bidding and Maximize clicks, lifted for conversion-based bidding",
  "Ad groups with fewer than 2 ads, as Google recommends",
];

const CHECKLIST = [
  { title: "The yearly program survey", every: "Once a year" },
  { title: "Keeping the account active", every: "Every month" },
  { title: "The website rules", every: "Every 6 months" },
  { title: "Conversions that mean something", every: "Every 3 months" },
];

const ALSO = [
  {
    icon: Megaphone,
    title: "Search Terms",
    text: "The searches that spend without converting, and the word patterns behind them. Add a negative keyword in one click, after you confirm: the usual way to lift a grant's click-through rate.",
  },
  {
    icon: Gauge,
    title: "Cost per donor",
    text: "Your grant's results on their own line, labeled as Google's free credit, so they're never mixed in with paid ads.",
  },
];

const STEPS = [
  { title: "Start a trial or schedule a demo", text: "Try it free for 30 days, or book a free 30-minute call and we'll look at your grant account with you." },
  { title: "Connect Google Ads", text: "With Google sign-in. VizionIQ reads the account and changes nothing unless you click and confirm." },
  { title: "Mark your grant account", text: "Mark it as an Ad Grants account in Integrations. From the next nightly sync, VizionIQ checks it against the program's rules." },
];

const FAQS = [
  {
    q: "Does it change anything in our Google Ads account?",
    a: "Only two things, and only when someone on your team clicks and confirms: a negative keyword added from the Search Terms page, and a fix confirmed on the Campaign Audit. Everything on the Ad Grants page is read-only, and you make its fixes in Google Ads.",
  },
  {
    q: "How often does it check?",
    a: "After every nightly sync, counting complete days only, for this month and the 12 before it.",
  },
  {
    q: "Is it part of the free trial?",
    a: "Yes, for 30 days, with the rest of VizionIQ. After the trial, the GA4 dashboard and the UTM Builder stay free, and Ad Grants Health comes with a plan. Schedule a demo to keep it.",
  },
  {
    q: "Can you manage the grant for us?",
    a: "Yes, if you'd rather hand it over. Vizionality manages Google Ad Grants for nonprofits: see Google Ad Grant management on vizionality.com.",
    link: { href: "https://vizionality.com/google-ad-grant-management", label: "Google Ad Grant management" },
  },
  {
    q: "What does it cost?",
    a: "VizionIQ comes with Vizionality's managed ad plans. On the demo we'll go through what fits your organization.",
  },
];

const TRIAL_NOTE =
  "All the reporting free for 30 days, Ad Grants Health included, no credit card. After that, the GA4 dashboard and the UTM Builder stay free.";

function Actions() {
  return (
    <div className="flex flex-col items-center">
      <div className="flex flex-wrap items-center justify-center gap-3">
        <a
          href={DEMO_URL}
          className="inline-flex items-center gap-2 rounded-md bg-green-600 px-6 py-3 text-sm font-medium text-white hover:bg-green-700"
        >
          <CalendarCheck size={16} aria-hidden />
          Schedule a demo
        </a>
        <Link
          href="/sign-up"
          className="inline-flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-6 py-3 text-sm font-medium text-zinc-800 hover:border-green-600 hover:text-green-700"
        >
          Start a free trial
          <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
      <p className="mt-4 max-w-xl text-center text-sm text-zinc-500">{TRIAL_NOTE}</p>
    </div>
  );
}

export default function GoogleAdGrantHealthLanding() {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQS.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      <SiteHeader />

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-14 text-center sm:px-6 sm:pt-20">
        <span className="inline-flex items-center rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700">
          Google Ad Grants
        </span>
        <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-bold tracking-tight text-zinc-900 sm:text-5xl">
          Keep your Google Ad Grant <span className="text-green-600">switched on</span>.
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-zinc-600">
          Google can pause a grant account that slips under its rules. VizionIQ checks yours against them after every
          nightly sync, and tells you while there&apos;s still time to fix it.
        </p>
        <div className="mt-8">
          <Actions />
        </div>
        <div className="mx-auto mt-12 max-w-5xl">
          <ProductShot
            src="/images/vizioniq/ad-grants-health.webp"
            width={2400}
            height={1392}
            priority
            regions={HERO_PARTS}
            cursor={HERO_POINTER}
            alt="VizionIQ's Ad Grants Health page for a sample organization: click-through rate at risk this month at 4.90%, conversions recorded, grant use for the month, and a month by month table."
          />
        </div>
      </section>

      {/* The rules */}
      <section className="border-t border-zinc-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <span className="inline-flex items-center rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700">
            The program&apos;s rules
          </span>
          <h2 className="mt-4 max-w-2xl text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
            The three numbers Google watches, watched for you
          </h2>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {RULES.map((r) => (
              <div key={r.title} className="rounded-xl border border-zinc-200 bg-zinc-50 p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 text-green-700">
                  <r.icon size={20} aria-hidden />
                </span>
                <h3 className="mt-4 font-semibold text-zinc-900">{r.title}</h3>
                <p className="mt-2 text-sm text-zinc-600">{r.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Structure and checklist */}
      <section className="border-t border-zinc-200">
        <div className="mx-auto grid max-w-6xl items-start gap-12 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-2">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700">
              <ClipboardCheck size={14} aria-hidden />
              Account structure
            </span>
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
              The structure rules, checked every night
            </h2>
            <p className="mt-3 text-zinc-600">
              VizionIQ reads your grant account&apos;s Search campaigns at each sync and checks them against the
              program&apos;s structure rules. Each check lists the exact keywords, campaigns or ad groups to fix.
            </p>
            <ul className="mt-6 space-y-3">
              {STRUCTURE.map((s) => (
                <li key={s} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-green-100 text-green-700">
                    <Check size={13} aria-hidden />
                  </span>
                  <span className="text-sm text-zinc-700">{s}</span>
                </li>
              ))}
            </ul>

            <h3 className="mt-12 text-xl font-bold tracking-tight text-zinc-900">And the rules no data can check</h3>
            <p className="mt-2 text-zinc-600">
              A checklist for the rest, each linked to Google&apos;s policy. Tick one when it&apos;s done, and it comes
              back when it&apos;s due again.
            </p>
            <ul className="mt-5 divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white">
              {CHECKLIST.map((c) => (
                <li key={c.title} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                  <span className="font-medium text-zinc-800">{c.title}</span>
                  <span className="text-zinc-500">{c.every}</span>
                </li>
              ))}
            </ul>
          </div>
          <ProductShot
            src="/images/vizioniq/ad-grants-structure.webp"
            width={2000}
            height={2270}
            regions={STRUCTURE_PARTS}
            cursor={STRUCTURE_POINTER}
            alt="The account structure checks for a sample grant account, with the keywords and campaigns to fix, and the checklist of rules to check by hand with when each is next due."
          />
        </div>
      </section>

      {/* Alerts */}
      <section className="border-t border-zinc-200 bg-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1fr_1fr]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700">
              <BellRing size={14} aria-hidden />
              Alerts
            </span>
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">Don&apos;t find out from Google</h2>
            <p className="mt-3 text-zinc-600">
              A click-through rate at risk, a month without conversions, a structure check that fails and a checklist
              item that&apos;s due each become an alert in VizionIQ, and the daily email lists them.
            </p>
          </div>
          <ul className="space-y-3">
            {[
              { tone: "text-amber-600", text: "Click-through rate at risk this month" },
              { tone: "text-red-600", text: "Under 5% last month, or two months in a row" },
              { tone: "text-red-600", text: "No conversions last month" },
              { tone: "text-amber-600", text: "No conversions yet, 14 days into the month" },
              { tone: "text-amber-600", text: "A structure rule failing" },
              { tone: "text-zinc-500", text: "A checklist item due" },
            ].map((a) => (
              <li key={a.text} className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-800">
                <AlertTriangle size={16} className={a.tone} aria-hidden />
                {a.text}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Also useful */}
      <section className="border-t border-zinc-200">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">Also useful for grant accounts</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {ALSO.map((a) => (
              <div key={a.title} className="rounded-xl border border-zinc-200 bg-white p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 text-green-700">
                  <a.icon size={20} aria-hidden />
                </span>
                <h3 className="mt-4 font-semibold text-zinc-900">{a.title}</h3>
                <p className="mt-2 text-sm text-zinc-600">{a.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Integrations title="The rest of VizionIQ works with the tools you already use" />

      {/* How it works */}
      <section className="border-t border-zinc-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">How it works</h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="border-t border-zinc-300 pt-5">
                <span className="text-sm font-semibold text-green-700">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="mt-2 text-lg font-semibold text-zinc-900">{s.title}</h3>
                <p className="mt-2 text-sm text-zinc-600">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-zinc-200">
        <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">Questions before you start</h2>
          <div className="mt-8 divide-y divide-zinc-200 border-y border-zinc-200">
            {FAQS.map((f, i) => (
              <details key={f.q} open={i === 0} className="group py-5">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-6 font-semibold text-zinc-900 hover:text-green-700">
                  {f.q}
                  <span aria-hidden className="text-green-700 transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm text-zinc-600">
                  {f.link ? (
                    <>
                      Yes, if you&apos;d rather hand it over. Vizionality manages Google Ad Grants for nonprofits: see{" "}
                      <a href={f.link.href} className="font-medium text-green-700 underline hover:no-underline">
                        {f.link.label}
                      </a>
                      .
                    </>
                  ) : (
                    f.a
                  )}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Closing */}
      <section className="border-t border-zinc-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-2xl rounded-2xl border border-green-100 bg-green-50 p-8 text-center">
            <h2 className="text-2xl font-bold tracking-tight text-zinc-900">See your grant account the way Google does</h2>
            <p className="mt-2 text-sm text-zinc-600">
              Schedule a demo and we&apos;ll look at your click-through rate, conversions and structure with you, or
              start the 30-day free trial and connect Google Ads yourself.
            </p>
            <div className="mt-6">
              <Actions />
            </div>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
