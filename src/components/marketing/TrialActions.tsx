"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { trackLandingClick } from "@/lib/analytics";
import { withCampaign } from "@/lib/campaign-params";
import { DEMO_URL } from "@/lib/trial";

// The trial and demo buttons of the paid search pages (TrialLanding). Both links take the ad's utm_ values and click
// IDs along from the page's address, and each click is reported with the page's name (trackLandingClick).
// Dark text on the brand green, as on the agency site: white on it is too faint to read easily (2.6 to 1).
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700";

const noChanges = () => () => {};

// The page is static, so the address is read in the browser; until then the links are plain ones that work too.
function useCampaignLink(href: string): string {
  const search = useSyncExternalStore(noChanges, () => window.location.search, () => "");
  return withCampaign(href, search);
}

export function TrialButton({ page, placement, small = false }: { page: string; placement: string; small?: boolean }) {
  return (
    <Link
      href={useCampaignLink("/sign-up")}
      onClick={() => trackLandingClick("trial_click", page, placement)}
      className={`inline-flex items-center justify-center gap-2 rounded-md bg-green-600 text-sm font-semibold text-zinc-900 hover:bg-green-500 ${FOCUS} ${
        small ? "px-4 py-2.5" : "w-full px-6 py-3.5 sm:w-auto"
      }`}
    >
      {small ? "Start free trial" : "Start your 30-day free trial"}
      {!small && <ArrowRight size={16} aria-hidden />}
    </Link>
  );
}

export function TrialActions({ page, placement }: { page: string; placement: string }) {
  return (
    <div>
      <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
        <TrialButton page={page} placement={placement} />
        <a
          href={useCampaignLink(DEMO_URL)}
          onClick={() => trackLandingClick("demo_click", page, placement)}
          className={`inline-flex w-full items-center justify-center rounded-md border border-zinc-300 bg-white px-6 py-3.5 text-sm font-medium text-zinc-800 hover:border-green-600 hover:text-green-800 sm:w-auto ${FOCUS}`}
        >
          Book a demo
        </a>
      </div>
      <p className="mt-4 text-center text-sm text-zinc-600">
        No credit card. Plans start at $50 a month after your trial.
      </p>
    </div>
  );
}
