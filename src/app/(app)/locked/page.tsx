import Link from "next/link";
import { CalendarCheck, CreditCard, Lock } from "lucide-react";
import { Header } from "@/components/Header";
import { getAppUser } from "@/lib/team";
import { getPlanInfo } from "@/lib/google-accounts";
import { BILLING_PATH } from "@/lib/billing";
import { billingConfigured } from "@/lib/stripe";
import { DEMO_URL, trialExcludedLabel } from "@/lib/trial";

// Where an account lands on a page its free plan doesn't include once its 30-day trial has ended (lib/trial.ts): the
// greyed-out sidebar items and tabs link here, and the proxy sends any other way in here too. During the trial the
// sidebar's note links here as well, to say what happens when it ends. `f` names the feature, for the heading only.
export default async function LockedPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const { f } = await searchParams;
  const feature = typeof f === "string" ? f.replace(/[^\p{L}\p{N} &'-]/gu, "").slice(0, 40).trim() : "";
  const me = await getAppUser();
  const info = me ? await getPlanInfo(me.id).catch(() => null) : null;
  const trial = info?.trial ?? null;
  const ended = trial?.expired === true;
  const during = trial !== null && !ended;
  // Subscribing, for the account's owner (only they can pay) once payments are on.
  const canSubscribe = ended && me?.role === "owner" && billingConfigured();
  // A page the trial never opens (Competitor Ads), reached during the trial.
  const excluded = during && feature !== "" && feature === trialExcludedLabel(`/${feature.toLowerCase().replace(/ /g, "-")}`);

  return (
    <>
      <Header
        title={feature || "Full VizionIQ"}
        subtitle={ended ? "Your free trial has ended" : during ? "Your free trial" : "Not in your plan"}
      />
      <main className="flex-1 bg-zinc-50 px-4 py-10 sm:px-6">
        <div className="mx-auto max-w-xl rounded-xl border border-zinc-200 bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-50 text-green-700">
            <Lock size={22} aria-hidden />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-zinc-900">
            {ended
              ? `${feature && feature !== "Full VizionIQ" ? feature : "This"} isn't in the free plan`
              : excluded
                ? `${feature} isn't part of the free trial`
                : during
                ? `Your free trial has ${trial.daysLeft} days left`
                : `${feature || "This"} is part of the full VizionIQ`}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-zinc-600">
            {ended
              ? `Your 30-day free trial has ended. The GA4 dashboard and the UTM Builder stay free. ${canSubscribe ? "Subscribe to open" : "Book a demo and we'll open"} the rest again: donations, form submissions, ads, goals and the monthly report.`
              : excluded
                ? "It uses a paid search service, so it opens with a plan. Book a demo and we'll open it for you. The rest of VizionIQ is yours to try until your trial ends."
                : during
                ? "Your free trial includes VizionIQ's reporting and tools, apart from Competitor Ads. When it ends, the GA4 dashboard and the UTM Builder stay free. Book a demo to keep the rest: donations, form submissions, ads, goals and the monthly report."
                : "Book a demo and we'll open it for you."}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {canSubscribe && (
              <Link
                href={BILLING_PATH}
                className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700"
              >
                <CreditCard size={16} aria-hidden />
                Subscribe
              </Link>
            )}
            <a
              href={DEMO_URL}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold ${
                canSubscribe
                  ? "border border-zinc-200 text-zinc-700 hover:bg-zinc-100"
                  : "bg-green-600 text-white hover:bg-green-700"
              }`}
            >
              <CalendarCheck size={16} aria-hidden />
              Book a demo
            </a>
            <Link
              href="/dashboard"
              className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
            >
              Back to the dashboard
            </Link>
          </div>
        </div>
      </main>
    </>
  );
}
