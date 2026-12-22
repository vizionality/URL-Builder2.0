import type { Metadata } from "next";
import { TrialLanding, type TrialLandingContent } from "@/components/marketing/TrialLanding";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Dental Marketing Dashboard | VizionIQ",
  description:
    "See which campaigns bring in appointment requests and what each one costs, without connecting patient records. Free for 30 days, no credit card.",
  path: "/lp/dental-marketing-dashboard",
});

// The ads page for dental practices. It never claims HIPAA compliance: that answer is the agency site's approved
// wording (vizionality.com/vizioniq/health-wellness), word for word, so change both together. The screens are drawings
// of the app's own for an invented practice, with totals only.
const CONTENT: TrialLandingContent = {
  page: "dental-marketing-dashboard",
  label: "Dental marketing dashboard",
  title: "See where your new patients come from.",
  intro:
    "VizionIQ shows which campaigns bring in appointment requests and what each one costs, without connecting patient records.",
  shot: {
    src: "/images/vizioniq/dental-goals.webp",
    width: 2000,
    height: 1120,
    alt: "VizionIQ's Monthly goals for a sample dental practice: 58 of 110 leads, sessions, Google Ads spend, and a $49.50 cost per lead against a $55 goal, all on track.",
  },
  benefitsTitle: "Know what brings in appointment requests",
  benefits: [
    {
      icon: "leads",
      title: "Appointment requests by campaign",
      text: "Count the forms and calls you track as key events in GA4.",
    },
    {
      icon: "cost",
      title: "What each request costs",
      text: "Google Ads spend divided by conversions, against your monthly goal.",
    },
    {
      icon: "privacy",
      title: "Totals, not people",
      text: "VizionIQ doesn't connect to your practice management, scheduling or patient records.",
    },
  ],
  searches: {
    title: "Stop paying for job seekers",
    text: "See what people typed before they clicked, and block the ones that don't bring in requests, after you confirm.",
    shot: {
      src: "/images/vizioniq/dental-search-terms.webp",
      width: 2000,
      height: 1500,
      alt: "VizionIQ's Search Terms page for the same sample practice: searches such as dental assistant jobs near me that cost money and brought no conversions, each with a Pause term button.",
    },
  },
  steps: [
    { title: "Start your free trial", text: "Create an account with your email or Google. No credit card." },
    { title: "Connect your accounts", text: "Sign in with Google and pick your GA4 property. Add Google Ads now or later." },
    { title: "See what brings in requests", text: "Set your goals for the month, then see which campaigns get you there." },
  ],
  faqs: [
    {
      q: "Does VizionIQ see patient records?",
      a: "No. It reports from totals in GA4, Search Console, Google Ads and Meta Ads.",
    },
    { q: "Is this practice management software?", a: "No. It reports on your marketing." },
    {
      q: "Is VizionIQ HIPAA compliant?",
      a: "VizionIQ is built so it never needs patient information. It reports from totals in GA4, Search Console, Google Ads and Meta Ads, such as sessions, key events, spend and conversions, and it never connects to EHR, practice management, scheduling or patient records. Whether any marketing tool needs a business associate agreement depends on what data it receives, so ask your compliance lead, and talk to us about your setup.",
    },
    { q: "Can VizionIQ change my ads?", a: "Only when someone on your team clicks and confirms." },
    { q: "What happens after 30 days?", a: "Pick a plan to keep going. Plans start at $50 a month." },
  ],
  closing: {
    title: "See what fills your schedule",
    text: "Connect GA4 and look at your own numbers, free for 30 days.",
  },
};

export default function DentalMarketingDashboardLanding() {
  return <TrialLanding content={CONTENT} />;
}
