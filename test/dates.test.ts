import { describe, it, expect } from "vitest";
import { addDays, dateParam, daysBetween, formatWhen, isIsoDate, localToday, todayIn, todayUtc, weekdayOf } from "@/lib/dates";

describe("calendar dates", () => {
  it("accepts only real calendar dates", () => {
    expect(isIsoDate("2026-12-11")).toBe(true);
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true); // a leap year
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-02-31")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-00-10")).toBe(false);
    expect(isIsoDate("2026-1-1")).toBe(false);
    expect(isIsoDate("20261027")).toBe(false);
    expect(isIsoDate("2026-12-11T00:00:00Z")).toBe(false);
    expect(isIsoDate(20261211)).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });

  it("takes a date parameter only when it's a real date", () => {
    expect(dateParam("2026-10-01", "2026-01-01")).toBe("2026-10-01");
    expect(dateParam("2026-02-31", "2026-01-01")).toBe("2026-01-01");
    expect(dateParam("yesterday", "2026-01-01")).toBe("2026-01-01");
    expect(dateParam(null, "2026-01-01")).toBe("2026-01-01");
    expect(dateParam(undefined, "2026-01-01")).toBe("2026-01-01");
  });

  it("adds days across month, year and leap-day ends", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-03-16", 7)).toBe("2026-03-23");
    expect(addDays("2026-03-16", 0)).toBe("2026-03-16");
  });

  it("refuses to do arithmetic on something that isn't a date", () => {
    expect(() => addDays("20261027", 1)).toThrow(/yyyy-mm-dd/);
    expect(() => daysBetween("2026-10-27", "soon")).toThrow(/yyyy-mm-dd/);
  });

  it("counts whole days, signed", () => {
    expect(daysBetween("2026-03-01", "2026-03-16")).toBe(15);
    expect(daysBetween("2026-03-16", "2026-03-01")).toBe(-15);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    // A daylight saving change in between doesn't shift a day.
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
  });

  it("names the weekday: 0 = Sunday to 6 = Saturday", () => {
    expect(weekdayOf("2026-03-15")).toBe(0);
    expect(weekdayOf("2026-03-16")).toBe(1);
    expect(weekdayOf("2026-03-21")).toBe(6);
    expect(weekdayOf(addDays("2026-03-16", 7))).toBe(1);
  });
});

describe("today", () => {
  const now = new Date("2026-12-11T03:00:00Z");

  it("in UTC", () => {
    expect(todayUtc(now)).toBe("2026-12-11");
  });

  it("in a GA4 property's or Ads account's time zone, else UTC", () => {
    expect(todayIn("America/Los_Angeles", now)).toBe("2026-12-10");
    expect(todayIn("Asia/Tokyo", now)).toBe("2026-12-11");
    expect(todayIn(null, now)).toBe("2026-12-11");
    expect(todayIn("", now)).toBe("2026-12-11");
    expect(todayIn("Not/AZone", now)).toBe("2026-12-11");
  });

  it("on this device's own clock", () => {
    // Local date parts, whatever time zone the tests run in.
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(localToday(new Date(2026, 11, 31, 0, 1))).toBe("2026-12-31");
  });
});

describe("formatWhen", () => {
  it("shows a moment briefly in the viewer's time zone", () => {
    const shown = formatWhen("2026-10-15T16:05:00Z");
    expect(shown).toMatch(/Oct 1[56]/);
    expect(shown).toMatch(/\d{1,2}:\d{2}/);
  });

  it("shows nothing for a missing or broken time", () => {
    expect(formatWhen(null)).toBe("");
    expect(formatWhen(undefined)).toBe("");
    expect(formatWhen("")).toBe("");
    expect(formatWhen("not a date")).toBe("");
  });
});
