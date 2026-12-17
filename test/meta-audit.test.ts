import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adHasUtms,
  attributionText,
  auditTotals,
  metaAuditChecks,
  metaAuditCsv,
  parseAd,
  parseAdSet,
  parseCampaign,
  type MetaAuditAd,
  type MetaAuditAdSet,
  type MetaAuditSnapshot,
} from "@/lib/meta-audit";
import { readMetaAudit } from "@/lib/meta-audit-read";

afterEach(() => vi.unstubAllGlobals());

const adSet = (o: Partial<MetaAuditAdSet> & { id: string }): MetaAuditAdSet => ({
  name: `Set ${o.id}`,
  campaignId: "1",
  optimizationGoal: "LEAD_GENERATION",
  hasPixel: false,
  attribution: "7-day click, 1-day view",
  learning: "SUCCESS",
  autoPlacements: true,
  spend7d: 50,
  frequency7d: 1.8,
  ...o,
});
const ad = (o: Partial<MetaAuditAd> & { id: string }): MetaAuditAd => ({ name: `Ad ${o.id}`, adSetId: "10", campaignId: "1", status: "ACTIVE", hasUtms: true, ...o });

const good: MetaAuditSnapshot = {
  campaigns: [{ id: "1", name: "Leads_Spring_MA", objective: "OUTCOME_LEADS", specialAdCategories: [], stopTime: null }],
  adSets: [adSet({ id: "10" })],
  ads: [ad({ id: "100" }), ad({ id: "101" }), ad({ id: "102" })],
};

const result = (s: MetaAuditSnapshot, id: string, sector?: string) => metaAuditChecks(s, { sector }).find((c) => c.id === id)!;

describe("parsing Meta's answers", () => {
  it("reads campaigns, ad sets and ads", () => {
    expect(parseCampaign({ id: "1", name: "A", special_ad_categories: ["NONE"], stop_time: "2027-01-01T00:00:00-0500" })).toMatchObject({
      specialAdCategories: [],
      stopTime: "2027-01-01T00:00:00-0500",
    });
    expect(parseCampaign({ id: "x" })).toBeNull();
    const s = parseAdSet(
      {
        id: "10",
        campaign_id: "1",
        optimization_goal: "OFFSITE_CONVERSIONS",
        promoted_object: { pixel_id: "999" },
        attribution_spec: [{ event_type: "VIEW_THROUGH", window_days: 1 }, { event_type: "CLICK_THROUGH", window_days: 7 }],
        learning_stage_info: { status: "FAIL" },
        targeting: { publisher_platforms: ["facebook"] },
      },
      new Map([["10", { spend: 12, frequency: 5.2 }]])
    );
    expect(s).toMatchObject({ hasPixel: true, attribution: "7-day click, 1-day view", learning: "FAIL", autoPlacements: false, spend7d: 12, frequency7d: 5.2 });
    expect(parseAd({ id: "100", adset_id: "10", campaign_id: "1", effective_status: "DISAPPROVED", creative: { url_tags: "utm_source=facebook&utm_medium=paid" } })).toMatchObject({
      status: "DISAPPROVED",
      hasUtms: true,
    });
    expect(attributionText([])).toBeNull();
  });

  it("finds UTMs in the URL parameters or the link", () => {
    expect(adHasUtms({ object_story_spec: { link_data: { link: "https://x.com/?utm_campaign=spring" } } })).toBe(true);
    expect(adHasUtms({ asset_feed_spec: { link_urls: [{ website_url: "https://x.com/?utm_source=fb" }] } })).toBe(true);
    expect(adHasUtms({ url_tags: "ref=meta" })).toBe(false);
    expect(adHasUtms(null)).toBe(false);
  });
});

describe("metaAuditChecks", () => {
  it("passes a tidy account", () => {
    const checks = metaAuditChecks(good);
    expect(checks.filter((c) => c.result === "fail" || c.result === "review")).toEqual([]);
    expect(result(good, "pixel").result).toBe("na");
    expect(auditTotals(checks).fail).toBe(0);
  });

  it("fails missing UTMs, missing pixels, odd names and disapproved ads", () => {
    const s: MetaAuditSnapshot = {
      campaigns: [{ id: "1", name: "Spring leads", objective: null, specialAdCategories: [], stopTime: null }],
      adSets: [adSet({ id: "10", optimizationGoal: "OFFSITE_CONVERSIONS" })],
      ads: [ad({ id: "100", hasUtms: false }), ad({ id: "101", status: "DISAPPROVED" }), ad({ id: "102" })],
    };
    expect(result(s, "utms")).toMatchObject({ result: "fail", value: "1 of 2 ads without", items: ["Ad 100 (Set 10)"] });
    expect(result(s, "pixel").result).toBe("fail");
    expect(result(s, "naming").result).toBe("fail");
    expect(result(s, "approval")).toMatchObject({ result: "fail", items: ["Ad 101: disapproved"] });
    // The disapproved ad doesn't run, so the set has 2.
    expect(result(s, "ads_per_set")).toMatchObject({ result: "review", items: ["Set 10: 2 ads"] });
  });

  it("asks for a review of learning limited, frequency, idle sets and settings", () => {
    const s: MetaAuditSnapshot = {
      campaigns: [{ id: "1", name: "A_B", objective: null, specialAdCategories: [], stopTime: "2027-02-01T00:00:00Z" }],
      adSets: [adSet({ id: "10", learning: "FAIL", frequency7d: 6.4, spend7d: 0, attribution: "1-day click", autoPlacements: false })],
      ads: [ad({ id: "1" }), ad({ id: "2" }), ad({ id: "3" })],
    };
    for (const id of ["learning", "frequency", "spending", "attribution", "placements", "end_date"]) expect(result(s, id).result).toBe("review");
    expect(result(s, "frequency").items).toEqual(["Set 10: 6.4"]);
    expect(result(s, "end_date").items).toEqual(["A_B: ends 2027-02-01"]);
  });

  it("reviews special ad categories only for sectors that usually need one", () => {
    expect(result(good, "special_category").result).toBe("na");
    expect(result(good, "special_category", "real_estate").result).toBe("review");
    const set = { ...good, campaigns: [{ ...good.campaigns[0], specialAdCategories: ["HOUSING"] }] };
    expect(result(set, "special_category", "real_estate")).toMatchObject({ result: "pass", value: "1 campaign set" });
  });

  it("says N/A with nothing running and exports a CSV", () => {
    const empty = { campaigns: [], adSets: [], ads: [] };
    expect(metaAuditChecks(empty).every((c) => c.result === "na")).toBe(true);
    expect(metaAuditCsv(metaAuditChecks(good))[0]).toMatchObject({ Group: "Tracking and UTMs", Check: "UTMs on every ad", Result: "Pass" });
  });
});

describe("reading the audit from Meta", () => {
  it("only sends GET requests and asks for active items", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        expect(init.method).toBe("GET");
        urls.push(new URL(url));
        return new Response(JSON.stringify({ data: [] }));
      })
    );
    expect(await readMetaAudit("555", "T", "S")).toEqual({ campaigns: [], adSets: [], ads: [] });
    expect(urls.map((u) => u.pathname.split("/").slice(2).join("/")).sort()).toEqual(["act_555/ads", "act_555/adsets", "act_555/campaigns", "act_555/insights"]);
    expect(urls.find((u) => u.pathname.endsWith("/campaigns"))!.searchParams.get("effective_status")).toBe('["ACTIVE"]');
  });
});
