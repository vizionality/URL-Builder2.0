import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import Link from "next/link";
import { LegalPage } from "@/components/marketing/LegalPage";

const UPDATED = "December 18, 2026";

export const metadata: Metadata = pageMetadata({
  title: "Terms of Service",
  template: true,
  description:
    "The terms governing your use of the Vizionality UTM Builder application.",
  path: "/terms",
});

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated={UPDATED}>
      <p>
        These Terms of Service (&ldquo;Terms&rdquo;) govern your access to and
        use of the Vizionality UTM Builder application (the
        &ldquo;Service&rdquo;) provided by Vizionality (&ldquo;we&rdquo;,
        &ldquo;us&rdquo;). By creating an account or using the Service, you agree
        to these Terms. If you do not agree, do not use the Service.
      </p>

      <h2>Eligibility and accounts</h2>
      <p>
        You must be at least 13 years old to use the Service. You are
        responsible for maintaining the confidentiality of your account
        credentials and for all activity that occurs under your account. Notify
        us promptly of any unauthorized use.
      </p>

      <h2>Acceptable use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>Use the Service for any unlawful or fraudulent purpose.</li>
        <li>
          Attempt to gain unauthorized access to the Service, other accounts, or
          our systems.
        </li>
        <li>
          Interfere with or disrupt the integrity or performance of the Service.
        </li>
        <li>
          Reverse engineer or resell the Service except as permitted by law.
        </li>
        <li>
          Connect Google Analytics properties, Search Console sites or Google
          Ads accounts you are not authorized to access.
        </li>
      </ul>

      <h2>Your content</h2>
      <p>
        You retain ownership of the UTM links, campaign names, and other content
        you create with the Service. You are responsible for that content and
        for ensuring you have the rights to any URLs and data you process.
      </p>

      <h2>Changes in your Google accounts</h2>
      <p>
        The Service changes a connected Google account only when someone on
        your team asks it to: &ldquo;Mark as key event&rdquo; marks an event as
        a key event in Google Analytics, Pause or Undo on the Search Terms page
        adds or removes a negative keyword in Google Ads after you confirm it, Fix on the Campaign
        Audit changes a campaign&apos;s location option or tracking template in Google Ads after you confirm it,
        Create in Google Ads on a campaign plan&apos;s Launch tab makes the plan&apos;s new campaigns, paused,
        in the Google Ads account you pick after you confirm it (it never changes existing campaigns), and Turn
        on or Pause there changes only the status of a campaign Create made. Turned-on campaigns spend in your
        Google Ads account under your own billing with Google.
        You are responsible for the changes your team makes.
      </p>

      <h2>AI features</h2>
      <p>
        Some features use AI to suggest names, draft posts and explain numbers.
        AI can be wrong, so check what it writes before you rely on it or share
        it.
      </p>

      <h2>Tracking snippet</h2>
      <p>
        If you add our attribution snippet to a website, you must have the right
        to do so, and you are responsible for telling that site&rsquo;s visitors
        about it and for any consent the law requires. Our{" "}
        <Link href="/privacy">Privacy Policy</Link> describes what the snippet
        collects.
      </p>

      <h2>Subscriptions and payments</h2>
      <p>
        New accounts start with a 30-day free trial, with no card needed. When
        it ends, the account is locked until it has a plan; its data is kept.
        VizionIQ has three plans: Essentials and Pro, each billed monthly or
        yearly (a yearly plan costs ten months), and Managed, priced for each
        customer. What each plan includes is shown in the app and on our
        pricing page. The account owner can subscribe to Essentials or Pro in
        the app. Managed is set up after a demo and paid through the app or by
        invoice.
      </p>
      <p>
        VizionIQ is a paid service, billed in advance for each month or year,
        by our payment provider, Stripe, or by invoice, until the account owner
        cancels. A cancellation takes effect at the end of the paid month or
        year, and a yearly plan isn&rsquo;t refunded for the months left. If a payment fails and isn&rsquo;t
        fixed within 7 days, or the subscription ends, the account is paused:
        nothing can be changed, nightly data syncs and the daily email stop and
        client portal links show the report as paused. We keep the account&rsquo;s
        data, and subscribing again opens it as it was. Prices are shown before
        you pay, and we&rsquo;ll tell you before a price changes.
      </p>

      <h2>Third-party services</h2>
      <p>
        The Service integrates with third-party services including Google
        (sign-in, Google Analytics, Google Search Console, Google Ads and
        BigQuery), Supabase, Vercel, Anthropic, Resend, Cloudflare, and Stripe. Your use
        of those integrations is also subject to the respective
        providers&rsquo; terms. We are not responsible for third-party services.
      </p>

      <h2>Availability and changes</h2>
      <p>
        We may modify, suspend, or discontinue any part of the Service at any
        time. Some features may be labeled &ldquo;coming soon&rdquo; or offered
        on a trial basis and may change or be removed.
      </p>

      <h2>Disclaimer of warranties</h2>
      <p>
        The Service is provided &ldquo;as is&rdquo; and &ldquo;as
        available&rdquo; without warranties of any kind, whether express or
        implied, including fitness for a particular purpose and
        non-infringement. We do not warrant that the Service will be
        uninterrupted, error-free, or that analytics data displayed will be
        accurate.
      </p>

      <h2>Limitation of liability</h2>
      <p>
        To the maximum extent permitted by law, Vizionality will not be liable
        for any indirect, incidental, special, consequential, or punitive
        damages, or any loss of data, profits, or revenue, arising from your use
        of the Service.
      </p>

      <h2>Termination</h2>
      <p>
        You may stop using the Service at any time. We may suspend or terminate
        your access if you violate these Terms. Provisions that by their nature
        should survive termination will survive.
      </p>

      <h2>Changes to these Terms</h2>
      <p>
        We may update these Terms from time to time. Material changes will be
        reflected by updating the &ldquo;Last updated&rdquo; date above.
        Continued use of the Service after changes take effect constitutes
        acceptance.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these Terms? Email us at{" "}
        <a href="mailto:admin@vizionality.com">admin@vizionality.com</a>.
      </p>
    </LegalPage>
  );
}
