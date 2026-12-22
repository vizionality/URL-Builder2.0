// Conversion tracking via Google Tag Manager and the Meta Pixel, on the public site only.
//
// Public pages push semantic events to window.dataLayer; GTM (configured with the imported container) turns them
// into GA4 events and Google Ads conversions. The tags load only on the pages lib/tags.ts allows, never in the
// app, and everything here is a no-op until NEXT_PUBLIC_GTM_ID or NEXT_PUBLIC_META_PIXEL_ID is set, so nothing
// loads and no cookies are set until they're configured.
//
// Env vars:
//   NEXT_PUBLIC_GTM_ID        e.g. GTM-XXXXXXX   (Google Tag Manager)
//   NEXT_PUBLIC_META_PIXEL_ID e.g. 123456789012345 (optional Meta Pixel)

import type { SignupEvent } from "@/lib/signup-event";
import { tagsAllowed } from "@/lib/tags";

export const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID ?? "";
export const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID ?? "";

export const HAS_GTM = Boolean(GTM_ID);
export const HAS_META_PIXEL = Boolean(META_PIXEL_ID);
export const HAS_TAGS = HAS_GTM || HAS_META_PIXEL;

// The Pixel's stub queues calls until its script loads, which adds callMethod.
type FbqFn = ((...args: unknown[]) => void) & { callMethod?: unknown };

declare global {
  interface Window {
    fbq?: FbqFn;
    dataLayer?: Record<string, unknown>[];
    // Pixel calls made before its snippet ran, which it replays after init (SiteAnalytics).
    fbqPending?: unknown[][];
  }
}

// Events go out only from the public pages the tags may run on.
function onTaggedPage(): boolean {
  return typeof window !== "undefined" && tagsAllowed(window.location.pathname);
}

// The Pixel's snippet runs after a page's own first effects, so a call made before it waits for it. (GTM reads
// whatever is already in the dataLayer when it loads.)
function pixel(...args: unknown[]): void {
  if (!HAS_META_PIXEL) return;
  if (typeof window.fbq === "function") window.fbq(...args);
  else (window.fbqPending ??= []).push(args);
}

/** Push a semantic event onto the GTM dataLayer (and Meta Pixel if present). */
export function trackEvent(
  event: string,
  params: Record<string, unknown> = {}
): void {
  if (!onTaggedPage()) return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event, ...params });
  pixel("trackCustom", event, params);
}

const sentKey = (userId: string) => `signup_sent:${userId}`;

function alreadySent(userId: string): boolean {
  try {
    return window.localStorage.getItem(sentKey(userId)) !== null;
  } catch {
    return false;
  }
}

function rememberSent(userId: string): void {
  try {
    window.localStorage.setItem(sentKey(userId), "1");
  } catch {
    // Storage is off: the account's own flag still stops later visits.
  }
}

/**
 * Primary conversion: a new account, sent once from the welcome page (lib/welcome.ts). Mirrored into GA4 and used
 * to fire the Google Ads sign-up conversion (with Enhanced Conversions) via GTM. Resolves once GTM has run its tags
 * for it and the Pixel's script has loaded, plus a moment for their requests to leave, or after `maxWaitMs`, as a
 * blocker can stop either from loading.
 *
 * GTM's answer is remembered in this browser, so a refresh, or coming back after closing the tab before the account
 * was marked as welcomed (/auth/continue), doesn't send it twice.
 */
export function trackAccountCreated(
  { method, userId, product, trial }: SignupEvent,
  maxWaitMs = 4000
): Promise<void> {
  return new Promise((resolve) => {
    if (!onTaggedPage() || !HAS_TAGS || alreadySent(userId)) {
      resolve();
      return;
    }
    let gtmDone = !HAS_GTM;
    const finish = () => {
      clearInterval(poll);
      clearTimeout(cap);
      resolve();
    };
    const cap = setTimeout(finish, maxWaitMs);
    const poll = setInterval(() => {
      const pixelDone = !HAS_META_PIXEL || typeof window.fbq?.callMethod === "function";
      if (gtmDone && pixelDone) {
        clearInterval(poll);
        setTimeout(finish, 500);
      }
    }, 100);

    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: "account_created",
      method,
      user_id: userId,
      product,
      trial,
      eventCallback: () => {
        rememberSent(userId);
        gtmDone = true;
      },
      eventTimeout: maxWaitMs - 1000,
    });
    pixel("trackCustom", "account_created", { method, user_id: userId, product, trial });
    pixel("track", "CompleteRegistration", { method });
  });
}

/**
 * A click on a landing page's trial or demo button, with the page's name and which button it was. For GTM only: the
 * Meta Pixel doesn't get it (the privacy policy lists what each one receives).
 */
export function trackLandingClick(event: "trial_click" | "demo_click", page: string, placement: string): void {
  if (!onTaggedPage()) return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event, page, placement });
}

/** Secondary: the homepage try-it widget produced a valid URL (anonymous). */
export function trackBuilderUsedNoSignup(): void {
  trackEvent("builder_used_no_signup");
}
