"use client";

import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { trackAccountCreated } from "@/lib/analytics";
import type { SignupEvent } from "@/lib/signup-event";
import { LogoMark } from "@/components/brand/LogoMark";

// Saves that the account was welcomed, then opens the page the person was going to (app/auth/continue).
const CONTINUE = "/auth/continue";

// Once per page load, also under React's development double run.
let started = false;

// The welcome page's step: sends the sign-up conversion, then a full page load into the app.
export function WelcomeStep({ method, userId, product, trial }: SignupEvent) {
  // While the conversion is on its way, which takes 4 seconds at most.
  const sending = useRef(false);

  useEffect(() => {
    if (started) return;
    started = true;

    // The tags load only when the document's first page is public (SiteAnalytics). This page is always opened
    // by a page load of its own; if it ever isn't, load it again so the conversion has its tags.
    const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.name && new URL(nav.name).pathname !== window.location.pathname) {
      window.location.reload();
      return;
    }

    sending.current = true;
    void trackAccountCreated({ method, userId, product, trial }).then(() => {
      sending.current = false;
      // Replace, so Back doesn't return to this page.
      window.location.replace(CONTINUE);
    });
  }, [method, userId, product, trial]);

  return (
    <div className="w-full max-w-sm space-y-6 text-center">
      <div>
        <LogoMark className="mx-auto h-12 w-12" />
        <h1 className="mt-4 text-xl font-semibold text-zinc-900">Welcome to VizionIQ</h1>
        <p className="mt-1 text-sm text-zinc-500">Your account is ready. Opening the app…</p>
      </div>
      <Loader2 className="mx-auto h-6 w-6 animate-spin text-green-600" aria-hidden="true" />
      <p className="text-sm text-zinc-500">
        Nothing happening?{" "}
        {/* A full page load: /auth/continue is a route, not a page. A click while the conversion is being sent waits
            for it: the page moves on by itself as soon as it has gone. */}
        <a
          href={CONTINUE}
          onClick={(e) => {
            if (sending.current) e.preventDefault();
          }}
          className="font-medium text-green-700 hover:underline"
        >
          Continue
        </a>
      </p>
    </div>
  );
}
