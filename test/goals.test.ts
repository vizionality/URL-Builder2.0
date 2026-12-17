import { describe, expect, it } from "vitest";
import { addDays, weekdayOf } from "@/lib/dates";
import {
  COUNT_PACE,
  NO_GOALS,
  SPEND_PACE,
  addMonths,
  clientGoalLines,
  clientGoalNote,
  countLine,
  cplLine,
  daysIn,
  firstWithData,
  goalLines,
  goalText,
  goalsAround,
  goalsFor,
  hasGoals,
  isMonth,
  lastDay,
  monthInRange,
  monthLabel,
  monthsBetween,
  paceSeries,
  parseGoalInput,
  spendLine,
  statusLabel,
  unavailableLine,
  upcomingLine,
  type AdsDays,
  type Ga4Days,
  type GoalRow,
  type SeriesPace,
} from "@/lib/goals";

// Daily values for every day in [from, to].
function series(from: string, to: string, value: (d: string) => number): Map<string, number> {
  const m = new Map<string, number>();
  for (let d = from; d <= to; d = addDays(d, 1)) m.set(d, value(d));
  return m;
}
const weekday = (d: string) => weekdayOf(d) >= 1 && weekdayOf(d) <= 5;

function row(month: string, values: Partial<GoalRow> = {}): GoalRow {
  return { ...NO_GOALS, month, currency: null, updatedBy: null, updatedAt: null, ...values };
}

function pace(p: Partial<SeriesPace>): SeriesPace {
  return { actual: 0, projected: 0, days: 15, daysInMonth: 31, final: false, early: false, ...p };
}

// December 2026 starts on a Tuesday; its 56-day history starts Oct 6.
const DEC = "2026-12";

describe("months", () => {
  it("checks the YYYY-MM format", () => {
    expect(isMonth("2026-12")).toBe(true);
    expect(isMonth("2026-01")).toBe(true);
    for (const bad of ["2026-13", "2026-00", "2026-1", "26-12", "2026-12-01", 202612, null]) expect(isMonth(bad)).toBe(false);
  });

  it("adds months across years and counts the months between", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-03", -15)).toBe("2024-12");
    expect(monthsBetween("2025-11", "2026-02")).toBe(3);
    expect(monthsBetween("2026-02", "2025-11")).toBe(-3);
  });

  it("knows each month's last day and length", () => {
    expect(lastDay("2024-02")).toBe("2024-02-29");
    expect(lastDay("2026-02")).toBe("2026-02-28");
    expect(lastDay(DEC)).toBe("2026-12-31");
    expect(daysIn("2026-04")).toBe(30);
    expect(monthLabel(DEC)).toBe("December 2026");
  });

  it("allows 3 years back and 1 year ahead", () => {
    expect(monthInRange("2023-12", DEC)).toBe(true);
    expect(monthInRange("2023-11", DEC)).toBe(false);
    expect(monthInRange("2027-12", DEC)).toBe(true);
    expect(monthInRange("2028-01", DEC)).toBe(false);
    expect(monthInRange("2028-01", DEC, 1)).toBe(true);
    expect(monthInRange("2023-11", DEC, 1)).toBe(true);
    expect(monthInRange("2028-02", DEC, 1)).toBe(false);
  });
});

describe("goalsFor", () => {
  const rows = [row("2026-12", { leads: 150 }), row("2026-10", { leads: 120 })];

  it("uses the latest row at or before the month, so goals carry over", () => {
    expect(goalsFor(rows, "2026-10")?.leads).toBe(120);
    expect(goalsFor(rows, "2026-11")?.leads).toBe(120);
    expect(goalsFor(rows, "2026-11")?.month).toBe("2026-10");
    expect(goalsFor(rows, DEC)?.leads).toBe(150);
    expect(goalsFor(rows, "2027-03")?.leads).toBe(150);
    expect(goalsFor(rows, "2026-09")).toBeNull();
  });

  it("lets an empty row end the goals before it", () => {
    const ended = [...rows, row("2027-01")];
    expect(hasGoals(goalsFor(ended, "2027-02"))).toBe(false);
    expect(hasGoals(goalsFor(ended, DEC))).toBe(true);
  });

  it("looks a month either side for the current month", () => {
    const next = [row("2027-01", { sessions: 5000 })];
    expect(goalsAround(next, DEC).some(hasGoals)).toBe(true);
    expect(goalsAround(next, "2026-11").some(hasGoals)).toBe(false);
  });
});

describe("parseGoalInput", () => {
  it("keeps whole counts and rounds money to cents", () => {
    const r = parseGoalInput({ month: DEC, leads: 120, sessions: null, adsSpend: 5000.456, adsCpl: 50, raised: 2500.456, newDonors: 40 }, DEC);
    expect(r).toEqual({ month: DEC, values: { leads: 120, sessions: null, adsSpend: 5000.46, adsCpl: 50, raised: 2500.46, newDonors: 40, formSubmissions: null, newSupporters: null } });
  });

  it("treats missing goals as none", () => {
    expect(parseGoalInput({ month: DEC }, DEC)).toEqual({ month: DEC, values: NO_GOALS });
  });

  it("refuses anything but a number above 0", () => {
    for (const leads of [0, -5, "120", Number.NaN, Infinity, 2e12]) {
      expect(parseGoalInput({ month: DEC, leads }, DEC)).toHaveProperty("error");
    }
    expect(parseGoalInput({ month: DEC, leads: 12.5 }, DEC)).toEqual({ error: "Leads needs a whole number." });
    expect(parseGoalInput({ month: DEC, adsCpl: 0.004 }, DEC)).toHaveProperty("error");
  });

  it("refuses months out of range (with a month of slack for time zones)", () => {
    expect(parseGoalInput({ month: "2028-01", leads: 1 }, DEC)).toHaveProperty("month", "2028-01");
    expect(parseGoalInput({ month: "2028-02", leads: 1 }, DEC)).toHaveProperty("error");
    expect(parseGoalInput({ month: "2026-12-01", leads: 1 }, DEC)).toHaveProperty("error");
  });
});

describe("paceSeries", () => {
  it("projects the rest of the month at the same pace", () => {
    const v = series("2026-10-06", "2026-12-12", () => 10);
    const p = paceSeries(v, DEC, "2026-12-12", COUNT_PACE);
    expect(p).toEqual({ actual: 120, projected: 310, days: 12, daysInMonth: 31, final: false, early: false });
  });

  it("weights the remaining days by weekday", () => {
    // Weekdays only (a B2B site): Dec 1 to 6 is 4 weekdays and a weekend,
    // and 19 weekdays remain.
    const v = series("2026-10-06", "2026-12-06", (d) => (weekday(d) ? 10 : 0));
    const p = paceSeries(v, DEC, "2026-12-06", COUNT_PACE);
    expect(p.actual).toBe(40);
    expect(p.projected).toBeCloseTo(230, 6);
    expect(p.early).toBe(true);
  });

  it("uses a plain run rate without 4 weeks of history", () => {
    const v = series("2026-10-06", "2026-12-06", (d) => (weekday(d) ? 10 : 0));
    const p = paceSeries(v, DEC, "2026-12-06", { ...COUNT_PACE, historyFrom: "2026-11-10" });
    expect(p.projected).toBeCloseTo((40 * 31) / 6, 6);
    const fresh = paceSeries(series("2026-12-01", "2026-12-10", () => 5), DEC, "2026-12-10", COUNT_PACE);
    expect(fresh.projected).toBeCloseTo(155, 6);
  });

  it("leans on the weeks before while the month has little data", () => {
    // 4 a day before, 10 a day for two days: the run rate (310) is pulled
    // toward the old pace with a prior of 10.
    const v = series("2026-10-06", "2026-11-30", () => 4);
    v.set("2026-12-01", 10);
    v.set("2026-12-02", 10);
    const p = paceSeries(v, DEC, "2026-12-02", COUNT_PACE);
    expect(p.projected).toBeCloseTo(20 + (30 / 18) * 116, 6);
    expect(p.early).toBe(true);
  });

  it("caps the prior at a week of the old pace", () => {
    // About 0.55 a day before: a prior of 10 would be weeks of it, so it's
    // capped at a week's worth.
    const v = series("2026-10-06", "2026-11-30", (d) => (d.endsWith("0") || d.endsWith("5") ? 2.8 : 0));
    const daily = [...v.values()].reduce((a, b) => a + b, 0) / 56;
    v.set("2026-12-03", 6);
    const p = paceSeries(v, DEC, "2026-12-10", COUNT_PACE);
    const prior = 7 * daily;
    expect(p.projected).toBeCloseTo(6 + ((6 + prior) / (10 * daily + prior)) * 21 * daily, 6);
  });

  it("follows spend at this month's pace (no prior)", () => {
    const v = series("2026-10-06", "2026-11-30", () => 100);
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) v.set(d, 150);
    expect(paceSeries(v, DEC, "2026-12-03", SPEND_PACE).projected).toBeCloseTo(150 * 31, 6);
  });

  it("is final once every day is complete", () => {
    const v = series("2026-12-01", "2026-12-31", () => 3);
    for (const through of ["2026-12-31", "2027-01-05"]) {
      expect(paceSeries(v, DEC, through, COUNT_PACE)).toEqual({ actual: 93, projected: 93, days: 31, daysInMonth: 31, final: true, early: false });
    }
  });

  it("has no projection before the month's first complete day", () => {
    expect(paceSeries(new Map(), DEC, "2026-11-30", COUNT_PACE)).toEqual({
      actual: 0,
      projected: null,
      days: 0,
      daysInMonth: 31,
      final: false,
      early: false,
    });
  });

  it("is early until a week is complete", () => {
    const v = series("2026-10-06", "2026-12-31", () => 1);
    expect(paceSeries(v, DEC, "2026-12-06", COUNT_PACE).early).toBe(true);
    expect(paceSeries(v, DEC, "2026-12-07", COUNT_PACE).early).toBe(false);
  });

  it("reads missing and broken days as 0", () => {
    const v = new Map([["2026-12-01", Number.NaN], ["2026-12-02", 4]]);
    expect(paceSeries(v, DEC, "2026-12-03", COUNT_PACE).actual).toBe(4);
  });
});

describe("lines", () => {
  it("rates leads and sessions by their projection", () => {
    expect(countLine("leads", 100, pace({ actual: 60, projected: 104 }), "2026-12-15")).toMatchObject({
      status: "on_track",
      tone: "good",
      pct: 1.04,
      actual: 60,
      projected: 104,
    });
    expect(countLine("leads", 100, pace({ projected: 95 }), null)).toMatchObject({ status: "slightly_behind", tone: "warn" });
    expect(countLine("leads", 100, pace({ projected: 50 }), null)).toMatchObject({ status: "behind", tone: "bad" });
    // Early: the status stands, its color waits.
    expect(countLine("leads", 100, pace({ projected: 50, early: true }), null)).toMatchObject({ status: "behind", tone: "neutral", early: true });
    expect(countLine("leads", 100, pace({ projected: null }), null)).toMatchObject({ status: "starting", tone: "neutral" });
  });

  it("says met or missed once the month is over", () => {
    const over = (n: number) => pace({ actual: n, projected: n, final: true, days: 31 });
    expect(countLine("sessions", 100, over(120), null)).toMatchObject({ status: "met", tone: "good", projected: null, pct: 1.2 });
    expect(countLine("sessions", 100, over(95), null)).toMatchObject({ status: "missed", tone: "warn" });
    expect(countLine("sessions", 100, over(60), null)).toMatchObject({ status: "missed", tone: "bad" });
  });

  it("keeps spend within 10% of the budget", () => {
    expect(spendLine(1000, pace({ actual: 500, projected: 1050 }), null)).toMatchObject({ status: "on_budget", tone: "good" });
    expect(spendLine(1000, pace({ projected: 1200 }), null)).toMatchObject({ status: "over_budget", tone: "bad" });
    expect(spendLine(1000, pace({ projected: 800 }), null)).toMatchObject({ status: "under_budget", tone: "warn" });
    expect(spendLine(1000, pace({ actual: 990, projected: 990, final: true }), null)).toMatchObject({
      status: "on_budget",
      projected: null,
      pct: 0.99,
    });
  });

  it("compares cost per lead with its target (lower is better)", () => {
    const conv = (n: number, p: Partial<SeriesPace> = {}) => pace({ actual: n, ...p });
    const spend = (n: number, p: Partial<SeriesPace> = {}) => pace({ actual: n, projected: n * 2, ...p });
    expect(cplLine(50, spend(1000), conv(25), null)).toMatchObject({ status: "on_target", tone: "good", actual: 40, pct: 0.8, spend: 1000, conversions: 25 });
    expect(cplLine(50, spend(1100), conv(20), null)).toMatchObject({ status: "slightly_above", tone: "warn" });
    expect(cplLine(50, spend(1400), conv(20), null)).toMatchObject({ status: "above_target", tone: "bad" });
    expect(cplLine(50, spend(1000, { final: true }), conv(25, { final: true }), null)).toMatchObject({ status: "met", tone: "good" });
    expect(cplLine(50, spend(1100, { final: true }), conv(20, { final: true }), null)).toMatchObject({ status: "missed", tone: "warn" });
  });

  it("handles cost per lead without conversions", () => {
    const none = pace({ actual: 0 });
    expect(cplLine(50, pace({ actual: 30 }), none, null)).toMatchObject({ status: "no_conversions", tone: "neutral", actual: null });
    expect(cplLine(50, pace({ actual: 80 }), none, null)).toMatchObject({ status: "no_conversions", tone: "bad" });
    expect(cplLine(50, pace({ actual: 80, early: true }), none, null)).toMatchObject({ tone: "neutral" });
    expect(cplLine(50, pace({ actual: 30, final: true }), none, null)).toMatchObject({ status: "missed", tone: "bad" });
    expect(cplLine(50, pace({ actual: 0, final: true }), none, null)).toMatchObject({ status: "no_conversions", tone: "neutral" });
  });
});

describe("goalLines", () => {
  const ga4: Ga4Days = {
    through: "2026-12-12",
    historyFrom: "2026-10-06",
    sessions: series("2026-10-06", "2026-12-12", () => 100),
    leads: series("2026-10-06", "2026-12-12", () => 4),
  };
  const ads: AdsDays = {
    through: "2026-12-11",
    dataStart: "2026-09-01",
    historyFrom: "2026-10-06",
    spend: series("2026-10-06", "2026-12-11", () => 50),
    conversions: series("2026-10-06", "2026-12-11", () => 1),
  };
  const all = { leads: 120, sessions: 3100, adsSpend: 1550, adsCpl: 45 };

  it("gives a line per goal set, in order", () => {
    const lines = goalLines(all, DEC, "2026-12-13", ga4, ads);
    expect(lines.map((l) => [l.metric, l.status])).toEqual([
      ["leads", "on_track"],
      ["sessions", "on_track"],
      ["adsSpend", "on_budget"],
      ["adsCpl", "slightly_above"],
    ]);
    expect(lines[0]).toMatchObject({ actual: 48, through: "2026-12-12", days: 12 });
    expect(lines[0].projected).toBeCloseTo(124, 6);
    expect(lines[3]).toMatchObject({ actual: 50, spend: 550, conversions: 11, through: "2026-12-11" });
    expect(goalLines({ ...NO_GOALS, sessions: 10 }, DEC, "2026-12-13", ga4, ads).map((l) => l.metric)).toEqual(["sessions"]);
  });

  it("shows only the targets for a month that hasn't begun", () => {
    const lines = goalLines(all, "2027-01", "2026-12-13", ga4, ads);
    expect(lines.every((l) => l.status === "upcoming" && l.actual == null)).toBe(true);
  });

  it("says why a goal can't be measured", () => {
    const lines = goalLines(all, DEC, "2026-12-13", { note: "Connect Google Analytics to track this goal.", reason: "setup" }, null);
    expect(lines.map((l) => [l.status, l.note, l.reason])).toEqual([
      ["unavailable", "Connect Google Analytics to track this goal.", "setup"],
      ["unavailable", "Connect Google Analytics to track this goal.", "setup"],
      ["unavailable", "Google Ads data couldn't load.", "error"],
      ["unavailable", "Google Ads data couldn't load.", "error"],
    ]);
  });

  it("says why in the client's words, without the team's setup steps", () => {
    expect(clientGoalNote({ metric: "leads", reason: "setup" })).toBe("Website traffic data isn't part of this report, so this goal isn't tracked here.");
    expect(clientGoalNote({ metric: "adsSpend", reason: "waiting" })).toBe("Google Ads data isn't ready yet.");
    expect(clientGoalNote({ metric: "adsCpl", reason: "error" })).toBe("Google Ads data couldn't load.");
    expect(clientGoalNote({ metric: "sessions", reason: "unavailable" })).toBe("Website traffic data isn't available for this month.");
    // Lines saved before reasons existed read as not part of the report.
    expect(clientGoalNote({ metric: "adsSpend" })).toBe("Google Ads data isn't part of this report, so this goal isn't tracked here.");
    const lines = [
      unavailableLine("adsSpend", 900, "Link Google Ads accounts to this client to track this goal.", "setup"),
      unavailableLine("adsCpl", 40, "The client's Google Ads accounts are still syncing.", "waiting"),
      upcomingLine("leads", 120),
    ];
    expect(clientGoalLines(lines).map((l) => l.note)).toEqual([
      "Google Ads data isn't part of this report, so this goal isn't tracked here.",
      "Google Ads data isn't ready yet.",
      null,
    ]);
    // Only the note changes.
    expect(clientGoalLines(lines)[0]).toEqual({ ...lines[0], note: "Google Ads data isn't part of this report, so this goal isn't tracked here." });
  });

  it("needs synced Google Ads data for the whole month", () => {
    const late = goalLines({ ...NO_GOALS, adsSpend: 100 }, DEC, "2026-12-13", ga4, { ...ads, dataStart: "2026-12-04" });
    expect(late[0]).toMatchObject({ status: "unavailable", note: "The synced Google Ads data starts Dec 4." });
    const stale = goalLines({ ...NO_GOALS, adsSpend: 100 }, DEC, "2026-12-13", ga4, { ...ads, through: "2026-11-20" });
    expect(stale[0]).toMatchObject({ status: "unavailable", note: "The synced Google Ads data runs through Nov 20." });
    // On the 2nd, the first sync of the month may not have run yet.
    const second = goalLines({ ...NO_GOALS, adsSpend: 100 }, DEC, "2026-12-02", ga4, { ...ads, through: "2026-11-30" });
    expect(second[0]).toMatchObject({ status: "starting" });
  });

  it("finds the first day with data", () => {
    const v = new Map([["2026-11-03", 0], ["2026-11-05", 2], ["2026-11-04", 1]]);
    expect(firstWithData(v, "2026-11-01", "2026-11-30")).toBe("2026-11-04");
    expect(firstWithData(v, "2026-11-05", "2026-11-30")).toBe("2026-11-05");
    expect(firstWithData(v, "2026-12-01", "2026-12-31")).toBeNull();
  });
});

describe("words", () => {
  it("says where each goal is heading", () => {
    const leads = countLine("leads", 120, pace({ actual: 82, projected: 124.6, days: 20 }), "2026-12-20");
    expect(goalText(leads, DEC, null)).toEqual({
      value: "82",
      sub: "of 120",
      detail: "On track for 104% of the goal (125 by Dec 31).",
      short: "on track for 104%",
    });
    const behind = countLine("sessions", 10000, pace({ actual: 4100, projected: 8200 }), null);
    expect(goalText(behind, DEC, null).short).toBe("on track for 82%");
    const done = countLine("leads", 100, pace({ actual: 107, projected: 107, final: true }), null);
    expect(goalText(done, DEC, null)).toMatchObject({ detail: "107% of the goal.", short: "107% of the goal" });
  });

  it("writes money in the goals' currency", () => {
    const spend = spendLine(5000, pace({ actual: 3200, projected: 4900 }), null);
    expect(goalText(spend, DEC, "USD")).toEqual({
      value: "$3,200",
      sub: "of $5,000",
      detail: "On track to spend 98% of the budget ($4,900 by Dec 31).",
      short: "on track to spend 98%",
    });
    const cpl = cplLine(50, pace({ actual: 1052.5, projected: 2000 }), pace({ actual: 25 }), null);
    expect(goalText(cpl, DEC, "USD")).toEqual({
      value: "$42.10",
      sub: "per lead, target $50",
      detail: "16% below the target (25 conversions).",
      short: "16% below the target",
    });
    const none = cplLine(50, pace({ actual: 80 }), pace({ actual: 0 }), null);
    expect(goalText(none, DEC, "EUR")).toMatchObject({ value: "None yet", detail: "€80 spent without a conversion." });
  });

  it("covers months that haven't begun and goals without data", () => {
    expect(goalText(upcomingLine("leads", 120), "2027-01", null)).toMatchObject({ value: "120", sub: "goal", detail: "Starts Jan 1" });
    expect(goalText(unavailableLine("adsSpend", 900, "Link Google Ads accounts.", "setup"), DEC, "USD")).toMatchObject({
      value: "$900",
      sub: "budget",
      detail: "Link Google Ads accounts.",
    });
  });

  it("gives the status of the percent it shows", () => {
    // 99.6% reads as 100%: on track, not slightly behind.
    const almost = countLine("leads", 1000, pace({ actual: 500, projected: 996 }), null);
    expect(almost).toMatchObject({ status: "on_track", tone: "good" });
    expect(goalText(almost, DEC, null).short).toBe("on track for 100%");
    // 89.5% reads as 90%: slightly behind.
    expect(countLine("leads", 1000, pace({ projected: 895 }), null)).toMatchObject({ status: "slightly_behind" });
    expect(countLine("leads", 1000, pace({ projected: 894 }), null)).toMatchObject({ status: "behind" });
    // 110.4% of the budget reads as 110%: on budget.
    expect(spendLine(1000, pace({ projected: 1104 }), null)).toMatchObject({ status: "on_budget" });
    expect(spendLine(1000, pace({ projected: 1105 }), null)).toMatchObject({ status: "over_budget" });
    // A cost per lead 0.4% above the target reads as on it.
    const cpl = cplLine(50, pace({ actual: 1004, projected: 2000 }), pace({ actual: 20 }), null);
    expect(cpl).toMatchObject({ status: "on_target" });
    expect(goalText(cpl, DEC, "USD").detail).toBe("Right at the target (20 conversions).");
    // A goal that can't be measured has no short form: the detail says why.
    expect(goalText(unavailableLine("leads", 90, "Connect Google Analytics.", "setup"), DEC, null).short).toBe("");
  });

  it("calls an early projection an early estimate", () => {
    expect(statusLabel(countLine("leads", 100, pace({ projected: 50, early: true }), null))).toBe("Early estimate");
    expect(statusLabel(countLine("leads", 100, pace({ projected: 50 }), null))).toBe("Behind");
    expect(statusLabel(cplLine(50, pace({ actual: 80, early: true }), pace({ actual: 0 }), null))).toBe("No conversions yet");
  });
});

describe("donation goals", () => {
  const days = (entries: [string, number][]) => new Map(entries);
  const donations = {
    through: "2026-12-14",
    historyFrom: "2026-10-01",
    raised: days([["2026-12-01", 1000], ["2026-12-10", 2500]]),
    newDonors: days([["2026-12-01", 4], ["2026-12-10", 6]]),
    currency: "EUR",
  };

  it("paces raised and new donors from the stored donations, raised in its own currency", () => {
    const lines = goalLines({ ...NO_GOALS, raised: 10000, newDonors: 30 }, "2026-12", "2026-12-15", null, null, donations);
    expect(lines.map((l) => [l.metric, l.actual])).toEqual([
      ["raised", 3500],
      ["newDonors", 10],
    ]);
    expect(lines[0].currency).toBe("EUR");
    expect(goalText(lines[0], "2026-12", "USD").value).toContain("3,500");
    expect(goalText(lines[0], "2026-12", "USD").value).not.toContain("$");
    expect(lines[1].currency).toBeUndefined();
  });

  it("says why a donation goal can't be tracked, in the client's words too", () => {
    const [line] = goalLines({ ...NO_GOALS, newDonors: 30 }, "2026-12", "2026-12-15", null, null, { note: "Connect a donation platform.", reason: "setup" });
    expect(line).toMatchObject({ status: "unavailable", note: "Connect a donation platform.", reason: "setup" });
    expect(clientGoalNote(line)).toBe("Donation data isn't part of this report, so this goal isn't tracked here.");
  });

  it("keeps goals saved before donation goals working", () => {
    const old = { leads: 10, sessions: null, adsSpend: null, adsCpl: null };
    expect(hasGoals(old)).toBe(true);
    expect(goalLines(old, "2027-02", "2026-12-15", null, null)).toHaveLength(1);
  });
});

describe("form goals", () => {
  const forms = {
    through: "2026-12-14",
    historyFrom: "2026-10-01",
    formSubmissions: new Map([["2026-12-02", 40], ["2026-12-09", 60]]),
    newSupporters: new Map([["2026-12-02", 10], ["2026-12-09", 5]]),
  };

  it("paces form submissions and new supporters from the stored submissions", () => {
    const lines = goalLines({ ...NO_GOALS, formSubmissions: 300, newSupporters: 40 }, "2026-12", "2026-12-15", null, null, null, forms);
    expect(lines.map((l) => [l.metric, l.actual])).toEqual([
      ["formSubmissions", 100],
      ["newSupporters", 15],
    ]);
  });

  it("says why in the client's words when forms aren't connected", () => {
    const [line] = goalLines({ ...NO_GOALS, newSupporters: 40 }, "2026-12", "2026-12-15", null, null, null, { note: "Connect Engaging Networks.", reason: "setup" });
    expect(clientGoalNote(line)).toBe("Form submission data isn't part of this report, so this goal isn't tracked here.");
  });
});
