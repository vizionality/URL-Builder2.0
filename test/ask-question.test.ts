import { describe, it, expect } from "vitest";
import {
  answerBlocks,
  clampPeriod,
  comparedLine,
  datesInQuestion,
  explainQuestion,
  metricInQuestion,
  suggestionQuestion,
} from "@/lib/ask-question";

// A Friday.
const TODAY = "2026-12-11";
const at = (q: string) => datesInQuestion(q, TODAY);
const span = (start: string, end = start) => ({ start, end });

describe("dates in a question", () => {
  it("reads a month as that month, the current one to date", () => {
    expect(at("What caused the increase in views in October?")).toEqual(span("2026-10-01", "2026-10-31"));
    expect(at("Why did views drop in December?")).toEqual(span("2026-12-01", "2026-12-10"));
    expect(at("What happened in January?")).toEqual(span("2026-01-01", "2026-01-31"));
    expect(at("And October 2025?")).toEqual(span("2025-10-01", "2025-10-31"));
    expect(at("What about October's numbers?")).toEqual(span("2026-10-01", "2026-10-31"));
  });

  it("reads a day in several ways, never in the future", () => {
    for (const q of ["Oct 27", "on 10/27", "October 27th?", "27 Oct", "the 27th of October", "2026-10-27", "Tuesday, Oct 27"]) {
      expect(at(q), q).toEqual(span("2026-10-27"));
    }
    expect(at("10/27/2025")).toEqual(span("2025-10-27"));
    expect(at("What happened on Dec 25?")).toEqual(span("2025-12-25"));
    expect(at("Dec 25, 2026")).toBeNull();
    expect(at("Feb 30")).toBeNull();
  });

  it("reads ranges", () => {
    expect(at("Why did views rise Oct 20 to 26?")).toEqual(span("2026-10-20", "2026-10-26"));
    expect(at("Oct 20-26")).toEqual(span("2026-10-20", "2026-10-26"));
    expect(at("between Oct 20 and Oct 26")).toEqual(span("2026-10-20", "2026-10-26"));
    expect(at("between Oct 20 and 26")).toEqual(span("2026-10-20", "2026-10-26"));
    expect(at("from 10/20 to 10/26")).toEqual(span("2026-10-20", "2026-10-26"));
    expect(at("Oct 28 to Nov 3")).toEqual(span("2026-10-28", "2026-11-03"));
    expect(at("October to November")).toEqual(span("2026-10-01", "2026-11-30"));
    expect(at("Dec 28 to Jan 3")).toEqual(span("2025-12-28", "2026-01-03"));
    expect(at("Oct 20 to 26, 2025")).toEqual(span("2025-10-20", "2025-10-26"));
  });

  it("doesn't turn two dates being compared into a range", () => {
    expect(at("Compare Oct 27 to Oct 20")).toEqual(span("2026-10-27"));
    expect(at("Oct 27 to Oct 20")).toEqual(span("2026-10-27"));
    expect(at("What happened on Oct 27 and why?")).toEqual(span("2026-10-27"));
  });

  it("reads periods relative to today, ending yesterday", () => {
    expect(at("yesterday")).toEqual(span("2026-12-10"));
    expect(at("What is happening today?")).toEqual(span("2026-12-11"));
    expect(at("in the last 7 days")).toEqual(span("2026-12-04", "2026-12-10"));
    expect(at("past 30 days")).toEqual(span("2026-11-11", "2026-12-10"));
    expect(at("over the last two weeks")).toEqual(span("2026-11-27", "2026-12-10"));
    expect(at("the last 3 months")).toEqual(span("2026-09-11", "2026-12-10"));
    expect(at("last week")).toEqual(span("2026-11-29", "2026-12-05"));
    expect(at("this week")).toEqual(span("2026-12-06", "2026-12-10"));
    expect(at("last month")).toEqual(span("2026-11-01", "2026-11-30"));
    expect(at("this month")).toEqual(span("2026-12-01", "2026-12-10"));
    expect(at("last quarter")).toEqual(span("2026-07-01", "2026-09-30"));
    expect(at("this quarter")).toEqual(span("2026-10-01", "2026-12-10"));
    expect(at("last year")).toEqual(span("2025-01-01", "2025-12-31"));
    expect(at("this year")).toEqual(span("2026-01-01", "2026-12-10"));
    expect(at("on Tuesday")).toEqual(span("2026-12-08"));
    expect(at("over the weekend")).toEqual(span("2026-12-05", "2026-12-06"));
  });

  it("reads quarters, years, since and the week of", () => {
    expect(at("in Q3")).toEqual(span("2026-07-01", "2026-09-30"));
    expect(at("Q4")).toEqual(span("2026-10-01", "2026-12-10"));
    expect(at("Q1 2025")).toEqual(span("2025-01-01", "2025-03-31"));
    expect(at("the third quarter of 2025")).toEqual(span("2025-07-01", "2025-09-30"));
    expect(at("in 2024")).toEqual(span("2024-01-01", "2024-12-31"));
    expect(at("since Oct 1")).toEqual(span("2026-10-01", "2026-12-10"));
    expect(at("the week of Oct 26")).toEqual(span("2026-10-25", "2026-10-31"));
  });

  it("keeps to 400 days", () => {
    expect(at("since 2024")).toEqual(span("2025-11-06", "2026-12-10"));
    expect(at("last 500 days")).toEqual(span("2025-11-06", "2026-12-10"));
    expect(clampPeriod(span("2027-01-01"), TODAY)).toBeNull();
  });

  it("finds no dates where there are none", () => {
    expect(at("What caused this?")).toBeNull();
    expect(at("What may have caused this?")).toBeNull();
    expect(at("in May")).toEqual(span("2026-05-01", "2026-05-31"));
    expect(at("May 5")).toEqual(span("2026-05-05"));
    expect(at("Why did 1/3 of visits bounce?")).toBeNull();
    expect(at("Did leads go up too?")).toBeNull();
    expect(at("What are the top 10 pages?")).toBeNull();
  });
});

describe("a metric in a question", () => {
  it("finds the metric named", () => {
    expect(metricInQuestion("What caused the increase in views in October?")).toBe("views");
    expect(metricInQuestion("Did leads go up too?")).toBe("generateLead");
    expect(metricInQuestion("How many new users came from google?")).toBe("newUsers");
    expect(metricInQuestion("How many users came?")).toBe("totalUsers");
    expect(metricInQuestion("Why did sessions drop?")).toBe("sessions");
    expect(metricInQuestion("and engaged sessions?")).toBe("engagedSessions");
    expect(metricInQuestion("Why is bounce rate up?")).toBe("bounceRate");
    expect(metricInQuestion("Did conversions fall?")).toBe("keyEvents");
    expect(metricInQuestion("pages per session?")).toBe("viewsPerSession");
    expect(metricInQuestion("time on site")).toBe("avgDuration");
    expect(metricInQuestion("returning visitors")).toBe("returningUsers");
    expect(metricInQuestion("Did page views and sessions both drop?")).toBe("views");
  });

  it("doesn't read a metric into other words", () => {
    expect(metricInQuestion("Were these real visitors or bots, and what should I check first?")).toBeNull();
    expect(metricInQuestion("What could lead to this?")).toBeNull();
    expect(metricInQuestion("What leads to a drop like this?")).toBeNull();
    expect(metricInQuestion("What is our conversion rate?")).toBeNull();
    expect(metricInQuestion("Which events drove this?")).toBeNull();
    expect(metricInQuestion("Why?")).toBeNull();
  });
});

describe("chat text", () => {
  it("turns suggested periods into questions", () => {
    const s = (kind: "spike" | "drop" | "week" | "last7" | "range", start: string, end = start, label = "") =>
      suggestionQuestion({ kind, label, period: { start, end }, now: null, before: null, pct: null }, TODAY);
    expect(s("spike", "2026-10-27")).toBe("What caused the spike on Tue, Oct 27?");
    expect(s("drop", "2026-11-10")).toBe("What caused the drop on Tue, Nov 10?");
    expect(s("week", "2026-10-20", "2026-10-26", "Fall, Oct 20 to 26")).toBe("What caused the fall from Oct 20 to 26?");
    expect(s("last7", "2026-11-24", "2026-11-30")).toBe("What changed from Nov 24 to 30?");
    expect(explainQuestion(span("2026-10-27"), TODAY)).toBe("What changed on Tue, Oct 27?");
  });

  it("says what a period is compared with", () => {
    expect(comparedLine(span("2026-10-01", "2026-10-31"), TODAY)).toBe("Oct 1 to 31 vs the 31 days before");
    expect(comparedLine(span("2026-10-27"), TODAY)).toBe("Tue, Oct 27 vs a usual Tuesday");
    expect(comparedLine(span("2026-10-20", "2026-10-26"), TODAY)).toBe("Oct 20 to 26 vs the same days of the 3 weeks before");
  });

  it("splits an answer into paragraphs and lists", () => {
    expect(answerBlocks("Mostly bots.\n- Ashburn +900\n- direct +850\n\nCheck: the bot filter.")).toEqual([
      { kind: "p", text: "Mostly bots." },
      { kind: "list", items: ["Ashburn +900", "direct +850"] },
      { kind: "p", text: "Check: the bot filter." },
    ]);
  });
});
