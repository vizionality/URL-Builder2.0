import type { Metadata } from "next";
import { TrialLanding, type TrialLandingContent } from "@/components/marketing/TrialLanding";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Small Business Marketing Software | VizionIQ",
  description:
    "See which ads bring in leads and what each one costs. VizionIQ puts your website, Google Ads and leads in one place. Free for 30 days, no credit card.",
  path: "/lp/small-business-marketing-software",
});

// The ads page for small businesses. The screens are drawings of the app's own (from the agency site) for an invented
// heating and air company.
const CONTENT: TrialLandingContent = {
  page: "small-business-marketing-software",
  label: "Small business marketing software",
  title: "See which ads bring in leads, not just clicks.",
  intro:
    "VizionIQ puts your website, Google Ads and leads in one place, so you know what's working and what each lead costs.",
  shot: {
    src: "/images/vizioniq/small-business-goals.webp",
    width: 2000,
    height: 1120,
    alt: "VizionIQ's Monthly goals for a sample heating and air company: 214 of 380 leads, sessions, Google Ads spend, and a $38.40 cost per lead against a $45 goal, all on track.",
  },
  benefitsTitle: "Know what your marketing brings in",
  benefits: [
    {
      icon: "leads",
      title: "Leads by campaign",
      text: "See which campaigns bring in calls, quote requests and bookings you track as key events in GA4.",
    },
    {
      icon: "cost",
      title: "What each lead costs",
      text: "Google Ads spend divided by conversions, month by month, against the goal you set.",
    },
    {
      icon: "report",
      title: "A report you can read",
      text: "A monthly summary in plain words of what changed and the likely reasons.",
    },
  ],
  searches: {
    title: "Stop paying for the wrong searches",
    text: "See what people typed before they clicked, and block the ones that waste money after you confirm.",
    shot: {
      src: "/images/vizioniq/small-business-search-terms.webp",
      width: 2000,
      height: 1500,
      alt: "VizionIQ's Search Terms page for the same sample company: searches such as hvac technician jobs near me that cost money and brought no conversions, each with a Pause term button.",
    },
  },
  steps: [
    { title: "Start your free trial", text: "Create an account with your email or Google. No credit card." },
    { title: "Connect your accounts", text: "Sign in with Google and pick your GA4 property. Add Google Ads now or later." },
    { title: "See what brings in leads", text: "Set your goals for the month, then see which campaigns get you there." },
  ],
  faqs: [
    { q: "Is this email marketing or a CRM?", a: "No. VizionIQ reports on your website, ads and leads." },
    { q: "Do I need to run Google Ads?", a: "No. You can start with GA4 and connect Google Ads later." },
    {
      q: "Do I need to add code to my website?",
      a: "No, if GA4 is already set up. Calls and forms need to be tracked as key events in GA4 to count as leads.",
    },
    { q: "Can VizionIQ change my ads?", a: "Only when someone on your team clicks and confirms." },
    { q: "What happens after 30 days?", a: "Pick a plan to keep going. Plans start at $50 a month." },
  ],
  closing: {
    title: "See what your ads bring in",
    text: "Connect GA4 and look at your own numbers, free for 30 days.",
  },
};

export default function SmallBusinessMarketingSoftwareLanding() {
  return <TrialLanding content={CONTENT} />;
}
