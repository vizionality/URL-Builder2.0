import { OfferingShowcase } from "@/components/auth/OfferingShowcase";
import { SITE_NAME } from "@/lib/site";
import { TRIAL_DAYS } from "@/lib/trial";

// The promotional panel shown beside the auth form on large screens.
// NOTE: drop the Vizionality logo file into /public (e.g. vizionality.svg) and
// swap the wordmark below for <img src="/vizionality.svg" ... /> when available.
export function AuthBrandPanel() {
  return (
    <aside className="relative hidden w-1/2 shrink-0 overflow-hidden bg-gradient-to-br from-green-700 via-green-800 to-green-900 lg:flex">
      {/* Soft decorative glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-white/5 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 right-0 h-96 w-96 translate-x-1/3 translate-y-1/4 rounded-full bg-emerald-400/20 blur-3xl"
      />

      <div className="relative z-10 flex w-full flex-col justify-center px-12 py-12 xl:px-16">
        {/* Brand lockup */}
        <div>
          <p className="text-sm font-semibold leading-tight text-white">
            {SITE_NAME}
          </p>
          <p className="text-xs leading-tight text-green-50">by Vizionality</p>
        </div>

        <h2 className="mb-8 mt-6 max-w-xl text-3xl font-bold leading-tight tracking-tight text-white xl:text-4xl">
          See which campaigns bring in donors, not just clicks.
        </h2>

        <OfferingShowcase />

        <p className="mt-8 text-sm text-green-50">
          {`New here? Try it free for ${TRIAL_DAYS} days, no credit card.`}
        </p>
      </div>
    </aside>
  );
}
