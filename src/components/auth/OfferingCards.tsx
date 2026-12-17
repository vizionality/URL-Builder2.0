"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, ClipboardCheck, FileText, HandHeart, HeartPulse, LayoutDashboard, Pause, Play, Target } from "lucide-react";

// The feature cards beside the sign-in and sign-up forms, three at a time. Every claim must be true of the app today.
//
// An unseen element's CSS animation is the timer: when it ends, the next set shows. So pausing it (the pointer over the
// cards, keyboard focus in them, or the Pause button) holds the rotation where it is. On small screens, where the panel
// is hidden, it doesn't run; with reduced motion it doesn't either, and a button shows the other set instead.
//
// "Free for 30 days" opens the sign-up page from sign-in. On sign-up and the welcome step, where people have already
// started, it's a plain label.
const SETS = [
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
    {
      icon: Target,
      title: "Cost per Donor",
      body: "Your Google Ads and Meta spend, set against the gifts those ads brought in, for every campaign.",
    },
  ],
  [
    {
      icon: HandHeart,
      title: "Donations",
      body: "Givebutter, Donorbox and Bloomerang sync every night, so you see what each campaign raised.",
    },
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
  const linksToSignUp = usePathname() === "/sign-in";
  const [active, setActive] = useState(0);
  const [stopped, setStopped] = useState(false);
  const next = () => setActive((active + 1) % SETS.length);

  return (
    <section aria-label="What VizionIQ does" className="group mt-8">
      {/* Every set sits in the same grid cell, so the panel keeps the tallest one's height as they change. */}
      <div className="grid">
        {SETS.map((set, i) => (
          <div
            key={set[0].title}
            className={`col-start-1 row-start-1 space-y-3 transition-[opacity,translate,visibility] duration-500 motion-reduce:transition-none ${
              i === active ? "visible translate-y-0 opacity-100" : "invisible translate-y-2 opacity-0"
            }`}
          >
            {set.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-sm"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/15 text-white">
                      <Icon size={20} />
                    </div>
                    <h3 className="text-lg font-semibold text-white">
                      {card.title}
                    </h3>
                    {linksToSignUp ? (
                      <Link
                        href="/sign-up"
                        aria-label={`Free for 30 days: ${card.title}`}
                        className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-green-700 hover:bg-green-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      >
                        Free for 30 days
                        <ArrowRight size={13} aria-hidden />
                      </Link>
                    ) : (
                      <span className="ml-auto shrink-0 text-xs font-semibold text-green-50">Free for 30 days</span>
                    )}
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-green-50/85">
                    {card.body}
                  </p>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <span
        key={active}
        aria-hidden="true"
        onAnimationEnd={next}
        style={stopped ? { animationPlayState: "paused" } : undefined}
        className="offering-timer block h-0 group-hover:[animation-play-state:paused] group-has-[:focus-visible]:[animation-play-state:paused]"
      />
      <button
        type="button"
        onClick={() => setStopped(!stopped)}
        aria-label={stopped ? "Play the features" : "Pause the features"}
        className="-ml-2 mt-2 flex h-7 w-7 items-center justify-center rounded-full text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white motion-reduce:hidden"
      >
        {stopped ? <Play size={12} aria-hidden /> : <Pause size={12} aria-hidden />}
      </button>
      <button
        type="button"
        onClick={next}
        className="mt-3 hidden text-xs font-semibold text-white underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:block"
      >
        Show more features
      </button>
    </section>
  );
}
