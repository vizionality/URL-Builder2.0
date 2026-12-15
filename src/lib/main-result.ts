// What counts as a client's main result, from its main organization type
// (Onboarding page): purchases and revenue for e-commerce, donations for a
// nonprofit that picked its donation event, leads (the property's key events)
// for everyone else, and for clients nobody has answered for yet. Used by the
// dashboard's Main result card and Monthly goals. Pure, unit-tested
// (test/main-result.test.ts).
import type { OrgProfile } from "@/lib/onboarding";

export const DONATION_MIGRATION = "20261221_client_donation_event.sql";

export type MainResultKind = "leads" | "purchases" | "donations";

export type MainResult = {
  kind: MainResultKind;
  // "Leads", "Purchases", "Donations", and one of them ("lead").
  label: string;
  one: string;
  hint: string;
  // The GA4 key event that counts it (donations only).
  event: string | null;
};

// GA4 event names: a letter, then letters, digits or underscores, 40 at most.
const EVENT_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export function cleanEventName(v: unknown): string | null {
  return typeof v === "string" && EVENT_RE.test(v.trim()) ? v.trim() : null;
}

export const LEADS: MainResult = { kind: "leads", label: "Leads", one: "lead", hint: "GA4 key events.", event: null };

export function mainResultOf(p: OrgProfile, donationEvent: string | null | undefined): MainResult {
  if (p.main === "ecommerce") {
    return { kind: "purchases", label: "Purchases", one: "purchase", hint: "GA4 purchases (ecommerce purchase events).", event: null };
  }
  const event = cleanEventName(donationEvent);
  if (p.main === "nonprofit" && event) {
    return { kind: "donations", label: "Donations", one: "donation", hint: `GA4 "${event}" key events.`, event };
  }
  return LEADS;
}

// The GA4 metric that counts the result. keyMetric is the property's key
// events metric ("keyEvents", or "conversions" on older properties).
export function resultMetric(r: MainResult, keyMetric: string): string {
  if (r.kind === "purchases") return "ecommercePurchases";
  if (r.kind === "donations" && r.event) return `${keyMetric}:${r.event}`;
  return keyMetric;
}

// Revenue beside the count (purchases only).
export function revenueMetric(r: MainResult): string | null {
  return r.kind === "purchases" ? "purchaseRevenue" : null;
}

// How Reports and Campaign Performance name the result. Leads keep GA4's own
// words ("Key events"), as before the Onboarding page.
export type ResultWords = { label: string; lower: string; rate: string; short: string; one: string };

export const KEY_EVENT_WORDS: ResultWords = { label: "Key events", lower: "key events", rate: "Key event rate", short: "KE rate", one: "key event" };

export function resultWords(r: MainResult): ResultWords {
  if (r.kind === "leads") return KEY_EVENT_WORDS;
  const one = r.one;
  const rate = `${one[0].toUpperCase()}${one.slice(1)} rate`;
  return { label: r.label, lower: r.label.toLowerCase(), rate, short: rate, one };
}
