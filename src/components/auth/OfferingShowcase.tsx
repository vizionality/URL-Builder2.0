"use client";

import Image from "next/image";
import { useState } from "react";
import { Pause, Play } from "lucide-react";

// VizionIQ's most valuable features, one at a time, beside the sign-in and sign-up forms. Every claim must be true of
// the app today (they match lp/nonprofit-reporting-dashboard), and the screenshots are the app's own screens with an
// invented organization's sample data (public/images/vizioniq).
//
// The bar filling over the current name is also the timer: when its CSS animation ends, the next one shows. So
// pausing the bar (the pointer over the showcase, keyboard focus in it, or the Pause button) holds the rotation where
// it is, and with reduced motion, or on small screens where the panel is hidden, there's no animation and nothing
// rotates: the names still switch by hand.
const OFFERINGS = [
  {
    tab: "Cost per donor",
    title: "Know what a new donor really costs",
    body: "Your Google Ads and Meta spend, set against the gifts those ads brought in, for every campaign.",
    src: "/images/vizioniq/cost-per-donor.webp",
    alt: "Cost per donor by channel and by ad campaign, for a sample organization.",
    crop: "object-top",
  },
  {
    tab: "Donations",
    title: "Every gift, matched to its campaign",
    body: "Givebutter, Donorbox and Bloomerang sync every night, so you see what each appeal, ad and email raised.",
    src: "/images/vizioniq/donations.webp",
    alt: "Money raised by day and by campaign, for a sample organization.",
    crop: "object-top",
  },
  {
    tab: "Ad Grants",
    title: "Keep your Google Ad Grant in good standing",
    body: "VizionIQ checks your grant account against Google's rules and flags problems while there's time to fix them.",
    src: "/images/vizioniq/ad-grants.webp",
    alt: "Ad Grants Health: click-through rate, conversions and grant use, for a sample organization.",
    crop: "object-top",
  },
  {
    tab: "Dashboard",
    title: "Your GA4 data, with answers",
    body: "See where people come from and what changed, then ask VizionIQ why, in plain words from your own numbers.",
    src: "/images/vizioniq/ga4-dashboard.webp",
    alt: "The GA4 dashboard: users, sessions and key events, for a sample organization.",
    // Past the sidebar, to the numbers.
    crop: "object-top origin-top-right scale-[1.19]",
  },
  {
    tab: "Reports",
    title: "The monthly report, drafted for you",
    body: "Traffic, search, ads and donations on one page, with a plain-words summary your board can read.",
    src: "/images/vizioniq/report.webp",
    alt: "A monthly report with a written summary and the month's goals, for a sample organization.",
    crop: "object-top",
  },
];

export function OfferingShowcase() {
  const [active, setActive] = useState(0);
  const [stopped, setStopped] = useState(false);

  return (
    <section aria-label="What VizionIQ does" className="group max-w-xl">
      {/* Every offering sits in the same grid cell, so the panel keeps the tallest one's height as they change. */}
      <div className="grid">
        {OFFERINGS.map((o, i) => (
          <div
            key={o.tab}
            className={`col-start-1 row-start-1 transition-[opacity,translate,visibility] duration-500 motion-reduce:transition-none ${
              i === active ? "visible translate-y-0 opacity-100" : "invisible translate-y-2 opacity-0"
            }`}
          >
            <div className="relative aspect-[16/10] overflow-hidden [@media(max-height:800px)]:aspect-[2/1] rounded-xl border border-white/15 bg-zinc-950 shadow-2xl shadow-black/30">
              <Image
                src={o.src}
                alt={o.alt}
                fill
                sizes="(min-width: 1024px) 576px, 1px"
                loading={i === 0 ? "eager" : "lazy"}
                className={`object-cover ${o.crop}`}
              />
            </div>
            <h3 className="mt-6 text-xl font-semibold text-white">{o.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-green-50">{o.body}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 flex items-start gap-3">
        <div className="grid flex-1 grid-cols-5 items-start gap-2">
          {OFFERINGS.map((o, i) => (
            <button
              key={o.tab}
              type="button"
              aria-current={i === active ? "true" : undefined}
              onClick={() => setActive(i)}
              className={`rounded-sm text-left text-xs leading-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white ${
                i === active ? "font-semibold text-white" : "text-green-100 hover:text-white"
              }`}
            >
              <span aria-hidden="true" className="mb-2 block h-1 overflow-hidden rounded-full bg-white/25">
                {i === active && (
                  <span
                    onAnimationEnd={() => setActive((i + 1) % OFFERINGS.length)}
                    style={stopped ? { animationPlayState: "paused" } : undefined}
                    className="offering-timer block h-full origin-left rounded-full bg-white group-hover:[animation-play-state:paused] group-has-[:focus-visible]:[animation-play-state:paused]"
                  />
                )}
              </span>
              {o.tab}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setStopped(!stopped)}
          aria-label={stopped ? "Play the features" : "Pause the features"}
          className="-mt-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/25 text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:hidden"
        >
          {stopped ? <Play size={12} aria-hidden /> : <Pause size={12} aria-hidden />}
        </button>
      </div>
    </section>
  );
}
