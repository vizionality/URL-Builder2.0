import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWhereWho, segmentLabel, sortSegments, whereWhoCsv } from "@/lib/meta-where-who";
import { breakdownKey, fetchBreakdownDaily, parseBreakdownRow } from "@/lib/meta-insights";

afterEach(() => vi.unstubAllGlobals());

const row = (kind: string, key: string, spend: number, leads: number, link_clicks = 10, purchases = 0) => ({
  kind,
  key,
  spend,
  impressions: 1000,
  link_clicks,
  leads,
  purchases,
  purchase_value: 0,
});

describe("labels", () => {
  it("names placements, ages and regions plainly", () => {
    expect(segmentLabel("placement", "facebook|feed")).toBe("Facebook Feed");
    expect(segmentLabel("placement", "instagram|instagram_reels")).toBe("Instagram Reels");
    expect(segmentLabel("placement", "audience_network|an_classic")).toBe("Audience Network Native, banner and interstitial");
    expect(segmentLabel("placement", "threads|some_new_spot")).toBe("Threads Some new spot");
    expect(segmentLabel("age_gender", "25-34|female")).toBe("25 to 34, women");
    expect(segmentLabel("age_gender", "65+|unknown")).toBe("65 and over, gender unknown");
    expect(segmentLabel("region", "California")).toBe("California");
  });
});

describe("buildWhereWho", () => {
  it("sums segments and flags spend without results against the usual cost", () => {
    const w = buildWhereWho([
      row("placement", "facebook|feed", 60, 6),
      row("placement", "facebook|feed", 40, 4),
      row("placement", "audience_network|an_classic", 25, 0, 40),
      row("placement", "instagram|story", 30, 1),
      row("placement", "messenger|messenger_inbox", 5, 0, 2),
      row("region", "Texas", 155, 11),
    ]);
    // Usual: 160 spend / 11 leads.
    expect(w.result).toBe("leads");
    expect(w.totals.spend).toBe(160);
    expect(w.totals.costPerResult).toBeCloseTo(160 / 11);
    const p = Object.fromEntries(w.segments.placement.map((s) => [s.key, s]));
    expect(p["facebook|feed"]).toMatchObject({ spend: 100, results: 10, flag: null, share: 100 / 160 });
    expect(p["audience_network|an_classic"].flag).toBe("no_results");
    expect(p["instagram|story"].flag).toBe("costly");
    // Under the usual cost per lead: not enough spend to say.
    expect(p["messenger|messenger_inbox"].flag).toBeNull();
    expect(w.segments.placement[0].key).toBe("facebook|feed");
  });

  it("uses purchases when there are more of them, and flags nothing without results", () => {
    expect(buildWhereWho([row("placement", "facebook|feed", 50, 1, 10, 4)]).result).toBe("purchases");
    const none = buildWhereWho([row("placement", "facebook|feed", 50, 0), row("placement", "instagram|feed", 50, 0)]);
    expect(none.totals.costPerResult).toBeNull();
    expect(none.segments.placement.every((s) => s.flag === null)).toBe(true);
    expect(buildWhereWho([{ ...row("placement", "x", 1, 0), kind: "bogus" }]).segments.placement).toEqual([]);
  });

  it("sorts with missing costs last and exports a CSV", () => {
    const w = buildWhereWho([row("placement", "facebook|feed", 50, 5), row("placement", "instagram|feed", 20, 0)]);
    expect(sortSegments(w.segments.placement, "costPerResult", "asc").map((s) => s.key)).toEqual(["facebook|feed", "instagram|feed"]);
    expect(sortSegments(w.segments.placement, "label", "asc")[0].label).toBe("Facebook Feed");
    const csv = whereWhoCsv(w, "USD");
    expect(csv[0]).toMatchObject({ Breakdown: "Placements", Segment: "Facebook Feed", Spend: "50.00", Leads: "5.00", "Cost per lead": "10.00" });
  });
});

describe("reading breakdowns from Meta", () => {
  it("keys segments and skips rows without one", () => {
    expect(breakdownKey("placement", { publisher_platform: "facebook", platform_position: "feed" })).toBe("facebook|feed");
    expect(breakdownKey("age_gender", { age: "18-24", gender: "male" })).toBe("18-24|male");
    expect(breakdownKey("region", { region: "New York" })).toBe("New York");
    expect(breakdownKey("region", {})).toBeNull();
    expect(parseBreakdownRow("region", { date_start: "2026-12-01", region: "Ohio", spend: "3", actions: [{ action_type: "lead", value: "1" }] })).toMatchObject({
      key: "Ohio",
      spend: 3,
      leads: 1,
    });
    expect(parseBreakdownRow("region", { region: "Ohio" })).toBeNull();
  });

  it("asks Meta with GET at the account level with the right breakdowns", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        expect(init.method).toBe("GET");
        urls.push(new URL(url));
        return new Response(JSON.stringify({ data: [{ date_start: "2026-12-01", publisher_platform: "instagram", platform_position: "feed", spend: "2" }] }));
      })
    );
    const rows = await fetchBreakdownDaily("555", "placement", "2026-12-01", "2026-12-01", "T", "S");
    expect(rows).toHaveLength(1);
    expect(urls[0].searchParams.get("level")).toBe("account");
    expect(urls[0].searchParams.get("breakdowns")).toBe("publisher_platform,platform_position");
  });
});
