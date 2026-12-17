import { describe, expect, it } from "vitest";
import { META_SYSTEM_PROMPT, metaExplainText, metaPrompt, metaSuggestions, type MetaExplainInput } from "@/lib/meta-explain";
import { EMPTY_META, type MetaCampaign } from "@/lib/meta-report";
import { buildWhereWho } from "@/lib/meta-where-who";

const camp = (id: string, name: string, o: Partial<MetaCampaign>): MetaCampaign => ({ adAccountId: "9", campaignId: id, name, objective: "OUTCOME_LEADS", ...EMPTY_META, ...o });
const seg = (kind: string, key: string, spend: number, leads: number) => ({ kind, key, spend, impressions: 100, link_clicks: 20, leads, purchases: 0, purchase_value: 0 });

const input = (): MetaExplainInput => ({
  client: "Hearthside <Doors>",
  accounts: 1,
  currency: "USD",
  metric: "leads",
  period: { start: "2026-12-01", end: "2026-12-07" },
  before: { start: "2026-11-24", end: "2026-11-30" },
  totals: { now: { ...EMPTY_META, spend: 700, impressions: 50000, linkClicks: 900, leads: 20 }, before: { ...EMPTY_META, spend: 600, impressions: 45000, linkClicks: 800, leads: 35 } },
  days: [{ date: "2026-12-01", ...EMPTY_META, spend: 100, linkClicks: 120, leads: 3 }],
  campaigns: {
    now: [camp("1", "Spring_Leads", { spend: 650, leads: 20 }), camp("3", "New_Retargeting", { spend: 50 })],
    before: [camp("1", "Spring_Leads", { spend: 300, leads: 15 }), camp("2", "Old_Promo", { spend: 300, leads: 20 })],
  },
  whereWho: {
    now: buildWhereWho([seg("placement", "facebook|feed", 400, 18), seg("placement", "audience_network|an_classic", 300, 0)]),
    before: buildWhereWho([seg("placement", "facebook|feed", 600, 35)]),
  },
  dataStart: "2026-09-01",
});

describe("metaExplainText", () => {
  it("lays out totals, days, campaigns and segments for Claude", () => {
    const t = metaExplainText(input());
    expect(t).toContain("Client: Hearthside Doors. Meta ads (Facebook and Instagram), 1 ad account, USD.");
    expect(t).toContain("Metric asked about: Leads. Period: 2026-12-01 to 2026-12-07.");
    expect(t).toContain("- Leads: 20; 35; -42.9%");
    expect(t).not.toContain("Purchases:");
    expect(t).toContain("- 2026-12-01: $100.00, 120, 3");
    // Old_Promo stopped: 20 leads gone, the biggest move.
    const campaigns = t.slice(t.indexOf("Campaigns that moved most"));
    expect(campaigns.indexOf("Old_Promo")).toBeLessThan(campaigns.indexOf("Spring_Leads"));
    expect(t).toContain("Old_Promo, Leads (no activity this period): not running");
    expect(t).toContain("New_Retargeting, Leads (new this period)");
    expect(t).toContain("Audience Network Native, banner and interstitial: $300.00, 20, 0 [spent without leads]; before none");
  });

  it("says when there's no comparison or no placements", () => {
    const x = { ...input(), totals: { ...input().totals, before: null }, whereWho: { now: null, before: null } };
    const t = metaExplainText(x);
    expect(t).toContain("The app's Meta data starts 2026-09-01, so there's no comparison.");
    expect(t).toContain("- Leads: 20; n/a; n/a");
    expect(t).toContain("Placements, ages and regions: not synced for this period.");
  });
});

describe("prompts", () => {
  it("wraps the data and a question, keeping names as data", () => {
    expect(metaPrompt("DATA", null, null)).toBe("<meta_data>\nDATA\n</meta_data>\n\nWhat most likely caused the change in the metric asked about?");
    const p = metaPrompt("DATA", "Why <script> did leads drop?", "Earlier answer");
    expect(p).toContain("<question>\nWhy script did leads drop?\n</question>");
    expect(p).toContain("<earlier_answer>\nEarlier answer\n</earlier_answer>");
    expect(META_SYSTEM_PROMPT).toContain("No headings, no bold, no em dashes.");
    expect(metaSuggestions("costPerLead")[0]).toBe("Why did cost per lead change against the period before?");
  });
});
