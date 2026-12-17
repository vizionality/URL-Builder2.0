import { describe, expect, it } from "vitest";
import { startsAsTrial, trialDaysLeft, trialEndFrom, trialState, TRIAL_DAYS, TRIAL_START } from "@/lib/trial";

describe("trial dates", () => {
  it("ends 30 days after sign-up, to the minute", () => {
    expect(TRIAL_DAYS).toBe(30);
    expect(trialEndFrom("2027-01-10T15:30:00.000Z")).toBe("2027-02-09T15:30:00.000Z");
    expect(trialEndFrom("2027-12-15T00:00:00.000Z")).toBe("2028-01-14T00:00:00.000Z");
    expect(trialEndFrom("not a date")).toBe(new Date(0).toISOString());
  });

  it("starts a trial only for accounts made since trials began", () => {
    expect(startsAsTrial(TRIAL_START)).toBe(true);
    expect(startsAsTrial("2027-03-01T00:00:00Z")).toBe(true);
    expect(startsAsTrial("2026-11-01T00:00:00Z")).toBe(false);
    expect(startsAsTrial(null)).toBe(false);
    expect(startsAsTrial("not a date")).toBe(false);
  });

  it("knows when it has ended and the days left", () => {
    const end = "2027-02-10T00:00:00.000Z";
    const before = Date.parse("2027-02-08T12:00:00Z");
    expect(trialState(end, before)).toEqual({ endsAt: end, expired: false, daysLeft: 2 });
    expect(trialState(end, Date.parse(end)).expired).toBe(true);
    expect(trialState("", before).expired).toBe(true);
    expect(trialDaysLeft(end, Date.parse("2027-03-01T00:00:00Z"))).toBe(0);
  });
});
