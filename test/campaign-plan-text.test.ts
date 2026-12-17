import { describe, expect, it } from "vitest";
import { cleanPlan } from "@/lib/campaign-plans";
import {
  budgetText,
  budgetWorkedOut,
  dateRangeText,
  displayUrlText,
  keywordsText,
  linesText,
  planCsvRows,
  planFileName,
  planPrintTitle,
  savedNote,
} from "@/lib/campaign-plan-text";

const plan = cleanPlan({
  title: "Tax Free Week 2026",
  startDate: "2026-07-20",
  endDate: "2026-08-10",
  campaigns: [
    {
      platform: "google",
      type: "search",
      name: "Garage_TaxFreeWeek_MA_Search",
      budget: 50,
      budgetPeriod: "daily",
      finalUrl: "https://example.com/doors",
      negatives: ['"free"'],
      groups: [
        {
          name: "Garage doors",
          keywords: ["[garage doors]", "garage door installation"],
          ads: [{ paths: ["doors", ""], cta: "", fields: { headlines: ["Tax Free Garage Doors", "Save This Week"], descriptions: ["Shop now."] } }],
        },
      ],
    },
  ],
});

describe("dates", () => {
  it("reads ranges the short way", () => {
    expect(dateRangeText("2026-07-20", "2026-08-10")).toBe("Jul 20 to Aug 10, 2026");
    expect(dateRangeText("2026-12-15", "2027-01-15")).toBe("Dec 15, 2026 to Jan 15, 2027");
    expect(dateRangeText("2026-07-20", "2026-07-20")).toBe("Jul 20, 2026");
    expect(dateRangeText("2026-07-20", null)).toBe("From Jul 20, 2026");
    expect(dateRangeText(null, "2026-08-10")).toBe("Until Aug 10, 2026");
    expect(dateRangeText(null, null)).toBe("");
  });
});

describe("budgets", () => {
  it("says what a budget is and comes to", () => {
    const c = plan.campaigns[0];
    expect(budgetText(c, "USD")).toBe("$50 a day");
    expect(budgetWorkedOut(c, plan)).toBe("about $1,520 a month, $1,100 for its 22 days");
    expect(budgetText({ budget: null, budgetPeriod: "daily" }, "USD")).toBe("");
    expect(budgetWorkedOut({ ...c, budget: 750, budgetPeriod: "monthly" }, { ...plan, startDate: "2026-12-01", endDate: "2026-12-31" })).toBe("$750 for its 31 days");
  });
});

describe("copy text", () => {
  it("copies lines and keywords one per line", () => {
    const g = plan.campaigns[0].groups[0];
    expect(keywordsText(g.keywords)).toBe("[garage doors]\ngarage door installation");
    expect(linesText(g.ads[0].fields.headlines ?? [])).toBe("Tax Free Garage Doors\nSave This Week");
  });
});

describe("planCsvRows", () => {
  it("lists keywords and ad text with their counts and limits", () => {
    const rows = planCsvRows(plan);
    // A keyword's count leaves out the brackets and quotes of its match type.
    expect(rows.map((r) => [r.Group, r.Ad, r.Field, r.Number, r.Text, r.Characters, r.Limit])).toEqual([
      ["", "", "Negative keyword (Phrase)", "", '"free"', "4", ""],
      ["Garage doors", "", "Keyword (Exact)", "", "[garage doors]", "12", ""],
      ["Garage doors", "", "Keyword (Broad)", "", "garage door installation", "24", ""],
      ["Garage doors", "Ad 1", "Headline", "1", "Tax Free Garage Doors", "21", "30"],
      ["Garage doors", "Ad 1", "Headline", "2", "Save This Week", "14", "30"],
      ["Garage doors", "Ad 1", "Description", "1", "Shop now.", "9", "90"],
      ["Garage doors", "Ad 1", "Path", "1", "doors", "5", "15"],
      ["Garage doors", "Ad 1", "Final URL", "", "https://example.com/doors", "25", ""],
    ]);
    expect(rows[0]).toMatchObject({ Platform: "Google Ads", "Campaign type": "Google Ads: Search", Campaign: "Garage_TaxFreeWeek_MA_Search" });
  });

  it("names the file after the plan", () => {
    expect(planFileName("Tax Free Week 2026!", "csv")).toBe("tax-free-week-2026.csv");
    expect(planFileName("***", "csv")).toBe("campaign-plan.csv");
  });
});

describe("display URL and print title", () => {
  it("shows the domain and paths a search ad shows", () => {
    expect(displayUrlText("https://www.hearthsidedoors.com/tax-free?x=1", ["garage", "doors"])).toBe("hearthsidedoors.com/garage/doors");
    expect(displayUrlText("https://go.example.com/a", ["", ""])).toBe("go.example.com");
    expect(displayUrlText("not a link", ["a", ""])).toBe("");
  });

  it("names the PDF with the client unless the title has it", () => {
    expect(planPrintTitle("Hearthside", "Tax Free Week 2026")).toBe("Hearthside, Tax Free Week 2026");
    expect(planPrintTitle("Hearthside", "Hearthside Doors Tax Free Week")).toBe("Hearthside Doors Tax Free Week");
    expect(planPrintTitle("", "Tax Free Week")).toBe("Tax Free Week");
  });
});

describe("savedNote", () => {
  const base = { status: "draft" as const, lastChange: "Dec 15, 3:42 PM", sentVersion: null, edits: null, final: false, claudeWriting: false };

  it("says a draft is saved and that nothing reaches the client before a send", () => {
    expect(savedNote(base)).toBe(
      "Draft saved (last change Dec 15, 3:42 PM). Every change saves as you make it, and nothing goes to the client until you send it."
    );
    expect(savedNote({ ...base, lastChange: "" })).toBe("Draft saved. Every change saves as you make it, and nothing goes to the client until you send it.");
  });

  it("counts the changes since the version sent and names the next one", () => {
    expect(savedNote({ ...base, status: "with_client", sentVersion: 1, edits: 3 })).toBe(
      "Saved (last change Dec 15, 3:42 PM). Every change saves as you make it. The client sees the 3 changes since version 1 once you send version 2."
    );
    expect(savedNote({ ...base, status: "changes_requested", sentVersion: 2, edits: 1 })).toBe(
      "Saved (last change Dec 15, 3:42 PM). Every change saves as you make it. The client sees the change since version 2 once you send version 3."
    );
    // Approved: the next send is the final version.
    expect(savedNote({ ...base, status: "approved", sentVersion: 2, edits: 4, final: true })).toMatch(/the 4 changes since version 2 once you send the final version\.$/);
    // A plan moved back to Draft after a send keeps its versions.
    expect(savedNote({ ...base, sentVersion: 1, edits: 2 })).toMatch(/^Draft saved .* once you send version 2\.$/);
  });

  it("says nothing about the client when nothing changed since the send, or the count isn't known yet", () => {
    expect(savedNote({ ...base, status: "with_client", sentVersion: 1, edits: 0 })).toBe("Saved (last change Dec 15, 3:42 PM). Every change saves as you make it.");
    expect(savedNote({ ...base, status: "live", sentVersion: 3, edits: null })).toBe("Saved (last change Dec 15, 3:42 PM). Every change saves as you make it.");
  });

  it("says when Claude is still writing", () => {
    expect(savedNote({ ...base, claudeWriting: true })).toMatch(/until you send it\. VizionIQ is still writing: each part saves as it finishes\.$/);
  });
});
