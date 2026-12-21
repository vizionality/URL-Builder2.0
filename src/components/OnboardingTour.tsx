"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useClientPath } from "@/lib/client-scope";
import { splitClientPath } from "@/lib/client-slug";
import { Lock, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { introSteps, type Placement, type TourStep } from "@/lib/intro-tour";
import { currentClient, useClientList } from "@/lib/use-client-list";
import { trialOf, useMe, tierOfMe } from "@/lib/use-me";

export const TOUR_FLAG = "utm.tour.v1";
// Set by the "Replay tour" button on the Account page. When present, the tour
// starts on the next visit to /app regardless of the completed flags.
export const TOUR_REPLAY_FLAG = "utm.tour.replay";

// The same for the intro, which starts on the next visit to the Dashboard.
export const INTRO_REPLAY_FLAG = "vizioniq.intro.replay";

// The UTM Builder's own walkthrough, shown the first time a person opens it: its
// features, then its tabs in order, ending on UTM Options. Starting it records
// the flag (localStorage + Supabase), so it auto-runs once even when it's left
// unfinished.
const UTM_STEPS: TourStep[] = [
  {
    path: "/app",
    selector: '[data-tour="nav"], [data-tour="menu"]',
    title: "Your toolkit",
    body: "Switch between the Dashboard, the UTM Builder, Campaign Plans, Reports and more from this sidebar.",
    placement: "right",
  },
  {
    path: "/app",
    selector: '[data-tour="utm-tabs"]',
    title: "Your UTM tools",
    body: "Build one link on this tab, or switch tabs to build many at once (Bulk Builder), name campaigns (Campaign Creator) or manage your sources, mediums and campaigns (UTM Options).",
    placement: "bottom",
  },
  {
    path: "/app",
    selector: '[data-tour="template"]',
    title: "Start from a template",
    body: "Pick a Quick Template (Instagram, Google Ads, Email…) and we'll prefill the UTM source, medium and content for you.",
    placement: "bottom",
  },
  {
    path: "/app",
    selector: '[data-tour="build-form"]',
    title: "Build your URL",
    body: "Enter your website URL and campaign details. Anything you type is validated and assembled into a properly-encoded tracking link.",
    placement: "right",
  },
  {
    path: "/app",
    selector: '[data-tour="generated"]',
    title: "Copy or organize",
    body: "As you fill in the form, your finished UTM URL appears here, ready to copy in one click or add straight to a Bulk Builder project.",
    placement: "left",
  },
  // Bulk Builder tab
  {
    path: "/bulk",
    selector: '[data-tour="bulk-toolbar"]',
    title: "Projects & actions",
    body: "Group your URLs into Projects: switch, rename or create them here (up to five). Add Row, Clear All, or Copy All URLs at once.",
    placement: "bottom",
  },
  {
    path: "/bulk",
    selector: '[data-tour="bulk-table"]',
    title: "Fill the grid",
    body: "Enter URLs spreadsheet-style. UTM Source and Medium are dropdowns from your UTM Options, and the Generated URL for each row updates live as you type.",
    placement: "top",
  },
  // Campaign Creator tab
  {
    path: "/campaigns",
    selector: '[data-tour="campaign-form"]',
    title: "Name your campaign",
    body: "Pick a year and quarter and type an initiative, and we assemble a standardized name like 2026_q1_summer_sale.",
    placement: "right",
  },
  {
    path: "/campaigns",
    selector: '[data-tour="campaign-ai"]',
    title: "Need ideas?",
    body: "Describe the campaign and let AI suggest snake_case initiatives, then click a suggestion to use it.",
    placement: "right",
  },
  {
    path: "/campaigns",
    selector: '[data-tour="campaign-output"]',
    title: "Copy the result",
    body: "Your standardized campaign name appears here, ready to copy and reuse.",
    placement: "left",
  },
  // UTM Options tab
  {
    path: "/options",
    selector: '[data-tour="options-lists"]',
    title: "Manage your values",
    body: "Add or remove Sources, Mediums and Campaigns. These populate the dropdowns in the Bulk Builder, keeping your tracking consistent. That's the tour. Happy tracking!",
    placement: "top",
  },
];

const BUBBLE_WIDTH = 320;
const GAP = 14;

// The first element a selector matches that shows (the sidebar is hidden on a
// phone, its menu button on a computer).
function visibleTarget(selector: string): Element | null {
  return (
    [...document.querySelectorAll(selector)].find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }) ?? null
  );
}

function takeFlag(key: string): boolean {
  try {
    const set = localStorage.getItem(key) === "1";
    if (set) localStorage.removeItem(key);
    return set;
  } catch {
    return false;
  }
}

// Marks a walkthrough seen, in this browser and on the account, so it never
// starts by itself again: as soon as it starts, not when it's finished, so
// closing the tab, reloading or clicking away mid-way doesn't bring it back.
// Fire-and-forget: a failed account write just means it may show once more on
// another device.
function markSeen(localKey: string, flag: "tour_completed_v1" | "intro_completed_v1") {
  try {
    localStorage.setItem(localKey, "1");
  } catch {
    // ignore storage failures: the account flag still stops it.
  }
  saveDone(flag);
}

function saveDone(flag: "tour_completed_v1" | "intro_completed_v1") {
  createClient()
    .auth.updateUser({ data: { [flag]: true } })
    .catch(() => {});
}

// Both walkthroughs: the app's intro on the Dashboard and the UTM Builder's own.
export function OnboardingTour({
  userId,
  introCompleted = false,
  completed = false,
}: {
  userId: string;
  introCompleted?: boolean;
  completed?: boolean;
}) {
  return (
    <>
      <IntroTour userId={userId} completed={introCompleted} />
      <UtmTour completed={completed} />
    </>
  );
}

// The intro to the whole app, once per person, the first time they reach the
// Dashboard (where signing in lands), and never again by itself (it can be
// replayed from the Account page). It waits for their role and plan, which
// decide the pages it names.
function IntroTour({ userId, completed }: { userId: string; completed: boolean }) {
  const { slug, rest: pathname } = splitClientPath(usePathname());
  const me = useMe();
  const nonprofit = currentClient(useClientList(), slug)?.nonprofit === true;
  const [active, setActive] = useState(false);
  const doneKey = `vizioniq.intro.${userId}`;
  const ready = me !== null && slug !== null && pathname === "/dashboard";

  useEffect(() => {
    if (!ready) return;
    if (!takeFlag(INTRO_REPLAY_FLAG)) {
      if (completed) return;
      try {
        if (localStorage.getItem(doneKey) === "1") return;
      } catch {
        return;
      }
    }
    markSeen(doneKey, "intro_completed_v1");
    void Promise.resolve().then(() => setActive(true));
  }, [ready, completed, doneKey]);

  const finish = useCallback(() => {
    try {
      localStorage.setItem(doneKey, "1");
    } catch {
      // ignore storage failures; worst case the intro shows again.
    }
    saveDone("intro_completed_v1");
    setActive(false);
  }, [doneKey]);

  const steps = useMemo(() => (me ? introSteps({ role: me.role, trial: trialOf(me), nonprofit, tier: tierOfMe(me) }) : []), [me, nonprofit]);
  return active && steps.length > 0 ? <Tour steps={steps} onFinish={finish} /> : null;
}

function UtmTour({ completed }: { completed: boolean }) {
  const pathname = splitClientPath(usePathname()).rest;
  const [active, setActive] = useState(false);

  // Auto-start once, only on the UTM Builder home page. The state update is
  // deferred to a microtask so it doesn't run synchronously in the effect.
  // The account-level flag (from Supabase user_metadata) wins across devices;
  // localStorage is a fast local guard for the same browser.
  useEffect(() => {
    if (pathname !== "/app") return;

    // An explicit replay request overrides the completed flags.
    if (!takeFlag(TOUR_REPLAY_FLAG)) {
      if (completed) return;
      try {
        if (localStorage.getItem(TOUR_FLAG) === "1") return;
      } catch {
        return;
      }
    }
    markSeen(TOUR_FLAG, "tour_completed_v1");
    void Promise.resolve().then(() => setActive(true));
  }, [pathname, completed]);

  const finish = useCallback(() => {
    try {
      localStorage.setItem(TOUR_FLAG, "1");
    } catch {
      // ignore storage failures; worst case the tour shows again.
    }
    saveDone("tour_completed_v1");
    setActive(false);
  }, []);

  return active ? <Tour steps={UTM_STEPS} onFinish={finish} /> : null;
}

// Runs a walkthrough: dims the page, lights up each step's target and puts its card beside it.
function Tour({ steps, onFinish: finish }: { steps: TourStep[]; onFinish: () => void }) {
  // Steps on another page use client-relative paths (/app, /bulk, ...).
  const pathname = splitClientPath(usePathname()).rest;
  const to = useClientPath();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [cardHeight, setCardHeight] = useState(180);
  const cardRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);

  // The card's own height, so a longer one still fits on the screen.
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const observer = new ResizeObserver(() => setCardHeight(card.offsetHeight));
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  // Drive the current step: navigate to its page if needed, then locate and
  // measure its target. All setState happens in async callbacks (rAF / timers)
  // so nothing runs synchronously in the effect body.
  useEffect(() => {
    const s = steps[step];
    if (!s) return;

    // If the step lives on another page, navigate there. The layout (and this
    // component) persist across the client navigation, so when `pathname`
    // updates this effect re-runs and proceeds to measure.
    if (s.path && pathname !== s.path) {
      const id = requestAnimationFrame(() => setRect(null));
      router.push(to(s.path));
      return () => cancelAnimationFrame(id);
    }

    // A page-intro step (no selector) is shown centered over the dimmed page.
    if (!s.selector) {
      const id = requestAnimationFrame(() => setRect(null));
      return () => cancelAnimationFrame(id);
    }

    const selector = s.selector;
    function measure() {
      setRect(visibleTarget(selector)?.getBoundingClientRect() ?? null);
    }

    // The target may not be in the DOM yet right after a navigation; poll
    // briefly until it appears, then settle.
    let tries = 0;
    const poll = window.setInterval(() => {
      const el = visibleTarget(selector);
      tries += 1;
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = requestAnimationFrame(measure);
        });
        window.clearInterval(poll);
      } else if (tries > 40) {
        // ~2s with no match: fall back to a centered bubble.
        setRect(null);
        window.clearInterval(poll);
      }
    }, 50);

    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.clearInterval(poll);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [steps, step, pathname, router, to]);

  // Keyboard: Escape skips, arrows move.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") finish();
      if (e.key === "ArrowRight") setStep((s) => Math.min(s + 1, steps.length - 1));
      if (e.key === "ArrowLeft") setStep((s) => Math.max(s - 1, 0));
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [steps.length, finish]);

  const current = steps[step];
  const isLast = step === steps.length - 1;

  // Highlight box around the target (falls back to a centered bubble).
  const pad = 6;
  const highlight = rect
    ? {
        top: rect.top - pad,
        left: rect.left - pad,
        width: rect.width + pad * 2,
        height: rect.height + pad * 2,
      }
    : null;

  const bubblePos = computeBubblePosition(rect, current.placement, cardHeight);

  return (
    <div className="fixed inset-0 z-[100]">
      {/* Dimmed backdrop with a spotlight cut-out over the target. */}
      {highlight ? (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-lg transition-all duration-200"
          style={{
            top: highlight.top,
            left: highlight.left,
            width: highlight.width,
            height: highlight.height,
            boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.55)",
            outline: "2px solid #12b795",
          }}
        />
      ) : (
        <div aria-hidden className="absolute inset-0 bg-slate-900/55" />
      )}

      {/* Click-catcher so the page underneath isn't interactive mid-tour. */}
      <div aria-hidden className="absolute inset-0" />

      {/* Comment bubble */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={current.title}
        className="absolute max-h-[calc(100dvh-16px)] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-4 shadow-xl"
        style={{ width: BUBBLE_WIDTH, ...bubblePos }}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900">{current.title}</h3>
          <button
            type="button"
            onClick={finish}
            aria-label="Skip tour"
            className="-mr-1 -mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
          >
            <X size={15} />
          </button>
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">{current.body}</p>
        {current.items && (
          <ul className="mt-2 space-y-1.5">
            {current.items.map((item) => (
              <li key={item.label} className="text-sm leading-snug text-zinc-600">
                <span className="font-medium text-zinc-900">{item.label}</span>
                {item.locked && <Lock size={12} aria-label="Not in your plan" className="ml-1 inline align-[-1px] text-zinc-400" />}
                <span className="block text-xs text-zinc-500">{item.text}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === step ? "w-4 bg-green-600" : "w-1.5 bg-zinc-200"
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(s - 1, 0))}
                className="rounded-md px-2.5 py-1.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100"
              >
                Back
              </button>
            )}
            <button
              type="button"
              autoFocus
              onClick={() => {
                if (!isLast) return setStep((s) => Math.min(s + 1, steps.length - 1));
                finish();
                if (current.action) router.push(to(current.action.href));
              }}
              className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
            >
              {isLast ? (current.action?.label ?? "Got it") : "Next"}
            </button>
          </div>
        </div>

        {step === 0 && (
          <button
            type="button"
            onClick={finish}
            className="mt-2 text-xs font-medium text-zinc-400 hover:text-zinc-600"
          >
            Skip tour
          </button>
        )}
      </div>
    </div>
  );
}

// Positions the bubble beside the target rect, clamped to the viewport.
function computeBubblePosition(
  rect: DOMRect | null,
  placement: Placement,
  height: number
): { top: number; left: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;

  if (!rect) {
    return { top: vh / 2 - height / 2, left: vw / 2 - BUBBLE_WIDTH / 2 };
  }

  let top: number;
  let left: number;
  // Beside the target when there's room, else below it (phones).
  const fits =
    placement === "right" ? rect.right + GAP + BUBBLE_WIDTH <= vw : placement === "left" ? rect.left - GAP - BUBBLE_WIDTH >= 0 : true;
  switch (fits ? placement : "bottom") {
    case "right":
      top = rect.top;
      left = rect.right + GAP;
      break;
    case "left":
      top = rect.top;
      left = rect.left - BUBBLE_WIDTH - GAP;
      break;
    case "top":
      top = rect.top - height - GAP;
      left = rect.left + rect.width / 2 - BUBBLE_WIDTH / 2;
      break;
    case "bottom":
    default:
      top = rect.bottom + GAP;
      left = rect.left + rect.width / 2 - BUBBLE_WIDTH / 2;
      break;
  }

  // Clamp inside the viewport with an 8px margin.
  left = Math.max(8, Math.min(left, vw - BUBBLE_WIDTH - 8));
  top = Math.max(8, Math.min(top, vh - height - 8));
  return { top, left };
}
