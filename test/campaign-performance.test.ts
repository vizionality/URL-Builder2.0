import { describe, expect, it } from "vitest";
import {
  EMPTY_METRICS,
  adsByName,
  adsComplete,
  adsCoverage,
  builtCampaigns,
  campaignKey,
  campaignLinks,
  contentPerformance,
  costPerKeyEvent,
  defaultDir,
  fillDays,
  inView,
  isPlaceholderCampaign,
  matchesSearch,
  mergeGa4Campaigns,
  minus,
  performanceCsv,
  performanceRows,
  sortRows,
  summarize,
  trendPoints,
  type AdsSpend,
  type AdsStatus,
  type PerformanceRow,
} from "@/lib/campaign-performance";
import type { AdsCampaign } from "@/lib/google-ads-report";
import type { ContentPost } from "@/lib/content";
import type { BulkProjectsState, BulkRow } from "@/lib/types";

const m = (sessions: number, engagedSessions = 0, keyEvents = 0, revenue = 0) => ({ sessions, engagedSessions, keyEvents, revenue });

const row = (campaign: string, rest: Partial<BulkRow> = {}): BulkRow => ({
  id: `r-${campaign}-${rest.content ?? ""}`,
  baseUrl: "https://example.com/page",
  source: "linkedin",
  medium: "social",
  campaign,
  generatedUrl: "",
  ...rest,
});

const bulk = (projects: { id: string; name: string; rows: BulkRow[] }[]): BulkProjectsState => ({ projects, activeProjectId: projects[0]?.id ?? "" });

const post = (campaign: string, utmContent: string, rest: Partial<ContentPost> = {}): ContentPost => ({
  id: `d-${utmContent}`,
  platform: "linkedin",
  topic: "Spring launch",
  linkUrl: "https://example.com/launch",
  campaign,
  utmContent,
  link: `https://example.com/launch?utm_source=linkedin&utm_medium=social&utm_campaign=${campaign}&utm_content=${utmContent}`,
  postedAt: "2026-11-02T15:00:00Z",
  postUrl: null,
  ...rest,
});

const adsCampaign = (name: string, costMicros: number, rest: Partial<AdsCampaign> = {}): AdsCampaign => ({
  customerId: "1234567890",
  campaignId: `c-${name}-${costMicros}`,
  name,
  status: "ENABLED",
  channelType: "SEARCH",
  costMicros,
  impressions: 1000,
  clicks: 50,
  conversions: 2,
  conversionsValue: 0,
  ...rest,
});

const spend = (key: string, costMicros: number): AdsSpend => ({
  key,
  name: key,
  campaigns: 1,
  costMicros,
  impressions: 0,
  clicks: 0,
  conversions: 0,
  conversionsValue: 0,
});

const perf = (name: string, metrics = m(0), rest: Partial<PerformanceRow> = {}): PerformanceRow => ({
  key: campaignKey(name),
  name,
  spellings: [],
  built: false,
  ads: null,
  ...metrics,
  ...rest,
});

describe("campaignKey and isPlaceholderCampaign", () => {
  it("matches names whatever their case or stray spaces", () => {
    expect(campaignKey("  Spring_Sale ")).toBe("spring_sale");
  });

  it("knows GA4's own values for sessions without a campaign", () => {
    for (const v of ["(direct)", "(organic)", "(referral)", "(not set)", " (none) ", ""]) expect(isPlaceholderCampaign(v)).toBe(true);
    for (const v of ["spring_sale", "(2026) launch", "sale (q1)"]) expect(isPlaceholderCampaign(v)).toBe(false);
  });
});

describe("mergeGa4Campaigns", () => {
  it("merges spellings of one name, keeps the busiest spelling and sums placeholders apart", () => {
    const { campaigns, notCampaign } = mergeGa4Campaigns([
      { name: "(direct)", ...m(500, 300, 10, 0) },
      { name: "Spring_Sale", ...m(40, 20, 2, 100) },
      { name: "spring_sale", ...m(60, 30, 3, 50) },
      { name: "(organic)", ...m(200, 120, 4, 0) },
      { name: "black_friday", ...m(80, 60, 8, 0) },
    ]);
    expect(notCampaign).toEqual(m(700, 420, 14, 0));
    expect(campaigns.map((c) => c.key)).toEqual(["spring_sale", "black_friday"]);
    expect(campaigns[0]).toMatchObject({ name: "spring_sale", spellings: ["spring_sale", "Spring_Sale"], ...m(100, 50, 5, 150) });
    expect(campaigns[1]).toMatchObject({ name: "black_friday", spellings: ["black_friday"] });
  });

  it("subtracts placeholders from GA4's grand totals, never below zero", () => {
    expect(minus(m(1000, 600, 30, 200), m(700, 420, 14, 0))).toEqual(m(300, 180, 16, 200));
    expect(minus(m(1, 1, 1, 1), m(5, 5, 5, 5))).toEqual(m(0, 0, 0, 0));
  });
});

describe("builtCampaigns", () => {
  it("lists the Bulk Builder's campaigns (Social posts too), UTM Options and posted Content drafts once each", () => {
    const state = bulk([
      { id: "p1", name: "Launch", rows: [row("Spring_Sale"), row(""), row("(not set)")] },
      { id: "social-posts", name: "Social posts", rows: [row("li_always_on")] },
    ]);
    const built = builtCampaigns(state, { sources: [], mediums: [], campaigns: ["spring_sale", " black_friday "] }, [post("Webinar_Q4", "li_webinar_ab12c")]);
    expect([...built]).toEqual([
      ["spring_sale", "Spring_Sale"],
      ["li_always_on", "li_always_on"],
      ["black_friday", "black_friday"],
      ["webinar_q4", "Webinar_Q4"],
    ]);
  });

  it("copes with no builder data yet", () => {
    expect(builtCampaigns(null, null, []).size).toBe(0);
  });
});

describe("adsByName", () => {
  it("sums campaigns that share a name across accounts and takes the name of the biggest spender", () => {
    const named = adsByName([
      adsCampaign("Brand Search", 2_000_000, { customerId: "111" }),
      adsCampaign("brand search ", 5_000_000, { customerId: "222", clicks: 10 }),
      adsCampaign("PMax", 9_000_000),
    ]);
    expect(named.map((a) => a.key)).toEqual(["pmax", "brand search"]);
    expect(named[1]).toMatchObject({ name: "brand search", campaigns: 2, costMicros: 7_000_000, clicks: 60, impressions: 2000, conversions: 4 });
  });
});

describe("performanceRows", () => {
  it("joins GA4, the campaigns built here and Google Ads by name, preferring the team's spelling", () => {
    const { campaigns } = mergeGa4Campaigns([
      { name: "Spring_Sale", ...m(100, 50, 5) },
      { name: "Brand Search", ...m(300, 200, 20) },
      { name: "newsletter_dec", ...m(10, 5, 0) },
    ]);
    const built = new Map([
      ["spring_sale", "spring_sale"],
      ["black_friday", "black_friday"],
    ]);
    const rows = performanceRows(campaigns, built, [spend("brand search", 40_000_000), spend("display remarketing", 5_000_000)]);
    expect(rows.map((r) => [r.name, r.sessions, r.built, r.ads?.costMicros ?? null])).toEqual([
      ["Brand Search", 300, false, 40_000_000],
      ["spring_sale", 100, true, null],
      ["newsletter_dec", 10, false, null],
      ["black_friday", 0, true, null],
      ["display remarketing", 0, false, 5_000_000],
    ]);
    expect(rows[1].spellings).toEqual(["Spring_Sale"]);
    expect(rows[3].spellings).toEqual([]);
  });

  it("puts each row in its views", () => {
    const built = perf("a", m(1), { built: true });
    const ads = perf("b", m(1), { ads: spend("b", 1) });
    const other = perf("c", m(1));
    expect([built, ads, other].map((r) => inView(r, "all"))).toEqual([true, true, true]);
    expect([built, ads, other].map((r) => inView(r, "built"))).toEqual([true, false, false]);
    expect([built, ads, other].map((r) => inView(r, "ads"))).toEqual([false, true, false]);
    expect([built, ads, other].map((r) => inView(r, "other"))).toEqual([false, false, true]);
  });

  it("searches the name and GA4's spellings, ignoring case", () => {
    const r = perf("spring_sale", m(1), { spellings: ["Spring-Sale-2026"] });
    expect(matchesSearch(r, "SPRING")).toBe(true);
    expect(matchesSearch(r, "sale-2026")).toBe(true);
    expect(matchesSearch(r, "winter")).toBe(false);
    expect(matchesSearch(r, "  ")).toBe(true);
  });
});

describe("costPerKeyEvent", () => {
  it("divides spend by GA4 key events only when the Google Ads data covers the dates", () => {
    const r = perf("brand", m(100, 50, 4), { ads: spend("brand", 50_000_000) });
    expect(costPerKeyEvent(r, true)).toBe(12.5);
    expect(costPerKeyEvent(r, false)).toBeNull();
    expect(costPerKeyEvent({ ...r, keyEvents: 0 }, true)).toBeNull();
    expect(costPerKeyEvent({ ...r, ads: spend("brand", 0) }, true)).toBeNull();
    expect(costPerKeyEvent({ ...r, ads: null }, true)).toBeNull();
  });

  const ok = (dataStart: string | null, dataEnd: string | null = null): AdsStatus => ({
    state: "ok",
    currency: "USD",
    dataStart,
    dataEnd,
    updatedAt: null,
    accounts: [],
    waiting: 0,
    otherCurrency: 0,
  });

  it("knows when the synced data covers every day", () => {
    expect(adsComplete(ok("2026-09-01"), "2026-10-01", "2026-10-28")).toBe(true);
    expect(adsComplete(ok("2026-09-01"), "2026-09-01", "2026-10-28")).toBe(true);
    expect(adsComplete(ok("2026-09-02"), "2026-09-01", "2026-10-28")).toBe(false);
    expect(adsComplete(ok(null), "2020-01-01", "2026-10-28")).toBe(true);
    expect(adsComplete({ state: "none" }, "2026-10-01", "2026-10-28")).toBe(false);
  });

  it("needs the synced data to reach the last day too", () => {
    // The sync stopped on Oct 20: the dates' last 8 days have partial or no spend.
    expect(adsComplete(ok("2026-09-01", "2026-10-20"), "2026-10-01", "2026-10-28")).toBe(false);
    expect(adsComplete(ok("2026-09-01", "2026-10-28"), "2026-10-01", "2026-10-28")).toBe(true);
    expect(adsComplete(ok("2026-09-01", "2026-10-29"), "2026-10-01", "2026-10-28")).toBe(true);
  });

  it("says which days the synced data covers when it isn't all of them", () => {
    expect(adsCoverage(ok("2026-09-01", "2026-10-28"), "2026-10-01", "2026-10-28")).toBeNull();
    expect(adsCoverage({ state: "waiting" }, "2026-10-01", "2026-10-28")).toBeNull();
    expect(adsCoverage(ok("2026-10-05", "2026-10-28"), "2026-10-01", "2026-10-28")).toEqual({
      from: "2026-10-05",
      to: "2026-10-28",
      startsLate: true,
      endsEarly: false,
    });
    expect(adsCoverage(ok("2026-09-01", "2026-10-26"), "2026-10-01", "2026-10-28")).toEqual({
      from: "2026-10-01",
      to: "2026-10-26",
      startsLate: false,
      endsEarly: true,
    });
    expect(adsCoverage(ok("2026-10-05", "2026-10-26"), "2026-10-01", "2026-10-28")).toMatchObject({ from: "2026-10-05", to: "2026-10-26" });
    // Today only, before tonight's sync: none of the dates are complete.
    const today = adsCoverage(ok("2026-09-01", "2026-10-27"), "2026-10-28", "2026-10-28");
    expect(today).toMatchObject({ endsEarly: true, to: "2026-10-27" });
    expect(today && today.from > today.to).toBe(true);
  });
});

describe("sortRows", () => {
  const rows = [
    perf("b", m(10, 9, 1)),
    perf("a", m(10, 2, 0)),
    perf("c", m(0)),
    perf("d", m(50, 10, 5), { ads: spend("d", 100_000_000) }),
    perf("e", m(5, 5, 1), { ads: spend("e", 20_000_000) }),
  ];
  const names = (sorted: PerformanceRow[]) => sorted.map((r) => r.name);

  it("sorts by a metric, ties by sessions then name", () => {
    expect(names(sortRows(rows, "sessions", "desc", true))).toEqual(["d", "a", "b", "e", "c"]);
    expect(names(sortRows(rows, "keyEvents", "desc", true))).toEqual(["d", "b", "e", "a", "c"]);
  });

  it("keeps values that can't be worked out last in either direction", () => {
    // e 100%, b 90%, d and a 20% (d has more sessions), c has no sessions.
    expect(names(sortRows(rows, "engagementRate", "desc", true))).toEqual(["e", "b", "d", "a", "c"]);
    expect(names(sortRows(rows, "engagementRate", "asc", true))).toEqual(["d", "a", "b", "e", "c"]);
    expect(names(sortRows(rows, "spend", "asc", true))).toEqual(["e", "d", "a", "b", "c"]);
    expect(names(sortRows(rows, "costPerKeyEvent", "asc", true))).toEqual(["d", "e", "a", "b", "c"]);
    // Without full Google Ads data there's no cost per key event to sort by.
    expect(names(sortRows(rows, "costPerKeyEvent", "asc", false))).toEqual(["d", "a", "b", "e", "c"]);
  });

  it("sorts names A to Z and picks each column's first direction", () => {
    expect(names(sortRows(rows, "name", "asc", true))).toEqual(["a", "b", "c", "d", "e"]);
    expect(defaultDir("name")).toBe("asc");
    expect(defaultDir("costPerKeyEvent")).toBe("asc");
    expect(defaultDir("sessions")).toBe("desc");
  });
});

describe("summarize", () => {
  it("counts the campaigns built here with sessions and the Google Ads spend", () => {
    const s = summarize(
      [
        perf("a", m(10, 0, 2), { built: true }),
        perf("b", m(0), { built: true }),
        perf("c", m(30, 0, 6), { ads: spend("c", 60_000_000) }),
        perf("d", m(0, 0, 0), { ads: spend("d", 1_500_000) }),
      ],
      true
    );
    expect(s).toEqual({ built: 2, builtWithSessions: 1, spend: 61.5, adsCampaigns: 2 });
    expect(summarize([], false).spend).toBeNull();
  });
});

describe("fillDays", () => {
  it("gives every day of the range, summing repeats and zero-filling gaps", () => {
    const days = fillDays(
      [
        { date: "2026-11-02", ...m(3, 1, 1, 0) },
        { date: "2026-11-02", ...m(2, 1, 0, 10) },
        { date: "2026-11-04", ...m(1) },
      ],
      "2026-11-01",
      "2026-11-04"
    );
    expect(days).toEqual([
      { date: "2026-11-01", ...EMPTY_METRICS },
      { date: "2026-11-02", ...m(5, 2, 1, 10) },
      { date: "2026-11-03", ...EMPTY_METRICS },
      { date: "2026-11-04", ...m(1) },
    ]);
  });
});

describe("campaignLinks", () => {
  it("lists the campaign's Bulk Builder, Social posts and Content links with their utm_content", () => {
    const legacyLink = "https://example.com/page?utm_source=linkedin&utm_medium=social&utm_campaign=spring_sale&utm_content=banner_b";
    const state = bulk([
      {
        id: "p1",
        name: "Launch",
        rows: [
          row("Spring_Sale", { content: "Banner_A" }),
          // Saved before the UTM Content column: the link gives it back.
          row("spring_sale", { generatedUrl: legacyLink }),
          row("spring_sale", { baseUrl: "not a url", content: "x" }),
          row("black_friday", { content: "a" }),
        ],
      },
      { id: "social-posts", name: "Social posts", rows: [row(" spring_sale ", { content: "" })] },
    ]);
    const links = campaignLinks("spring_sale", state, [post("spring_sale", "li_spring_ab12c"), post("other", "li_other")]);
    expect(links.map((l) => [l.kind, l.where, l.content])).toEqual([
      ["bulk", "Launch", "Banner_A"],
      ["bulk", "Launch", "banner_b"],
      ["social", "Social posts", ""],
      ["content", "Spring launch", "li_spring_ab12c"],
    ]);
    expect(links[0]).toMatchObject({ projectId: "p1" });
    expect(links[0].link).toContain("utm_content=Banner_A");
    expect(links[2]).toMatchObject({ projectId: "social-posts" });
    expect(links[3]).toMatchObject({ draftId: "d-li_spring_ab12c" });
  });
});

describe("contentPerformance", () => {
  it("joins GA4's utm_content rows with the links built for them, links without sessions included, no-content last", () => {
    const links = [
      { kind: "bulk" as const, where: "Launch", link: "https://x/?a", content: "banner_a" },
      { kind: "bulk" as const, where: "Launch", link: "https://x/?b", content: "banner_c" },
      { kind: "social" as const, where: "Social posts", link: "https://x/?c", content: "" },
    ];
    const rows = contentPerformance(
      [
        { content: "(not set)", ...m(500, 200, 10) },
        { content: "Banner_A", ...m(30, 20, 2) },
        { content: "banner_a", ...m(10, 5, 1) },
        { content: "email_footer", ...m(80, 40, 3) },
      ],
      links
    );
    expect(rows.map((r) => [r.key, r.content, r.sessions, r.inGa4, r.links.length])).toEqual([
      ["email_footer", "email_footer", 80, true, 0],
      ["banner_a", "Banner_A", 40, true, 1],
      ["banner_c", "banner_c", 0, false, 1],
      ["", "", 500, true, 1],
    ]);
  });
});

describe("trendPoints", () => {
  const days = [
    { date: "2026-11-01", ...m(1, 1, 0) },
    { date: "2026-11-02", ...m(2, 1, 1) },
    { date: "2026-11-08", ...m(4, 2, 1) },
  ];
  const adsDays = [
    { date: "2026-11-02", costMicros: 1_500_000, impressions: 0, clicks: 0, conversions: 0, conversionsValue: 0 },
    { date: "2026-11-08", costMicros: 2_000_000, impressions: 0, clicks: 0, conversions: 0, conversionsValue: 0 },
  ];

  it("sums GA4 days into the grain's buckets", () => {
    expect(trendPoints(days, adsDays, "sessions", "day").map((p) => p.value)).toEqual([1, 2, 4]);
    expect(trendPoints(days, adsDays, "keyEvents", "week")).toEqual([
      { date: "2026-11-01", value: 1 },
      { date: "2026-11-08", value: 1 },
    ]);
  });

  it("takes spend from the synced Google Ads days", () => {
    expect(trendPoints(days, adsDays, "spend", "month")).toEqual([{ date: "2026-11-01", value: 3.5 }]);
  });
});

describe("performanceCsv", () => {
  const rows = [
    perf("brand", m(100, 50, 4, 0), { ads: { ...spend("brand", 50_000_000), clicks: 30, impressions: 900, conversions: 3.5 } }),
    perf("spring_sale", m(10, 5, 0, 120.5), { built: true, spellings: ["spring_sale", "Spring_Sale"] }),
  ];

  it("writes plain numbers with each money column's currency", () => {
    const csv = performanceCsv(rows, { withGa4: true, revenueCurrency: "USD", adsCurrency: "EUR", withAds: true, complete: true });
    expect(Object.keys(csv[0])).toEqual([
      "Campaign",
      "Built here",
      "Sessions",
      "Engaged sessions",
      "Engagement rate",
      "Key events",
      "Key event rate",
      "Revenue (USD)",
      "Google Ads",
      "Spend (EUR)",
      "Cost per key event",
      "Ads clicks",
      "Ads impressions",
      "Ads conversions",
      "Spellings in GA4",
    ]);
    expect(csv[0]).toMatchObject({ "Engagement rate": "50.00%", "Key event rate": "4.00%", "Spend (EUR)": "50.00", "Cost per key event": "12.50", "Ads conversions": "3.50" });
    expect(csv[1]).toMatchObject({ "Built here": "Yes", "Revenue (USD)": "120.50", "Google Ads": "", "Spend (EUR)": "", "Spellings in GA4": "spring_sale | Spring_Sale" });
  });

  it("leaves the Google Ads columns out without Google Ads data", () => {
    const csv = performanceCsv(rows, { withGa4: true, revenueCurrency: null, adsCurrency: null, withAds: false, complete: false });
    expect(Object.keys(csv[0])).not.toContain("Google Ads");
    expect(Object.keys(csv[0])).toContain("Revenue");
  });

  it("leaves GA4's columns blank without GA4, rather than zeros it never reported", () => {
    const csv = performanceCsv(rows, { withGa4: false, revenueCurrency: null, adsCurrency: "USD", withAds: true, complete: true });
    expect(csv[1]).toMatchObject({ Campaign: "spring_sale", Sessions: "", "Key events": "", "Engagement rate": "", Revenue: "" });
    expect(csv[0]).toMatchObject({ "Spend (USD)": "50.00", "Cost per key event": "" });
  });
});
