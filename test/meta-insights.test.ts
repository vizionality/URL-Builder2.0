import { afterEach, describe, expect, it, vi } from "vitest";
import { dateChunks, fetchCampaignDaily, parseInsightRow, syncWindow } from "@/lib/meta-insights";
import { GRAPH_VERSION, appSecretProof } from "@/lib/meta-api";

afterEach(() => vi.unstubAllGlobals());

describe("insight rows", () => {
  it("reads a day's campaign results, counting each purchase and lead once", () => {
    const row = parseInsightRow({
      date_start: "2026-12-01",
      date_stop: "2026-12-01",
      campaign_id: "120200",
      campaign_name: " Spring leads ",
      objective: "OUTCOME_LEADS",
      spend: "12.34",
      impressions: "1000",
      reach: "800",
      clicks: "40",
      inline_link_clicks: "30",
      actions: [
        { action_type: "lead", value: "3" },
        { action_type: "offsite_conversion.fb_pixel_lead", value: "2" },
        { action_type: "omni_purchase", value: "2" },
        { action_type: "purchase", value: "2" },
        { action_type: "link_click", value: "30" },
        { action_type: "bad type!", value: "9" },
      ],
      action_values: [{ action_type: "omni_purchase", value: "99.5" }],
    });
    expect(row).toMatchObject({
      date: "2026-12-01",
      campaignId: "120200",
      campaignName: "Spring leads",
      objective: "OUTCOME_LEADS",
      spend: 12.34,
      impressions: 1000,
      reach: 800,
      clicks: 40,
      linkClicks: 30,
      leads: 3,
      purchases: 2,
      purchaseValue: 99.5,
    });
    expect(row?.actions).not.toHaveProperty("bad type!");
    expect(row?.actions.link_click).toBe(30);
  });

  it("skips rows without a date or campaign and treats bad numbers as 0", () => {
    expect(parseInsightRow({ campaign_id: "1" })).toBeNull();
    expect(parseInsightRow({ date_start: "2026-12-01", campaign_id: "x" })).toBeNull();
    expect(parseInsightRow({ date_start: "2026-12-01", campaign_id: "5", spend: "-3", clicks: "abc" })).toMatchObject({
      spend: 0,
      clicks: 0,
      campaignName: "Campaign 5",
      leads: 0,
    });
  });
});

describe("date ranges", () => {
  it("splits a range into 30-day pieces", () => {
    expect(dateChunks("2026-01-01", "2026-03-01")).toEqual([
      { since: "2026-01-01", until: "2026-01-30" },
      { since: "2026-01-31", until: "2026-03-01" },
    ]);
    expect(dateChunks("2026-01-01", "2026-01-01")).toEqual([{ since: "2026-01-01", until: "2026-01-01" }]);
  });

  it("reads 90 days first, 30 once a week, else 7", () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    expect(syncWindow("2026-12-16", null, now)).toEqual({ since: "2026-09-18", until: "2026-12-16", full: true });
    expect(syncWindow("2026-12-16", { synced_at: "2026-12-15T10:30:00Z", full_synced_at: "2026-12-12T10:30:00Z" }, now)).toEqual({
      since: "2026-12-10",
      until: "2026-12-16",
      full: false,
    });
    expect(syncWindow("2026-12-16", { synced_at: "2026-12-15T10:30:00Z", full_synced_at: "2026-12-01T10:30:00Z" }, now)).toEqual({
      since: "2026-11-17",
      until: "2026-12-16",
      full: true,
    });
  });
});

describe("reading insights from Meta", () => {
  it("asks for daily campaign rows with GET and appsecret_proof, paging through", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        expect(init.method).toBe("GET");
        const u = new URL(url);
        urls.push(u);
        const second = u.searchParams.get("after") === "NEXT";
        return new Response(
          JSON.stringify({
            data: [{ date_start: second ? "2026-12-02" : "2026-12-01", campaign_id: "7", campaign_name: "C", spend: "1" }],
            paging: second ? {} : { cursors: { after: "NEXT" }, next: "https://graph.facebook.com/next" },
          })
        );
      })
    );
    const rows = await fetchCampaignDaily("555", "2026-12-01", "2026-12-02", "TOK", "SEC");
    expect(rows.map((r) => r.date)).toEqual(["2026-12-01", "2026-12-02"]);
    expect(urls[0].pathname).toBe(`/${GRAPH_VERSION}/act_555/insights`);
    expect(urls[0].searchParams.get("level")).toBe("campaign");
    expect(urls[0].searchParams.get("time_increment")).toBe("1");
    expect(JSON.parse(urls[0].searchParams.get("time_range") ?? "{}")).toEqual({ since: "2026-12-01", until: "2026-12-02" });
    expect(urls[0].searchParams.get("appsecret_proof")).toBe(appSecretProof("TOK", "SEC"));
  });
});
