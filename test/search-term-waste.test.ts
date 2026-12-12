import { describe, expect, it } from "vitest";
import {
  LOW_INTENT,
  MAX_TERMS_SHOWN,
  containsPhrase,
  costPerConversion,
  exactNegative,
  filterTerms,
  findPatterns,
  flagReason,
  flagTerms,
  matchTypeLabel,
  negativeFor,
  negativeIndex,
  patternNegatives,
  patternReason,
  patternsIn,
  pauseBlocker,
  pausableCampaigns,
  phraseNegative,
  sortTerms,
  sumTerms,
  summarize,
  termCsvRows,
  termState,
  termsToShow,
  wasteFlag,
  type Negative,
  type StoredTermRow,
  type Term,
} from "@/lib/search-term-waste";

const M = 1_000_000;
const ACCOUNT = "1111111111";

const row = (o: Partial<StoredTermRow> & { search_term: string }): StoredTermRow => ({
  customer_id: ACCOUNT,
  date: "2026-09-01",
  campaign_id: "10",
  campaign_name: "Search A",
  channel_type: "SEARCH",
  ad_group_id: "100",
  match_type: "BROAD",
  term_status: "NONE",
  cost_micros: 0,
  impressions: 0,
  clicks: 0,
  conversions: 0,
  conversions_value: 0,
  ...o,
});

const term = (o: Partial<Term> & { term: string }): Term => ({
  key: `${o.customerId ?? ACCOUNT}|${o.campaignId ?? "10"}|${o.term}`,
  customerId: ACCOUNT,
  campaignId: "10",
  campaignName: "Search A",
  channelType: "SEARCH",
  matchTypes: [],
  excluded: false,
  added: false,
  flag: null,
  benchmarkMicros: null,
  benchmarkFrom: null,
  costMicros: 0,
  impressions: 0,
  clicks: 0,
  conversions: 0,
  value: 0,
  ...o,
});

const negative = (o: Partial<Negative> & { keyword: string }): Negative => ({
  id: `n-${o.keyword}`,
  customerId: ACCOUNT,
  campaignId: "10",
  campaignName: "Search A",
  matchType: "EXACT",
  source: "term",
  status: "active",
  addedBy: "analyst@example.com",
  addedAt: "2026-09-10T10:00:00Z",
  ...o,
});

describe("sumTerms", () => {
  it("sums days, ad groups and match types per campaign and term", () => {
    const terms = sumTerms([
      row({ search_term: "Free CRM", cost_micros: "1500000", clicks: "3", impressions: "20", match_type: "BROAD" }),
      row({ search_term: "free  crm", date: "2026-09-02", ad_group_id: "101", cost_micros: 500000, clicks: 1, conversions: "0.5", conversions_value: "12.5", match_type: "EXACT" }),
      row({ search_term: "free crm", campaign_id: "20", campaign_name: "Search B", cost_micros: 100000, clicks: 1 }),
      row({ search_term: "  ", cost_micros: 999 }),
    ]);
    expect(terms.map((t) => [t.key, t.costMicros, t.clicks, t.impressions, t.conversions, t.value, t.matchTypes])).toEqual([
      [`${ACCOUNT}|10|free crm`, 2_000_000, 4, 20, 0.5, 12.5, ["EXACT", "BROAD"]],
      [`${ACCOUNT}|20|free crm`, 100_000, 1, 0, 0, 0, ["BROAD"]],
    ]);
  });

  it("takes name, type and status from the latest day", () => {
    const [t] = sumTerms([
      row({ search_term: "crm", date: "2026-09-03", campaign_name: "New name", term_status: "NONE", ad_group_id: "100" }),
      row({ search_term: "crm", date: "2026-09-03", term_status: "EXCLUDED", ad_group_id: "101" }),
      row({ search_term: "crm", date: "2026-09-01", campaign_name: "Old name", term_status: "ADDED" }),
    ]);
    expect(t.campaignName).toBe("New name");
    expect(t.excluded).toBe(true);
    expect(t.added).toBe(false);
    const [u] = sumTerms([row({ search_term: "crm", term_status: "ADDED_EXCLUDED", match_type: "" })]);
    expect([u.excluded, u.added, u.matchTypes]).toEqual([true, true, []]);
  });
});

describe("waste flags", () => {
  it("flags spend without conversions and costly conversions", () => {
    expect(wasteFlag({ costMicros: 100 * M, impressions: 0, clicks: 3, conversions: 0, value: 0 }, 100 * M)).toBe("no_conversions");
    expect(wasteFlag({ costMicros: 99 * M, impressions: 0, clicks: 30, conversions: 0, value: 0 }, 100 * M)).toBeNull();
    // Too few clicks to judge.
    expect(wasteFlag({ costMicros: 500 * M, impressions: 0, clicks: 2, conversions: 0, value: 0 }, 100 * M)).toBeNull();
    // A fraction of a conversion from data-driven attribution still counts below 0.01.
    expect(wasteFlag({ costMicros: 100 * M, impressions: 0, clicks: 5, conversions: 0.001, value: 0 }, 100 * M)).toBe("no_conversions");
    expect(wasteFlag({ costMicros: 200 * M, impressions: 0, clicks: 5, conversions: 1, value: 0 }, 100 * M)).toBe("high_cost");
    expect(wasteFlag({ costMicros: 199 * M, impressions: 0, clicks: 5, conversions: 1, value: 0 }, 100 * M)).toBeNull();
    // 2x the cost per conversion, but not 2x the cost of one in total.
    expect(wasteFlag({ costMicros: 150 * M, impressions: 0, clicks: 5, conversions: 0.5, value: 0 }, 100 * M)).toBeNull();
    expect(wasteFlag({ costMicros: 500 * M, impressions: 0, clicks: 50, conversions: 0, value: 0 }, null)).toBeNull();
  });

  it("uses the campaign's cost per conversion with 5+ conversions, else the account's", () => {
    const flagged = flagTerms([
      term({ term: "crm software", costMicros: 300 * M, clicks: 20, conversions: 5 }),
      term({ term: "free crm", costMicros: 150 * M, clicks: 30 }),
      term({ term: "crm jobs", costMicros: 50 * M, clicks: 10 }),
      term({ term: "crm pricing", campaignId: "20", costMicros: 90 * M, clicks: 6, conversions: 1 }),
      term({ term: "best crm", campaignId: "20", costMicros: 130 * M, clicks: 2 }),
      term({ term: "crm demo", campaignId: "20", costMicros: 130 * M, clicks: 4 }),
    ]);
    const by = new Map(flagged.map((t) => [t.term, t]));
    expect(by.get("free crm")).toMatchObject({ flag: "no_conversions", benchmarkMicros: 100 * M, benchmarkFrom: "campaign" });
    expect(by.get("crm jobs")!.flag).toBeNull();
    expect(by.get("crm software")!.flag).toBeNull();
    // Campaign 20 has 1 conversion: the account's $850 / 6 is the yardstick.
    expect(by.get("crm pricing")).toMatchObject({ flag: null, benchmarkFrom: "account" });
    expect(by.get("crm pricing")!.benchmarkMicros).toBeCloseTo((850 * M) / 6);
    expect(by.get("best crm")!.flag).toBeNull();
    expect(by.get("crm demo")!.flag).toBeNull();
  });

  it("flags nothing in an account without conversions", () => {
    const flagged = flagTerms([term({ term: "a", costMicros: 900 * M, clicks: 90 }), term({ term: "b", customerId: "2222222222", costMicros: 1 * M, clicks: 1, conversions: 1 })]);
    expect(flagged[0]).toMatchObject({ flag: null, benchmarkMicros: null, benchmarkFrom: null });
  });

  it("explains a flag", () => {
    const [noConv, , high] = flagTerms([
      term({ term: "free crm", costMicros: 150 * M, clicks: 30 }),
      term({ term: "crm", costMicros: 350 * M, clicks: 30, conversions: 9 }),
      term({ term: "crm suite", costMicros: 100 * M, clicks: 5, conversions: 1 }),
    ]);
    // Campaign: $600 / 10 conversions = $60.
    expect(flagReason(noConv, "USD")).toBe("No conversions from $150.00 and 30 clicks. A conversion costs about $60.00 in this campaign.");
    expect(high.flag).toBeNull();
    const [, , costly] = flagTerms([
      term({ term: "a", costMicros: 90 * M, clicks: 30, conversions: 9 }),
      term({ term: "b", costMicros: 10 * M, clicks: 3, conversions: 0 }),
      term({ term: "c", costMicros: 100 * M, clicks: 5, conversions: 1 }),
    ]);
    expect(flagReason(costly, "USD")).toBe("$100.00 per conversion, 5.0x the $20.00 usual in this campaign.");
    expect(flagReason(term({ term: "x" }), "USD")).toBeNull();
    expect(costPerConversion({ costMicros: 10, impressions: 0, clicks: 0, conversions: 0, value: 0 })).toBeNull();
  });
});

describe("negatives on the page", () => {
  it("matches phrases on whole words", () => {
    expect(containsPhrase("free crm download", "free crm")).toBe(true);
    expect(containsPhrase("best free crm", "FREE")).toBe(true);
    expect(containsPhrase("freedom crm", "free")).toBe(false);
    expect(containsPhrase("crm free", "free crm")).toBe(false);
    expect(containsPhrase("crm", "")).toBe(false);
  });

  it("finds the negative that blocks a term", () => {
    const list = [
      negative({ keyword: "free", matchType: "PHRASE", source: "pattern" }),
      negative({ keyword: "free crm" }),
      negative({ keyword: "crm jobs", campaignId: "20" }),
    ];
    const index = negativeIndex(list);
    expect(negativeFor({ customerId: ACCOUNT, campaignId: "10", term: "free crm" }, index)?.keyword).toBe("free crm");
    expect(negativeFor({ customerId: ACCOUNT, campaignId: "10", term: "free crm download" }, index)?.keyword).toBe("free");
    expect(negativeFor({ customerId: ACCOUNT, campaignId: "10", term: "crm jobs" }, index)).toBeNull();
    expect(negativeFor({ customerId: "2222222222", campaignId: "10", term: "free crm" }, index)).toBeNull();
  });

  it("gives each term a state", () => {
    const index = negativeIndex([negative({ keyword: "paused term" }), negative({ keyword: "already there", status: "existing" })]);
    expect(termState(term({ term: "paused term", flag: "no_conversions" }), index).kind).toBe("paused");
    expect(termState(term({ term: "already there" }), index).kind).toBe("excluded");
    expect(termState(term({ term: "excluded in ads", excluded: true, flag: "no_conversions" }), index).kind).toBe("excluded");
    expect(termState(term({ term: "costly", flag: "high_cost" }), index).kind).toBe("review");
    expect(termState(term({ term: "fine" }), index).kind).toBe("active");
  });

  it("only offers Pause for Search and Shopping keywords Google accepts", () => {
    expect(pauseBlocker("SEARCH", "free crm")).toBeNull();
    expect(pauseBlocker("SHOPPING", "free crm")).toBeNull();
    expect(pauseBlocker("PERFORMANCE_MAX", "free crm")).toMatch(/Performance Max/);
    expect(pauseBlocker("DISPLAY", "free crm")).toMatch(/Only Search and Shopping/);
    expect(pauseBlocker(null, "free crm")).toMatch(/Only Search and Shopping/);
    expect(pauseBlocker("SEARCH", "crm!")).toMatch(/symbol/);
    expect(exactNegative(" Free CRM ")).toBe("[free crm]");
    expect(phraseNegative("free")).toBe('"free"');
  });
});

describe("summary and what the page gets", () => {
  it("sums spend without conversions and what's left to review", () => {
    const terms = [
      term({ term: "free crm", costMicros: 150 * M, clicks: 30, flag: "no_conversions" }),
      term({ term: "paused one", costMicros: 120 * M, clicks: 9, flag: "no_conversions" }),
      term({ term: "crm", costMicros: 300 * M, clicks: 20, conversions: 5 }),
      term({ term: "costly", costMicros: 80 * M, clicks: 4, conversions: 0.2, flag: "high_cost" }),
    ];
    const s = summarize(terms, [negative({ keyword: "paused one" }), negative({ keyword: "old", status: "existing" })]);
    expect(s.total.costMicros).toBe(650 * M);
    expect(s.noConversion.costMicros).toBe(270 * M);
    expect(s.review).toEqual({ terms: 2, costMicros: 230 * M });
    expect(s.paused).toBe(1);
    expect(s.hasConversions).toBe(true);
    expect(summarize([term({ term: "x", costMicros: M })], []).hasConversions).toBe(false);
  });

  it("sends the most spend first, plus flagged and paused terms past the cap", () => {
    const terms = [
      term({ term: "small flagged", costMicros: 1, flag: "no_conversions" }),
      term({ term: "big", costMicros: 900 }),
      term({ term: "medium", costMicros: 500 }),
      term({ term: "small", costMicros: 2 }),
      term({ term: "small paused", costMicros: 1 }),
    ];
    const shown = termsToShow(terms, [negative({ keyword: "small paused" })], 2);
    expect(shown.terms.map((t) => t.term)).toEqual(["big", "medium", "small flagged", "small paused"]);
    expect(shown.hidden).toBe(1);
    expect(MAX_TERMS_SHOWN).toBeGreaterThan(1000);
  });
});

describe("patterns", () => {
  it("lists the words and word pairs a term could be blocked by", () => {
    expect(patternsIn("free crm for small business")).toEqual(["free", "crm", "small", "business", "free crm", "small business"]);
    // Filler words alone or in pairs, except low-intent pairs.
    expect(patternsIn("how to install crm near me")).toEqual(["install", "crm", "how to", "install crm"]);
    expect(patternsIn("crm (free)")).toEqual(["crm"]);
    expect(LOW_INTENT.has("jobs")).toBe(true);
  });

  const crm = [
    term({ term: "crm software", costMicros: 400 * M, clicks: 40, conversions: 8 }),
    term({ term: "crm for small business", costMicros: 200 * M, clicks: 20, conversions: 2 }),
    term({ term: "free crm", costMicros: 60 * M, clicks: 10 }),
    term({ term: "free crm download", campaignId: "30", campaignName: "PMax", channelType: "PERFORMANCE_MAX", costMicros: 50 * M, clicks: 8 }),
    term({ term: "crm jobs", costMicros: 40 * M, clicks: 4 }),
  ];

  it("finds words that keep wasting money", () => {
    const patterns = findPatterns(crm);
    expect(patterns.map((p) => p.text)).toEqual(["free", "jobs"]);
    const [free, jobs] = patterns;
    expect(free).toMatchObject({
      flag: "no_conversions",
      words: 1,
      terms: 2,
      costMicros: 110 * M,
      clicks: 18,
      examples: ["free crm", "free crm download"],
      lowIntent: true,
      convertingTerms: 0,
      benchmarkMicros: 75 * M,
    });
    expect(free.share).toBeCloseTo(110 / 750);
    expect(free.campaigns.map((c) => [c.campaignId, c.costMicros])).toEqual([
      ["10", 60 * M],
      ["30", 50 * M],
    ]);
    // One search term is enough for a low-intent word ($40 is over half of $75).
    expect(jobs).toMatchObject({ terms: 1, lowIntent: true });
    expect(patternReason(free, "USD")).toBe("No conversions from $110.00 across 2 search terms. A conversion costs about $75.00 overall.");
    expect(findPatterns(crm, 1).map((p) => p.text)).toEqual(["free"]);
  });

  it("keeps the pair when it covers the same terms as a word", () => {
    const base = term({ term: "widget repair", costMicros: 500 * M, clicks: 50, conversions: 10 });
    const same = findPatterns([
      base,
      term({ term: "acme widget red", costMicros: 50 * M, clicks: 5 }),
      term({ term: "acme widget blue", costMicros: 50 * M, clicks: 5 }),
    ]);
    expect(same.map((p) => p.text)).toEqual(["acme widget"]);
    // ... unless the word is a low-intent one.
    const salary = findPatterns([
      base,
      term({ term: "widget salary texas", costMicros: 50 * M, clicks: 5 }),
      term({ term: "widget salary ohio", costMicros: 50 * M, clicks: 5 }),
    ]);
    expect(salary.map((p) => p.text)).toEqual(["salary"]);
    // A pair covering fewer terms than its word adds nothing.
    const fewer = findPatterns([
      base,
      term({ term: "acme widget red", costMicros: 50 * M, clicks: 5 }),
      term({ term: "acme widget blue", costMicros: 50 * M, clicks: 5 }),
      term({ term: "acme parts", costMicros: 50 * M, clicks: 5 }),
    ]);
    expect(fewer.map((p) => p.text)).toEqual(["acme"]);
  });

  it("prefers a low-intent pattern found in exactly the same terms", () => {
    const howTo = findPatterns([
      term({ term: "widget repair", costMicros: 500 * M, clicks: 50, conversions: 10 }),
      term({ term: "how to fix a widget", costMicros: 50 * M, clicks: 5 }),
      term({ term: "how to fix widget lights", costMicros: 50 * M, clicks: 5 }),
    ]);
    // "fix" alone would also qualify, with the same two terms.
    expect(howTo.map((p) => p.text)).toEqual(["how to"]);
  });

  it("finds costly patterns and counts the converting terms they'd block", () => {
    const [p] = findPatterns([
      term({ term: "enterprise crm", costMicros: 300 * M, clicks: 30, conversions: 1 }),
      term({ term: "enterprise suite", costMicros: 300 * M, clicks: 30, conversions: 1 }),
      term({ term: "crm", costMicros: 100 * M, clicks: 30, conversions: 18 }),
    ]);
    expect(p).toMatchObject({ text: "enterprise", flag: "high_cost", convertingTerms: 2, benchmarkMicros: 35 * M });
    expect(patternReason(p, "USD")).toBe("$300.00 per conversion across 2 search terms, 8.6x the $35.00 usual.");
  });

  it("finds none without conversions", () => {
    expect(findPatterns([term({ term: "free crm", costMicros: 900 * M, clicks: 90 }), term({ term: "free app", costMicros: 900 * M, clicks: 90 })])).toEqual([]);
  });

  it("knows where a pattern can still be paused", () => {
    const [free] = findPatterns(crm);
    expect(pausableCampaigns(free, []).map((c) => c.campaignId)).toEqual(["10"]);
    const negatives = [negative({ keyword: "free", matchType: "PHRASE", source: "pattern" }), negative({ keyword: "free" })];
    expect(patternNegatives(free, negatives)).toHaveLength(1);
    expect(pausableCampaigns(free, negatives)).toEqual([]);
  });
});

describe("the terms table", () => {
  const terms = [
    term({ term: "free crm", costMicros: 150 * M, clicks: 30, flag: "no_conversions" }),
    term({ term: "crm", costMicros: 300 * M, clicks: 20, conversions: 5 }),
    term({ term: "crm demo", campaignId: "20", campaignName: "Search B", costMicros: 80 * M, clicks: 4, conversions: 0.5, flag: "high_cost" }),
    term({ term: "crm pmax", campaignId: "30", channelType: "PERFORMANCE_MAX", costMicros: 10 * M, clicks: 1 }),
  ];
  const negatives = [negative({ keyword: "crm demo", campaignId: "20" })];

  it("filters by view, search, campaign and type", () => {
    const f = { view: "all" as const, query: "", campaign: "", channel: "" };
    expect(filterTerms(terms, negatives, { ...f, view: "review" }).map((t) => t.term)).toEqual(["free crm"]);
    expect(filterTerms(terms, negatives, { ...f, view: "paused" }).map((t) => t.term)).toEqual(["crm demo"]);
    expect(filterTerms(terms, negatives, { ...f, query: " DEMO" }).map((t) => t.term)).toEqual(["crm demo"]);
    expect(filterTerms(terms, negatives, { ...f, campaign: `${ACCOUNT}|20` }).map((t) => t.term)).toEqual(["crm demo"]);
    expect(filterTerms(terms, negatives, { ...f, channel: "PERFORMANCE_MAX" }).map((t) => t.term)).toEqual(["crm pmax"]);
  });

  it("sorts by a column with missing costs per conversion last", () => {
    expect(sortTerms(terms, "cpa", "asc").map((t) => t.term)).toEqual(["crm", "crm demo", "free crm", "crm pmax"]);
    expect(sortTerms(terms, "cpa", "desc").map((t) => t.term)).toEqual(["crm demo", "crm", "free crm", "crm pmax"]);
    expect(sortTerms(terms, "term", "asc").map((t) => t.term)).toEqual(["crm", "crm demo", "crm pmax", "free crm"]);
    expect(sortTerms(terms, "clicks", "desc").map((t) => t.term)).toEqual(["free crm", "crm", "crm demo", "crm pmax"]);
  });

  it("exports CSV rows", () => {
    const [first] = termCsvRows(
      [flagTerms(terms)[0]],
      negatives,
      () => "Acme",
      "USD"
    );
    expect(first).toMatchObject({
      "Search term": "free crm",
      Campaign: "Search A",
      Account: "Acme",
      "Account ID": "111-111-1111",
      Type: "Search",
      Cost: "150.00",
      Clicks: "30",
      Conversions: "0.00",
      "Cost per conversion": "",
      Status: "To review",
    });
    expect(first["Why flagged"]).toMatch(/^No conversions from \$150\.00/);
  });

  it("labels match types", () => {
    expect(matchTypeLabel("NEAR_EXACT")).toBe("Exact (close variant)");
    expect(matchTypeLabel("BROAD")).toBe("Broad");
    expect(matchTypeLabel("SOMETHING_NEW")).toBe("Something new");
    expect(matchTypeLabel("")).toBeNull();
    expect(matchTypeLabel("UNKNOWN")).toBeNull();
  });
});
