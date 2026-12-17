// The free trial's dates: when it ends and how many days are left. Pure and browser-safe; unit-tested in
// test/trial.test.ts.
//
// A trial is 30 days from sign-up with everything open apart from what spends the agency's shared SearchApi searches
// (within the plan's limits: one client, one Google login, and a smaller AI budget, lib/ai-budget.ts). Once it ends,
// nothing is free: the account locks until it has a plan. What each plan opens, the trial's too, is in lib/tiers.ts.

// Accounts made on or after this day with no row in user_plans are trials; older ones keep the business plan.
export const TRIAL_START = "2026-12-17T00:00:00Z";

// Where "Book a demo" goes: the request form on the agency site (there is no calendar to open).
export const DEMO_URL = "https://vizionality.com/book-a-demo";

// `daysLeft` is worked out when the state is read (on the server), so pages show it without reading the clock.
export type TrialState = { endsAt: string; expired: boolean; daysLeft: number };

export const TRIAL_DAYS = 30;

// TRIAL_DAYS after `createdAt`, to the minute.
export function trialEndFrom(createdAt: string): string {
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return new Date(0).toISOString();
  return new Date(t + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

// Whether an account with no plan row was made after trials began.
export function startsAsTrial(createdAt: string | null | undefined): boolean {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(t) && t >= Date.parse(TRIAL_START);
}

export function trialState(endsAt: string, now: number): TrialState {
  const t = Date.parse(endsAt);
  return { endsAt, expired: !Number.isFinite(t) || now >= t, daysLeft: trialDaysLeft(endsAt, now) };
}

// Whole days left, rounded up, never below 0.
export function trialDaysLeft(endsAt: string, now: number): number {
  const t = Date.parse(endsAt);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.ceil((t - now) / (24 * 60 * 60 * 1000)));
}
