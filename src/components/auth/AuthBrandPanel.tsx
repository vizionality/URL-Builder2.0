import { OfferingCards } from "@/components/auth/OfferingCards";
import { SITE_NAME } from "@/lib/site";

// The promotional panel shown beside the auth form on large screens.
// NOTE: drop the Vizionality logo file into /public (e.g. vizionality.svg) and
// swap the wordmark below for <img src="/vizionality.svg" ... /> when available.
export function AuthBrandPanel() {
  return (
    <aside className="relative hidden w-1/2 shrink-0 overflow-hidden bg-gradient-to-br from-green-600 via-green-700 to-green-900 lg:flex">
      {/* Soft decorative glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-white/10 blur-3xl"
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
          <p className="text-xs leading-tight text-green-100/80">
            by Vizionality
          </p>
        </div>

        <h2 className="mt-8 max-w-md text-4xl font-bold leading-tight tracking-tight text-white">
          Build. Standardize. Track.
          <br />
          All in one place.
        </h2>
        <p className="mt-4 max-w-md text-green-50/90">
          Clean, consistent UTM links for your whole team, with real GA4
          reporting when you connect it.
        </p>

        <OfferingCards />

        {/* Honest trust signals (no fabricated partner logos) */}
        <div className="mt-4">
          <p className="text-[11px] font-medium uppercase tracking-widest text-green-100/70">
            What you get
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              "Correct encoding, every time",
              "Shared naming for teams",
              "30 days free · no credit card",
            ].map((item) => (
              <span
                key={item}
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-green-50/90"
              >
                {item}
              </span>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
