import { describe, expect, it } from "vitest";
import { cleanPlan } from "@/lib/campaign-plans";
import { toCsv, utf16Le } from "@/lib/csv";
import {
  campaignName,
  cleanReminders,
  cleanStepDate,
  cleanStepNote,
  cleanStepText,
  contentSlug,
  dailyBudget,
  dueReminders,
  editorCampaigns,
  editorFile,
  editorFileName,
  editorText,
  formulaLike,
  isStepKey,
  launchItems,
  launchProgress,
  linkRows,
  newLinkRows,
  ownKey,
  planProjectId,
  planProjectName,
  planDue,
  planReminders,
  planSteps,
  reminderState,
  remindersDue,
  reminderToday,
  savedPlanLinks,
  splitLaunch,
  taggedLinks,
  whenText,
  withPlanLinks,
  type StepRecord,
} from "@/lib/campaign-plan-launch";
import type { BulkProjectsState } from "@/lib/types";

const plan = cleanPlan({
  title: "Tax Free Week 2026",
  startDate: "2026-07-20",
  endDate: "2026-08-10",
  currency: "USD",
  checklist: [{ id: "chk1", text: "Confirm the landing page is live" }],
  campaigns: [
    {
      id: "g1",
      platform: "google",
      type: "search",
      name: "Garage_TaxFreeWeek_MA_Search",
      budget: 50,
      budgetPeriod: "daily",
      bidding: "Maximize conversions",
      locations: "Massachusetts",
      finalUrl: "https://example.com/doors",
      negatives: ['"free"', "-diy"],
      assets: [
        { kind: "sitelink", text: "Garage doors" },
        { kind: "sitelink", text: "Openers" },
        { kind: "callout", text: "Tax free" },
      ],
      groups: [
        {
          id: "ag1",
          name: "Garage doors",
          keywords: ["[garage doors]", "+garage +door installation", "-free estimate"],
          negatives: ['"repair"'],
          ads: [
            {
              id: "ad1",
              paths: ["doors", "tax-free"],
              fields: {
                headlines: ["Tax Free Garage Doors", "Save This Week", "+20% Off Openers"],
                descriptions: ["Shop tax free this week.", "Book a free quote."],
              },
            },
            { id: "ad2", fields: { headlines: ["Only one"] } },
          ],
        },
      ],
    },
    {
      id: "b1",
      platform: "google",
      type: "search",
      name: "Brand_Search",
      existing: true,
      budget: 20,
      budgetPeriod: "daily",
      budgetNote: "Set it back to $10",
      groups: [{ id: "ag2", name: "Tax free week", keywords: ["[brand tax free]"] }],
    },
    {
      id: "m1",
      platform: "meta",
      type: "leads",
      name: "Holiday_ItsTime_2026",
      startPaused: true,
      endDate: "2026-08-05",
      finalUrl: "https://example.com/holiday?ref=fb&utm_source=old#top",
      groups: [{ id: "as1", name: "Homeowners MA", ads: [{ id: "ma1", name: "Video A" }, { id: "ma2", name: "Video A" }] }],
    },
    {
      id: "l1",
      platform: "linkedin",
      type: "website_visits",
      name: "LI_Builders",
      groups: [{ id: "lg1", name: "Builders", ads: [{ id: "la1", name: "Single image" }] }],
    },
    { id: "p1", platform: "google", type: "pmax", name: "PMax_Doors", budget: 760, budgetPeriod: "monthly" },
  ],
});

describe("launch steps", () => {
  it("lists the Editor file, each campaign's steps and the plan's checklist, in the plan's order", () => {
    expect(planSteps(plan).map((s) => s.key)).toEqual([
      "editor",
      "setup:g1",
      "on:g1",
      "off:g1",
      "setup:b1",
      "on:b1",
      "off:b1",
      "setup:m1",
      "links:m1",
      "on:m1",
      "off:m1",
      "setup:l1",
      "links:l1",
      "off:l1",
      "setup:p1",
      "off:p1",
      "check:chk1",
    ]);
  });

  it("dates turning a campaign on to its first day and pausing it to the day after its last", () => {
    const steps = new Map(planSteps(plan).map((s) => [s.key, s]));
    expect(steps.get("on:g1")).toMatchObject({ text: "Turn on Garage_TaxFreeWeek_MA_Search", date: "2026-07-20" });
    expect(steps.get("off:g1")).toMatchObject({ text: "Pause Garage_TaxFreeWeek_MA_Search", date: "2026-08-11" });
    expect(steps.get("off:m1")?.date).toBe("2026-08-06");
    expect(steps.get("on:m1")?.details).toEqual(["It's set up paused."]);
    expect(steps.get("setup:g1")?.date).toBeNull();
  });

  it("tells the team to undo the plan's changes to a campaign already running", () => {
    const steps = new Map(planSteps(plan).map((s) => [s.key, s]));
    expect(steps.get("setup:b1")?.text).toBe("Add the plan's ad group to Brand_Search");
    expect(steps.get("on:b1")).toMatchObject({ text: "Start the plan's changes to Brand_Search", date: "2026-07-20" });
    expect(steps.get("on:b1")?.details).toEqual(["Turn on the plan's ad group.", "Set its budget to $20 a day."]);
    expect(steps.get("off:b1")?.text).toBe("End the plan's changes to Brand_Search");
    expect(steps.get("off:b1")?.details).toContain("Budget note: Set it back to $10");
  });

  it("says what the Editor file leaves to the person setting a Search campaign up", () => {
    const setup = planSteps(plan).find((s) => s.key === "setup:g1");
    expect(setup?.text).toBe("Set up Garage_TaxFreeWeek_MA_Search in Google Ads");
    expect(setup?.details).toEqual([
      "Create in Google Ads on this tab makes it, paused, with its settings, assets, ad groups, keywords and ads (or import the Editor file).",
      "Before you turn it on, set its conversion goals. With the Editor file, also set people in its locations and answer Google's EU political ads question in Editor.",
      "Dates: Jul 20 to Aug 10, 2026",
      "Budget: $50 a day",
      "Bidding: Maximize conversions",
      "Locations: Massachusetts",
      "Assets: 2 sitelinks, 1 callout",
    ]);
    expect(planSteps(plan).find((s) => s.key === "setup:m1")?.text).toBe("Set up Holiday_ItsTime_2026 in Meta");
  });

  it("points to the tagged links, or says why an ad has none yet", () => {
    const steps = new Map(planSteps(plan).map((s) => [s.key, s]));
    expect(steps.get("links:m1")).toMatchObject({ text: "Put the tagged links on the ads in Holiday_ItsTime_2026", details: ["2 tagged links under Tagged links below."] });
    expect(steps.get("links:l1")?.details).toEqual(["Its ad can't have a tagged link yet: see why under Tagged links below."]);
  });

  it("names a campaign without a name by its type", () => {
    expect(campaignName({ name: " ", platform: "meta", type: "leads" })).toBe("the Leads campaign without a name");
  });

  it("only turns on a campaign that won't start by itself", () => {
    const keys = planSteps(plan).map((s) => s.key);
    expect(keys).not.toContain("on:l1");
    expect(keys).not.toContain("on:p1");
    const paused = cleanPlan({ ...plan, campaigns: [{ ...plan.campaigns[4], startPaused: true }] });
    expect(planSteps(paused).map((s) => s.key)).toContain("on:p1");
  });

  it("leaves out reminders a campaign has no date for", () => {
    const undated = cleanPlan({ ...plan, startDate: null, endDate: null });
    const steps = planSteps(undated);
    expect(steps.find((s) => s.key === "on:g1")?.date).toBeNull();
    expect(steps.some((s) => s.key === "off:g1")).toBe(false);
    expect(steps.find((s) => s.key === "off:m1")?.date).toBe("2026-08-06");
  });
});

describe("step keys and fields", () => {
  it("accepts the app's keys and the team's own", () => {
    for (const key of ["editor", "check:chk1", "setup:g1", "links:m1", "on:g1", "off:g1", ownKey()]) expect(isStepKey(key)).toBe(true);
    for (const key of ["", "own:xyz", "setup:", "setup:a b", "nope:g1", "editor:1", `setup:${"a".repeat(33)}`]) expect(isStepKey(key)).toBe(false);
  });

  it("cleans what people type", () => {
    expect(cleanStepText("  Call the client \n back  ")).toBe("Call the client back");
    expect(cleanStepText("x".repeat(400))).toHaveLength(300);
    expect(cleanStepNote("Set the budget\nback to $20")).toBe("Set the budget\nback to $20");
    expect(cleanStepDate("2026-08-11")).toBe("2026-08-11");
    expect(cleanStepDate("2026-02-30")).toBeNull();
    expect(cleanStepDate("1999-01-01")).toBeNull();
    expect(cleanStepDate(5)).toBeNull();
  });
});

const record = (key: string, over: Partial<StepRecord> = {}): StepRecord => ({
  key,
  text: null,
  date: null,
  note: "",
  doneAt: null,
  doneBy: null,
  createdBy: null,
  createdAt: "2026-07-01T00:00:00Z",
  updatedAt: "2026-07-01T00:00:00Z",
  ...over,
});

describe("the Launch tab", () => {
  const records = [
    record("setup:g1", { doneAt: "2026-07-18T15:00:00Z", doneBy: "sam@example.com", note: "Imported" }),
    record("setup:gone", { doneAt: "2026-07-18T15:00:00Z" }),
    record("own:aaaaaaaaaaaa", { text: "Call the client", date: "2026-07-21", createdBy: "sam@example.com", createdAt: "2026-07-02T00:00:00Z" }),
    record("own:bbbbbbbbbbbb", { text: "Send the recap", createdAt: "2026-07-01T00:00:00Z" }),
    record("own:cccccccccccc"),
  ];
  const items = launchItems(plan, records);

  it("puts what's saved on the plan's steps, then the team's own, oldest first", () => {
    expect(items.find((i) => i.key === "setup:g1")).toMatchObject({ doneBy: "sam@example.com", note: "Imported", own: false });
    expect(items.some((i) => i.key === "setup:gone")).toBe(false);
    expect(items.slice(-2).map((i) => i.text)).toEqual(["Send the recap", "Call the client"]);
    expect(items.at(-1)).toMatchObject({ own: true, kind: "own", date: "2026-07-21", addedBy: "sam@example.com" });
    expect(launchProgress(items)).toEqual({ done: 1, total: items.length });
  });

  it("splits the dated reminders, by day, from the other steps", () => {
    const { reminders, steps } = splitLaunch(items);
    expect(reminders.map((r) => r.key).slice(0, 3)).toEqual(["on:g1", "on:b1", "on:m1"]);
    expect(reminders.at(-1)?.key).toBe("off:p1");
    expect(reminders.some((r) => r.key === "own:aaaaaaaaaaaa")).toBe(true);
    expect(steps.every((s) => !s.date)).toBe(true);
    expect(steps[0].key).toBe("editor");
  });

  it("says when a reminder is due", () => {
    expect(reminderState({ date: "2026-07-20", doneAt: null }, "2026-07-20")).toBe("today");
    expect(reminderState({ date: "2026-07-19", doneAt: null }, "2026-07-20")).toBe("late");
    expect(reminderState({ date: "2026-07-21", doneAt: null }, "2026-07-20")).toBe("soon");
    expect(reminderState({ date: "2026-07-19", doneAt: "2026-07-19T10:00:00Z" }, "2026-07-20")).toBe("done");
    expect(whenText("2026-07-20", "2026-07-20")).toBe("Today");
    expect(whenText("2026-07-21", "2026-07-20")).toBe("Tomorrow");
    expect(whenText("2026-07-25", "2026-07-20")).toBe("In 5 days");
    expect(whenText("2026-07-19", "2026-07-20")).toBe("1 day late");
    expect(whenText("2026-07-10", "2026-07-20")).toBe("10 days late");
  });

  it("counts the reminders due on the tab, however late, while the plan is approved or live", () => {
    expect(remindersDue(items, "approved", "2026-07-21")).toBe(4);
    expect(remindersDue(items, "live", "2026-07-19")).toBe(0);
    expect(remindersDue(items, "live", "2026-09-30")).toBe(9);
    expect(remindersDue(items, "draft", "2026-07-21")).toBe(0);
    expect(remindersDue(items, "ended", "2026-07-21")).toBe(0);
    const ticked = launchItems(plan, [...records, record("on:g1", { doneAt: "2026-07-20T09:00:00Z" })]);
    expect(remindersDue(ticked, "live", "2026-07-21")).toBe(3);
  });
});

describe("reminders for the sidebar and the daily email", () => {
  it("keeps the dated steps beside the plan", () => {
    const entries = planReminders(plan);
    expect(entries[0]).toEqual({ key: "on:g1", date: "2026-07-20", text: "Turn on Garage_TaxFreeWeek_MA_Search" });
    expect(entries.every((e) => e.date)).toBe(true);
    expect(cleanReminders(entries)).toEqual(entries);
    expect(cleanReminders(null)).toBeNull();
    expect(cleanReminders([{ key: "bad key", date: "2026-07-20", text: "x" }, { key: "on:g1", date: "soon", text: "x" }, 5])).toEqual([]);
  });

  it("lists the ones due, up to a week late, that nobody ticked", () => {
    const entries = planReminders(plan);
    const due = dueReminders(entries, new Set(["on:b1"]), "2026-07-25");
    expect(due.map((d) => [d.key, d.late])).toEqual([
      ["on:g1", 5],
      ["on:m1", 5],
    ]);
    expect(dueReminders(entries, new Set(), "2026-07-28").map((d) => d.key)).toEqual([]);
    expect(dueReminders(entries, new Set(), "2026-08-06").map((d) => d.key)).toEqual(["off:m1"]);
    expect(dueReminders(entries, new Set(), "2026-08-11").map((d) => d.key)).toEqual(["off:m1", "off:b1", "off:g1", "off:l1", "off:p1"]);
  });

  it("adds the team's own dated steps and leaves out the ticked ones", () => {
    const own = [{ key: "own:0123456789ab", date: "2026-07-21", text: "Send the client the launch note" }];
    const due = planDue(planReminders(plan), { done: new Set(["on:g1", "on:m1"]), own }, "2026-07-21");
    expect(due.map((d) => d.key)).toEqual(["on:b1", "own:0123456789ab"]);
    expect(planDue(planReminders(plan), undefined, "2026-07-19")).toEqual([]);
  });

  it("counts by the browser's date when it's within a day of UTC's", () => {
    expect(reminderToday("2026-07-20", "2026-07-21")).toBe("2026-07-20");
    expect(reminderToday("2026-07-22", "2026-07-21")).toBe("2026-07-22");
    expect(reminderToday("2026-07-18", "2026-07-21")).toBe("2026-07-21");
    expect(reminderToday("soon", "2026-07-21")).toBe("2026-07-21");
    expect(reminderToday(null, "2026-07-21")).toBe("2026-07-21");
  });
});

describe("the Google Ads Editor file", () => {
  it("builds only the new Search campaigns", () => {
    expect(editorCampaigns(plan).map((c) => c.id)).toEqual(["g1"]);
  });

  it("works out a budget a day", () => {
    const [g1, , , , p1] = plan.campaigns;
    expect(dailyBudget(g1, plan)).toBe(50);
    expect(dailyBudget(p1, plan)).toBe(25);
    expect(dailyBudget({ ...g1, budget: 1100, budgetPeriod: "total" }, plan)).toBe(50);
    expect(dailyBudget({ ...g1, budget: 1100, budgetPeriod: "total" }, { startDate: "2026-07-20", endDate: null })).toBeNull();
    expect(dailyBudget({ ...g1, budget: null }, plan)).toBeNull();
  });

  const file = editorFile(plan, "2026-07-01");
  const cell = (i: number, col: string) => file.rows[i][col];

  it("writes the campaign paused, its negatives, ad groups, keywords and ads", () => {
    expect(file).toMatchObject({ campaigns: 1, groups: 1, keywords: 2, negatives: 3, ads: 1 });
    expect(file.rows).toHaveLength(9);
    expect(file.rows[0]).toMatchObject({
      Campaign: "Garage_TaxFreeWeek_MA_Search",
      "Campaign type": "Search",
      "Campaign status": "Paused",
      Networks: "Google Search",
      Budget: "50",
      "Bid strategy type": "Maximize conversions",
      "Maximum CPC bid limit": "",
      "Language targeting": "en",
      "Start date": "2026-07-20",
      "End date": "2026-08-10",
    });
    expect([cell(1, "Callout text"), cell(1, "Ad group")]).toEqual(["Tax free", ""]);
    expect([cell(2, "Keyword"), cell(2, "Criterion Type"), cell(2, "Ad group")]).toEqual(["free", "Campaign Negative Phrase", ""]);
    expect([cell(3, "Keyword"), cell(3, "Criterion Type")]).toEqual(["diy", "Campaign Negative Broad"]);
    expect([cell(4, "Ad group"), cell(4, "Ad group status")]).toEqual(["Garage doors", "Enabled"]);
    expect([cell(5, "Keyword"), cell(5, "Criterion Type"), cell(5, "Status")]).toEqual(["garage doors", "Exact", "Enabled"]);
    expect([cell(6, "Keyword"), cell(6, "Criterion Type")]).toEqual(["garage door installation", "Broad"]);
    expect([cell(7, "Keyword"), cell(7, "Criterion Type")]).toEqual(["repair", "Negative Phrase"]);
    expect(file.rows[8]).toMatchObject({
      "Ad type": "Responsive search ad",
      "Headline 1": "Tax Free Garage Doors",
      "Headline 3": "+20% Off Openers",
      "Headline 4": "",
      "Description 2": "Book a free quote.",
      "Path 1": "doors",
      "Path 2": "tax-free",
      "Final URL": "https://example.com/doors",
      Status: "Enabled",
    });
  });

  it("says what it leaves out", () => {
    expect(file.notes).toEqual([
      "Brand_Search is already running, so the file leaves it out: add its new ad groups by hand.",
      'Garage_TaxFreeWeek_MA_Search\'s locations ("Massachusetts") aren\'t only countries, so the file leaves them out: set them in Editor before it runs, or it can show anywhere.',
      'Sitelink "Garage doors" in Garage_TaxFreeWeek_MA_Search has no link, so the file leaves it out: add one.',
      'Sitelink "Openers" in Garage_TaxFreeWeek_MA_Search has no link, so the file leaves it out: add one.',
      '"-free estimate" in Garage_TaxFreeWeek_MA_Search > Garage doors starts with "-", so it\'s left out: move it to the negative keywords.',
      "Ad 2 in Garage_TaxFreeWeek_MA_Search > Garage doors is left out: it needs 2 more headlines and 2 descriptions.",
    ]);
    expect(file.rows.at(-1)?.Campaign).toBe("Garage_TaxFreeWeek_MA_Search");
    const [g1] = plan.campaigns;
    const short = cleanPlan({
      ...plan,
      campaigns: [
        {
          ...g1,
          finalUrl: "",
          groups: [{ ...g1.groups[0], keywords: [], negatives: [], ads: [{ id: "ad3", name: "Short RSA", fields: { headlines: ["One", "Two"], descriptions: ["Only one."] } }] }],
        },
      ],
    });
    // The campaign's own notes (locations, sitelinks) come first.
    expect(editorFile(short, "2026-07-01").notes.slice(3)).toEqual([
      "Short RSA in Garage_TaxFreeWeek_MA_Search > Garage doors is left out: it needs 1 more headline, 1 more description and a final URL.",
    ]);
  });

  it("leaves out dates that have passed", () => {
    const late = editorFile(plan, "2026-07-25");
    expect(late.rows[0]["Start date"]).toBe("");
    expect(late.rows[0]["End date"]).toBe("2026-08-10");
    expect(late.notes).toContain("Garage_TaxFreeWeek_MA_Search's start date (Jul 20, 2026) has passed, so the file leaves it out: it starts when it's turned on.");
    const over = editorFile(plan, "2026-09-01");
    expect(over.rows[0]["End date"]).toBe("");
  });

  it("is tab-separated text with each cell as written", () => {
    const text = editorText(file);
    const lines = text.split("\r\n");
    expect(lines[0].split("\t").slice(0, 5)).toEqual(["Campaign", "Campaign type", "Campaign status", "Networks", "Budget"]);
    expect(lines).toHaveLength(10);
    expect(lines[9]).toContain("\t+20% Off Openers\t");
    expect(toCsv([{ a: "+1" }])).toBe("a\n'+1");
    expect(Array.from(utf16Le("Ab"))).toEqual([0xff, 0xfe, 0x41, 0x00, 0x62, 0x00]);
    expect(editorFileName("Tax Free Week 2026")).toBe("tax-free-week-2026-google-ads-editor.csv");
    expect(editorFileName("")).toBe("campaign-plan-google-ads-editor.csv");
  });

  it("writes a whole campaign: settings, countries, assets and pins", () => {
    const full = cleanPlan({
      title: "Search Q1",
      startDate: "2026-12-21",
      endDate: "2027-03-21",
      currency: "USD",
      campaigns: [
        {
          id: "s1",
          platform: "google",
          type: "search",
          name: "Dashboard_US_Search",
          budget: 20,
          budgetPeriod: "daily",
          bidding: "Maximize clicks with a $4.00 maximum CPC for the first 3 weeks, then Maximize conversions.",
          locations: "United States (presence only)",
          finalUrl: "https://example.com/lp",
          assets: [
            { kind: "sitelink", text: "Pricing", detail: "Plans from $50 a month\nAfter your free trial", url: "https://example.com/pricing" },
            { kind: "sitelink", text: "Demo", detail: "Just one line", url: "https://example.com/demo" },
            { kind: "callout", text: "No Credit Card Needed" },
            { kind: "snippet", text: "service catalog", detail: "GA4 Dashboard, Donations, Google Ads" },
            { kind: "snippet", text: "Features", detail: "One, Two, Three" },
            { kind: "promotion", text: "Black Friday" },
          ],
          groups: [
            {
              id: "sg1",
              name: "Dashboards",
              keywords: ['"nonprofit dashboard"'],
              ads: [
                {
                  id: "sa1",
                  notes: "Pin: headline 2 to position 1. Pin description 4 to position 2.",
                  fields: { headlines: ["One", "Two", "Three"], descriptions: ["Desc one.", "Desc two."] },
                },
              ],
            },
          ],
        },
      ],
    });
    const out = editorFile(full, "2026-12-17", { language: null });
    expect(out).toMatchObject({ campaigns: 1, locations: 1, sitelinks: 1, callouts: 1, snippets: 1, pins: 1, ads: 1 });
    expect(out.rows[0]).toMatchObject({
      Networks: "Google Search",
      Budget: "20",
      "Bid strategy type": "Maximize clicks",
      "Maximum CPC bid limit": "4",
      "Language targeting": "",
      "Start date": "2026-12-21",
      "End date": "2027-03-21",
    });
    expect(out.rows[1]).toMatchObject({ Campaign: "Dashboard_US_Search", Location: "United States", "Location ID": "2840" });
    expect(out.rows[2]).toMatchObject({
      "Link text": "Pricing",
      "Description line 1": "Plans from $50 a month",
      "Description line 2": "After your free trial",
      "Final URL": "https://example.com/pricing",
    });
    expect(out.rows[3]["Callout text"]).toBe("No Credit Card Needed");
    expect(out.rows[4]).toMatchObject({ Header: "Service catalog", "Snippet Values": "GA4 Dashboard;Donations;Google Ads" });
    const ad = out.rows.at(-1) ?? {};
    // The pin on a description the ad doesn't have is left out.
    expect([ad["Headline 2 position"], ad["Headline 1 position"], ad["Description 2 position"]]).toEqual(["1", "", ""]);
    expect(out.notes).toEqual([
      "Dashboard_US_Search has no language in the file: set it in Editor.",
      'Sitelink "Demo" in Dashboard_US_Search needs 2 description lines or none, so the file leaves it out.',
      'Structured snippet "Features" in Dashboard_US_Search: "Features" isn\'t one of Google\'s snippet headers, so the file leaves it out: pick one in Editor.',
      'Promotion "Black Friday" in Dashboard_US_Search: the file leaves promotions out, so add it in Editor.',
    ]);
  });

  it("skips a Search campaign without a name", () => {
    const unnamed = cleanPlan({ ...plan, campaigns: [{ ...plan.campaigns[0], name: "" }] });
    expect(editorFile(unnamed, "2026-07-01")).toMatchObject({ rows: [], notes: ["A Search campaign without a name is left out: name it first."] });
  });

  it("leaves out text a spreadsheet would run as a formula, and says so", () => {
    expect(["=1+1", "@SUM(A1)", "+20% off", "-diy", "Save = more"].map(formulaLike)).toEqual([true, true, false, false, false]);
    const risky = cleanPlan({
      ...plan,
      campaigns: [
        { id: "x1", platform: "google", type: "search", name: "=1+2", budget: 10, budgetPeriod: "daily" },
        {
          id: "x2",
          platform: "google",
          type: "search",
          name: "Doors_Search",
          budget: 10,
          budgetPeriod: "daily",
          finalUrl: "https://example.com/doors",
          negatives: ["=cmd", "@sum", "cheap"],
          assets: [{ kind: "callout", text: "=x" }],
          groups: [
            { id: "xg1", name: "=Group", keywords: ["[doors]"] },
            {
              id: "xg2",
              name: "Doors",
              keywords: ["=1+1", "[garage doors]"],
              negatives: ["@x"],
              ads: [
                {
                  id: "xa1",
                  name: "RSA",
                  paths: ["@p", "deals"],
                  fields: { headlines: ["=Bad", "One", "Two", "Three"], descriptions: ["@Bad", "Good one.", "Good two."] },
                },
                { id: "xa2", name: "RSA 2", finalUrl: "=HYPERLINK(1)", fields: { headlines: ["One", "Two", "Three"], descriptions: ["Good one.", "Good two."] } },
              ],
            },
          ],
        },
      ],
    });
    const out = editorFile(risky, "2026-07-01");
    const formula = (what: string, text: string, where: string, fix = "reword it") =>
      `${what} "${text}"${where ? ` in ${where}` : ""} starts with "${text[0]}", which a spreadsheet would run as a formula, so the file leaves it out: ${fix}.`;
    expect(out.notes).toEqual([
      formula("The campaign", "=1+2", "", "rename it"),
      "Doors_Search's bidding isn't one the file can set: set it in Editor.",
      "Doors_Search's locations aren't in the plan, so the file leaves them out: set them in Editor before it runs, or it can show anywhere.",
      'Callout "=x" in Doors_Search has text a spreadsheet would run as a formula, so the file leaves it out: reword it.',
      formula("The negative keyword", "=cmd", "Doors_Search"),
      formula("The negative keyword", "@sum", "Doors_Search"),
      formula("The ad group", "=Group", "Doors_Search", "rename it"),
      formula("The keyword", "=1+1", "Doors_Search > Doors"),
      formula("The negative keyword", "@x", "Doors_Search > Doors"),
      formula("A headline", "=Bad", "Doors_Search > Doors > RSA"),
      formula("A description", "@Bad", "Doors_Search > Doors > RSA"),
      formula("The path", "@p", "Doors_Search > Doors > RSA"),
      formula("The final URL", "=HYPERLINK(1)", "Doors_Search > Doors > RSA 2"),
      "RSA 2 in Doors_Search > Doors is left out: it needs a final URL.",
    ]);
    expect(out).toMatchObject({ campaigns: 1, groups: 1, keywords: 1, negatives: 1, ads: 1 });
    // No cell of the file starts with "=" or "@".
    expect(out.rows.flatMap((r) => Object.values(r)).filter(formulaLike)).toEqual([]);
    expect(out.rows.at(-1)).toMatchObject({ "Headline 1": "One", "Headline 3": "Three", "Headline 4": "", "Description 1": "Good one.", "Path 1": "", "Path 2": "deals" });
  });
});

describe("tagged links", () => {
  const links = taggedLinks(plan);

  it("tags each Meta and LinkedIn ad for GA4", () => {
    expect(links.map((l) => [l.source, l.medium, l.campaign, l.content])).toEqual([
      ["facebook", "paid_social", "Holiday_ItsTime_2026", "homeowners_ma_video_a"],
      ["facebook", "paid_social", "Holiday_ItsTime_2026", "homeowners_ma_video_a_2"],
      ["linkedin", "paid_social", "LI_Builders", "builders_single_image"],
    ]);
    expect(links[0].baseUrl).toBe("https://example.com/holiday?ref=fb#top");
    expect(links[0].url).toBe(
      "https://example.com/holiday?ref=fb&utm_source=facebook&utm_medium=paid_social&utm_campaign=Holiday_ItsTime_2026&utm_content=homeowners_ma_video_a#top"
    );
  });

  it("says why an ad has no link yet", () => {
    expect(links[2]).toMatchObject({ url: null, problem: "It has no final URL." });
    const unnamed = taggedLinks(cleanPlan({ ...plan, campaigns: [{ ...plan.campaigns[2], name: "" }] }));
    expect(unnamed[0].problem).toBe("Its campaign has no name.");
  });

  it("makes a utm_content from words", () => {
    expect(contentSlug("Café Owners: Video #1!")).toBe("cafe_owners_video_1");
    expect(contentSlug("___")).toBe("");
    expect(contentSlug("a".repeat(90))).toHaveLength(80);
  });

  it("saves them to the plan's own Bulk Builder project", () => {
    const rows = linkRows(links, ["r1", "r2", "r3"], "2026-07-15T12:00:00Z");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "r1", source: "facebook", medium: "paid_social", content: "homeowners_ma_video_a", builtAt: "2026-07-15T12:00:00Z" });
    const project = { id: planProjectId("abc"), name: planProjectName(plan.title) };
    expect(project).toEqual({ id: "plan-abc", name: "Tax Free Week 2026" });
    const empty: BulkProjectsState = { projects: [{ id: "p", name: "Main", rows: [] }], activeProjectId: "p" };
    const once = withPlanLinks(empty, project, rows, 5);
    expect(once.projects.map((p) => p.id)).toEqual(["p", "plan-abc"]);
    expect(once.activeProjectId).toBe("plan-abc");
    expect(withPlanLinks(once, project, rows, 5)).toBe(once);
    const more = linkRows(taggedLinks(cleanPlan({ ...plan, campaigns: [{ ...plan.campaigns[3], finalUrl: "https://example.com/b" }] })), ["r4"], "now");
    expect(newLinkRows(once, project.id, more)).toHaveLength(1);
    expect(withPlanLinks(once, project, more, 5).projects[1].rows).toHaveLength(3);
    const full: BulkProjectsState = { projects: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, name: `P${n}`, rows: [] })), activeProjectId: "p1" };
    expect(withPlanLinks(full, project, rows, 5)).toBe(full);
    expect(planProjectName("  ")).toBe("Campaign plan");
  });

  it("says how the save went from the team's copy it saved to", () => {
    const rows = linkRows(links, ["r1", "r2", "r3"], "2026-07-15T12:00:00Z");
    const urls = rows.map((r) => r.generatedUrl);
    const project = { id: planProjectId("abc"), name: planProjectName(plan.title) };
    // This browser had 4 projects, so the click went ahead.
    const four: BulkProjectsState = { projects: [1, 2, 3, 4].map((n) => ({ id: `p${n}`, name: `P${n}`, rows: [] })), activeProjectId: "p1" };
    expect(savedPlanLinks(withPlanLinks(four, project, rows, 5), project.id, urls)).toBe(2);
    // Someone added a fifth since: the change applied to their copy adds nothing.
    const theirs: BulkProjectsState = { ...four, projects: [...four.projects, { id: "p5", name: "P5", rows: [] }] };
    expect(savedPlanLinks(withPlanLinks(theirs, project, rows, 5), project.id, urls)).toBeNull();
    // The project is one of the five: the links go into it.
    const withPlan: BulkProjectsState = { ...four, projects: [...four.projects, { id: project.id, name: project.name, rows: [rows[0]] }] };
    expect(savedPlanLinks(withPlanLinks(withPlan, project, rows, 5), project.id, urls)).toBe(2);
    expect(savedPlanLinks(withPlan, project.id, urls)).toBe(1);
    expect(savedPlanLinks(four, project.id, [])).toBeNull();
  });
});
