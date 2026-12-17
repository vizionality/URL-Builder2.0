"use client";

import { useState } from "react";
import { ArrowRight, ClipboardCheck, FileText, HandHeart, HeartPulse, LayoutDashboard, Pause, Play, Target } from "lucide-react";

// The feature cards beside the sign-in and sign-up forms, two at a time. Every claim must be true of the app today.
//
// The bar filling under the cards is also the timer: when its CSS animation ends, the next pair shows. So pausing the
// bar (the pointer over the cards, keyboard focus in them, or the Pause button) holds the rotation where it is, and with
// reduced motion, or on small screens where the panel is hidden, there's no animation and nothing rotates: the bars
// still switch pairs by hand.
const PAIRS = [
  [
    {
      icon: LayoutDashboard,
      title: "Reporting Dashboard",
      body: "Your GA4 traffic, channels and key events against the period before. Ask VizionIQ what changed and why.",
    },
    {
      icon: ClipboardCheck,
      title: "Campaign Audit",
      body: "Score your Google Ads and Meta accounts against an audit checklist, and see what to fix.",
    },
  ],
  [
    {
      icon: Target,
      title: "Cost per Donor",
      body: "Your Google Ads and Meta spend, set against the gifts those ads brought in, for every campaign.",
    },
    {
      icon: HandHeart,
      title: "Donations",
      body: "Givebutter, Donorbox and Bloomerang sync every night, so you see what each campaign raised.",
    },
  ],
  [
    {
      icon: HeartPulse,
      title: "Ad Grants Health",
      body: "Check your Google Ad Grant against the program's rules, and catch problems while there's time to fix them.",
    },
    {
      icon: FileText,
      title: "Monthly Reports",
      body: "Traffic, search, ads and donations on one page, with a plain-words summary drafted for you.",
    },
  ],
];

export function OfferingCards() {
  const [active, setActive] = useState(0);
  const [stopped, setStopped] = useState(false);

  return (
    <section aria-label="What VizionIQ does" className="group mt-10">
      {/* Every pair sits in the same grid cell, so the panel keeps the tallest one's height as they change. */}
      <div className="grid">
        {PAIRS.map((pair, i) => (
          <div
            key={pair[0].title}
            className={`col-start-1 row-start-1 space-y-4 transition-[opacity,translate,visibility] duration-500 motion-reduce:transition-none ${
              i === active ? "visible translate-y-0 opacity-100" : "invisible translate-y-2 opacity-0"
            }`}
          >
            {pair.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="rounded-2xl border border-white/15 bg-white/10 p-5 backdrop-blur-sm"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/15 text-white">
                      <Icon size={20} />
                    </div>
                    <h3 className="text-lg font-semibold text-white">
                      {card.title}
                    </h3>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-green-50/85">
                    {card.body}
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-green-700">
                    Free to start
                    <ArrowRight size={13} />
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="mt-3 flex items-center gap-2">
        {PAIRS.map((pair, i) => (
          <button
            key={pair[0].title}
            type="button"
            aria-label={`Show ${pair[0].title} and ${pair[1].title}`}
            aria-current={i === active ? "true" : undefined}
            onClick={() => setActive(i)}
            className="w-10 rounded-sm py-3 focus-visible:outline-2 focus-visible:outline-white"
          >
            <span aria-hidden="true" className={`block h-1 overflow-hidden rounded-full ${i === active ? "bg-white/60" : "bg-white/25"}`}>
              {i === active && (
                <span
                  onAnimationEnd={() => setActive((i + 1) % PAIRS.length)}
                  style={stopped ? { animationPlayState: "paused" } : undefined}
                  className="offering-timer block h-full origin-left rounded-full bg-white group-hover:[animation-play-state:paused] group-has-[:focus-visible]:[animation-play-state:paused]"
                />
              )}
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setStopped(!stopped)}
          aria-label={stopped ? "Play the features" : "Pause the features"}
          className="flex h-7 w-7 items-center justify-center rounded-full text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white motion-reduce:hidden"
        >
          {stopped ? <Play size={12} aria-hidden /> : <Pause size={12} aria-hidden />}
        </button>
      </div>
    </section>
  );
}
