import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarCheck, Check } from "lucide-react";
import { pageMetadata } from "@/lib/page-metadata";
import { DEMO_URL } from "@/lib/trial";
import { SiteHeader } from "@/components/marketing/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Integrations } from "@/components/marketing/Integrations";
import { ProductShot, type ShotStop } from "@/components/marketing/ProductShot";
import { AiChartDemo } from "@/components/marketing/AiChartDemo";

const TITLE = "Nonprofit reporting dashboard";
const DESCRIPTION =
  "Try VizionIQ free for 30 days: GA4, donations, sign-ups, ad spend and the monthly report. Plans start at $50 a month after.";

export const metadata: Metadata = pageMetadata({
  title: `${TITLE} | VizionIQ`,
  description: DESCRIPTION,
  path: "/lp/nonprofit-reporting-dashboard",
});

// The ads page for the nonprofit reporting dashboard. It lives here, on the app's own domain, so the ad click and
// the trial sign-up happen on one site and its tags (lib/tags.ts: /lp is a tagged page) see both; it was first
// built on vizionality.com, which now forwards here. Two calls to action everywhere: Schedule a demo (the agency
// site's request form, DEMO_URL) and Start a free trial (sign-up; a new account is a 30-day trial of everything,
// then locked until it has a plan, lib/tiers.ts). Wherever the trial is offered the page says
// what happens when it ends, so nobody is surprised by what locks. Every claim
// must be true of the app today; the feature rows match the agency site's checked list (its
// lib/vizioniq-features.ts), and the screenshots are the app's own screens with an invented organization's data.

// Where the hero screenshot's dot goes (fractions of the image): past the AI Overview tab, then a click on Ask
// VizionIQ on a card.
const HERO_POINTER: ShotStop[] = [
  { x: 0.303, y: 0.118 },
  { x: 0.953, y: 0.451, click: true },
];

const TRIAL_NOTE =
  "All the reporting free for 30 days, no credit card. After that, plans start at $50 a month. Schedule a demo any time.";

const IN_TRIAL = [
  {
    title: "The numbers that matter, up top",
    text: "Views, users, new users, sessions, engagement rate, time on site and key events, each against the period before.",
  },
  {
    title: "This year against last",
    text: "Month by month, so a strong December reads as a strong December, not just a busy one.",
  },
  {
    title: "Where people come from",
    text: "Channels, sources, campaigns, landing pages and the states your visitors are in. Click any value to filter the whole dashboard to it.",
  },
  {
    title: "Arrange it your way",
    text: "Drag cards in, out and around, resize them, and undo anything. The layout is saved for your whole team.",
  },
  {
    title: "Ask VizionIQ about a chart",
    text: "Every card has a button to ask what changed and why, answered in plain words from your own numbers.",
  },
  {
    title: "The UTM Builder, built in",
    text: "Tagged links one at a time or in bulk, with your campaign names kept consistent, so every donation link reports to the right campaign.",
  },
];

const FEATURES = [
  {
    name: "Donations",
    title: "Every gift, matched to the campaign that brought it in",
    body: "Connect Givebutter, Donorbox or Bloomerang with a read-only key and VizionIQ syncs every night. You can also import a CSV. See money raised, donations, donors, first-time donors and recurring gifts against the period before, then broken out by campaign from the UTM tags on your donation links.",
    shot: { src: "/images/vizioniq/donations.webp", width: 2000, height: 1445, alt: "The Donations page: money raised by day, and a table of campaigns with amount raised, donations, donors and first-time donors." },
  },
  {
    name: "Form submissions",
    title: "Petitions and sign-ups, counted like gifts",
    body: "Engaging Networks, EveryAction and Action Network bring in petitions, sign-ups, letters to officials and surveys. See submissions, supporters and new supporters by kind of form, by page and by campaign.",
    shot: { src: "/images/vizioniq/forms.webp", width: 2000, height: 1358, alt: "The Form submissions page: submissions, supporters and new supporters, then cost per sign-up by channel and submissions by day." },
  },
  {
    name: "Cost per donor",
    title: "What a new donor really costs",
    body: "VizionIQ sets your Google Ads and Meta spend against the gifts and sign-ups that came from those ads. You get cost per donor, cost per first-time donor and amount raised for every dollar spent, then the same for each ad campaign.",
    shot: { src: "/images/vizioniq/cost-per-donor.webp", width: 2000, height: 1275, alt: "The cost per donor table: spend, donations, donors, cost per donor and return for Google Ads, Google Ad Grants and Meta Ads, then each ad campaign." },
  },
  {
    name: "Ad Grants Health",
    title: "Keep your Ad Grant in good standing",
    body: "Every month, VizionIQ checks your grant account against Google's program rules: the 5% click-through rate, at least one conversion, and how much of your daily allowance you're using.",
    shot: { src: "/images/vizioniq/ad-grants.webp", width: 2000, height: 1783, alt: "The Ad Grants Health page: click-through rate on target, conversions recorded, grant use this month, and a month by month table." },
  },
  {
    name: "Monthly goals",
    title: "Goals that keep pace with the month",
    body: "Set monthly targets for donations raised, new donors, form submissions and new supporters, alongside website sessions, leads and ad spend.",
    shot: { src: "/images/vizioniq/goals.webp", width: 1500, height: 1030, alt: "The Monthly goals card: leads, sessions, donations raised, new donors, form submissions and new supporters, each with progress against its goal." },
  },
  {
    name: "The monthly report",
    title: "The monthly report, drafted for you",
    body: "One page for the month: website traffic, search, Google Ads, Meta Ads, donations and form submissions, each against last month and the same month last year.",
    shot: { src: "/images/vizioniq/report.webp", width: 2000, height: 1792, alt: "The monthly report: a note that the month is shown in the client portal, a written summary of the month, and the month's goals." },
  },
];

const STEPS = [
  {
    title: "Start your free trial",
    text: "Create an account, sign in with Google and pick your GA4 property. Connect your donation platform or CRM with its own key. Nothing to install on your site.",
  },
  {
    title: "Schedule a demo",
    text: "A free 30-minute call, any time in your trial. We look at your numbers with you and help you set up what's left.",
  },
  {
    title: "Keep what you use",
    text: "After 30 days, pick a plan to keep going: Essentials from $50 a month covers the GA4 dashboard, donations, forms, Ad Grants Health and the monthly report.",
  },
];

const CARE = [
  { title: "Read-only connections", text: "VizionIQ reads your donation platforms and CRMs. It never writes to them." },
  { title: "No donor names or emails kept", text: "Supporters become one-way codes the moment they're read." },
  { title: "Nothing changes in your ad accounts on its own", text: "A person has to click and confirm every change." },
];

const FAQS = [
  {
    q: "What's in the free trial?",
    a: "30 days of VizionIQ's reporting for one organization: the GA4 dashboard, donations, form submissions, Google Ads and Meta reporting, Ad Grants Health, monthly goals and the monthly report. Competitor Ads isn't part of the trial.",
  },
  { q: "Do I need a credit card?", a: "No. Create an account and connect GA4. There's nothing to pay and nothing to cancel." },
  {
    q: "What happens when the 30 days end?",
    a: "The app locks until you choose a plan, from Essentials at $50 a month. Nothing you connected is deleted: pick a plan and everything is where you left it.",
  },
  {
    q: "Do you need access to our GA4?",
    a: "You connect it yourself with Google sign-in and pick the property. You can disconnect it from the Integrations page whenever you like.",
  },
  {
    q: "How do we keep donations and the monthly report?",
    a: "Schedule a demo. The full VizionIQ comes with Vizionality's managed ad plans, and on the call we'll walk you through what fits your organization.",
  },
  {
    q: "Which donation platforms and CRMs does it read?",
    a: "Givebutter, Donorbox and Bloomerang for gifts, or a CSV from any platform. Engaging Networks, EveryAction and Action Network for petitions, sign-ups and surveys.",
  },
];

function Actions({ center = false }: { center?: boolean }) {
  return (
    <div className={center ? "flex flex-col items-center" : ""}>
      <div className={`flex flex-wrap items-center gap-3 ${center ? "justify-center" : ""}`}>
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
      <p className={`mt-4 max-w-xl text-sm text-zinc-500 ${center ? "text-center" : ""}`}>{TRIAL_NOTE}</p>
    </div>
  );
}

export default function NonprofitReportingDashboardLanding() {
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
          Nonprofit reporting dashboard
        </span>
        <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-bold tracking-tight text-zinc-900 sm:text-5xl">
          Your numbers in one dashboard <span className="text-green-600">your board can read</span>.
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-zinc-600">
          VizionIQ puts your Google Analytics 4 data, donations, sign-ups, ad spend and a monthly report in one place,
          matched to the campaigns that earned them. Try all of it free for 30 days.
        </p>
        <div className="mt-8">
          <Actions center />
        </div>
        <div className="mx-auto mt-12 max-w-5xl">
          <ProductShot
            src="/images/vizioniq/ga4-dashboard.webp"
            width={2400}
            height={1536}
            priority
            cursor={HERO_POINTER}
            alt="VizionIQ's GA4 dashboard during the free trial, for a sample organization: views, users, sessions, engagement rate and key events, then users by month against last year. The sidebar shows the free trial's days left, with every page open."
          />
        </div>
      </section>

      {/* What's in the trial */}
      <section className="border-t border-zinc-200 bg-white">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <span className="inline-flex items-center rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700">
              Free for 30 days
            </span>
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">Your dashboard in minutes</h2>
            <p className="mt-3 text-zinc-600">
              Sign in with Google, pick your GA4 property and your dashboard is ready. Try everything for 30 days with no
              credit card, then keep it from $50 a month.
            </p>
            <Link
              href="/sign-up"
              className="mt-8 inline-flex items-center gap-2 rounded-md bg-green-600 px-5 py-3 text-sm font-medium text-white hover:bg-green-700"
            >
              Start a free trial
              <ArrowRight size={16} aria-hidden />
            </Link>
          </div>
          <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {IN_TRIAL.map((item) => (
              <li key={item.title} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-green-100 text-green-700">
                  <Check size={13} aria-hidden />
                </span>
                <div>
                  <h3 className="font-semibold text-zinc-900">{item.title}</h3>
                  <p className="mt-1.5 text-sm text-zinc-600">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* After a demo */}
      <section className="border-t border-zinc-200">
        <div className="mx-auto max-w-6xl px-4 pt-16 sm:px-6 sm:pt-20">
          <span className="inline-flex items-center rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700">
            Free for 30 days
          </span>
          <h2 className="mt-4 max-w-2xl text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
            The full dashboard, built for fundraising
          </h2>
          <p className="mt-3 max-w-2xl text-zinc-600">
            All of it is open during your 30-day trial. Connect your donation platform, CRM and ad accounts and see
            your own numbers. Pick a plan in the app to keep it after the trial, or schedule a demo first.
          </p>
        </div>
        {FEATURES.map((f, i) => (
          <div
            key={f.name}
            className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:gap-16"
          >
            <div className={i % 2 === 1 ? "lg:order-2" : ""}>
              <p className="text-sm font-medium text-green-700">{f.name}</p>
              <h3 className="mt-2 text-2xl font-bold tracking-tight text-zinc-900">{f.title}</h3>
              <p className="mt-3 text-zinc-600">{f.body}</p>
              <p className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-600">
                <Check size={12} aria-hidden />
                In your 30-day trial
              </p>
            </div>
            <div className={i % 2 === 1 ? "lg:order-1" : ""}>
              <ProductShot {...f.shot} />
            </div>
          </div>
        ))}
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:gap-16">
          <div className={FEATURES.length % 2 === 1 ? "lg:order-2" : ""}>
            <p className="text-sm font-medium text-green-700">Charts on request</p>
            <h3 className="mt-2 text-2xl font-bold tracking-tight text-zinc-900">Ask for the chart you need</h3>
            <p className="mt-3 text-zinc-600">
              Make room on the dashboard and describe the chart in plain words, like &ldquo;a line chart showing the
              conversion rate&rdquo;. VizionIQ picks the chart and the metric, and the numbers come straight from your
              GA4.
            </p>
            <p className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-600">
              <Check size={12} aria-hidden />
              In your 30-day trial
            </p>
          </div>
          <div className={FEATURES.length % 2 === 1 ? "lg:order-1" : ""}>
            <AiChartDemo />
          </div>
        </div>
      </section>

      <Integrations />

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

      {/* Donor data */}
      <section className="border-t border-zinc-200">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[0.8fr_1.2fr]">
          <h2 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
            Built so donor data stays where it belongs
          </h2>
          <ul className="grid gap-8 sm:grid-cols-3">
            {CARE.map((c) => (
              <li key={c.title}>
                <h3 className="font-semibold text-zinc-900">{c.title}</h3>
                <p className="mt-2 text-sm text-zinc-600">{c.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-zinc-200 bg-white">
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
                <p className="mt-3 text-sm text-zinc-600">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Closing */}
      <section className="border-t border-zinc-200">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-2xl rounded-2xl border border-green-100 bg-green-50 p-8 text-center">
            <h2 className="text-2xl font-bold tracking-tight text-zinc-900">
              See it on <span className="text-green-700">your own numbers</span>.
            </h2>
            <p className="mt-2 text-sm text-zinc-600">
              Schedule a demo and we&apos;ll walk you through it, or start the 30-day free trial and connect GA4 in a few
              minutes.
            </p>
            <div className="mt-6">
              <Actions center />
            </div>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
