import { describe, expect, it } from "vitest";
import { cleanPlan } from "@/lib/campaign-plans";
import { campaignRequests, createErrors, createdCampaignId, type MutateOperation } from "@/lib/campaign-plan-google-ads";

const plan = cleanPlan({
  title: "VizionIQ Search Q1",
  startDate: "2026-12-21",
  endDate: "2027-03-21",
  currency: "USD",
  campaigns: [
    {
      id: "c1",
      platform: "google",
      type: "search",
      name: "Dashboard_US_Search",
      budget: 20,
      budgetPeriod: "daily",
      bidding: "Maximize clicks with a $4.00 maximum CPC for the first 3 weeks, then Maximize conversions.",
      locations: "United States (presence only)",
      finalUrl: "https://example.com/lp",
      negatives: ['"template"', "[jobs]"],
      assets: [
        { kind: "sitelink", text: "Pricing", detail: "Plans from $50 a month\nAfter your free trial", url: "https://example.com/pricing" },
        { kind: "sitelink", text: "Demo", url: "https://example.com/demo" },
        { kind: "callout", text: "No Credit Card Needed" },
        { kind: "snippet", text: "Service catalog", detail: "GA4 Dashboard, Donations, Google Ads" },
        { kind: "promotion", text: "Black Friday" },
      ],
      groups: [
        {
          id: "g1",
          name: "Dashboards",
          keywords: ['"nonprofit dashboard"', "[nonprofit dashboard]", "-free"],
          negatives: ['"excel"'],
          ads: [
            {
              id: "a1",
              name: "RSA",
              paths: ["nonprofit", "dashboard"],
              notes: "Pin: headline 2 to position 1.",
              fields: { headlines: ["One", "Two", "Three"], descriptions: ["Desc one.", "Desc two."] },
            },
            { id: "a2", name: "Short", fields: { headlines: ["Only"] } },
          ],
        },
      ],
    },
    { id: "m1", platform: "meta", type: "traffic", name: "Meta_Traffic" },
    { id: "c2", platform: "google", type: "search", name: "Brand_Search", existing: true },
  ],
});

const opts = { customerId: "1234567890", language: "en", today: "2026-12-17", validateOnly: true };
const kinds = (ops: MutateOperation[]) => ops.map((o) => Object.keys(o)[0]);
const created = (ops: MutateOperation[], kind: string) => ops.filter((o) => kind in o).map((o) => o[kind].create);

describe("Create in Google Ads: the request", () => {
  const [req] = campaignRequests(plan, opts);
  const ops = req.body?.mutateOperations ?? [];

  it("takes only the plan's new Search campaigns", () => {
    expect(campaignRequests(plan, opts).map((r) => r.campaignId)).toEqual(["c1"]);
  });

  it("is one all-or-nothing request, in the order Google needs", () => {
    expect(req.blockers).toEqual([]);
    expect(req.body).toMatchObject({ partialFailure: false, validateOnly: true });
    expect([...new Set(kinds(ops))]).toEqual([
      "campaignBudgetOperation",
      "campaignOperation",
      "campaignCriterionOperation",
      "assetOperation",
      "campaignAssetOperation",
      "adGroupOperation",
      "adGroupCriterionOperation",
      "adGroupAdOperation",
    ]);
    expect(req.labels).toHaveLength(ops.length);
    // Each temporary ID once, negative.
    const temp = ops.map((o) => Object.values(o)[0].create.resourceName).filter(Boolean) as string[];
    expect(new Set(temp).size).toBe(temp.length);
    expect(temp.every((n) => /\/-\d+$/.test(n))).toBe(true);
  });

  it("makes the campaign paused, Search only, people in the US, not EU political, with its own budget", () => {
    const [budget] = created(ops, "campaignBudgetOperation");
    expect(budget).toMatchObject({ amountMicros: "20000000", deliveryMethod: "STANDARD", explicitlyShared: false });
    const [campaign] = created(ops, "campaignOperation");
    expect(campaign).toEqual({
      resourceName: "customers/1234567890/campaigns/-2",
      name: "Dashboard_US_Search",
      status: "PAUSED",
      advertisingChannelType: "SEARCH",
      campaignBudget: "customers/1234567890/campaignBudgets/-1",
      networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
      geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" },
      containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
      startDateTime: "2026-12-21 00:00:00",
      endDateTime: "2027-03-21 23:59:59",
      targetSpend: { cpcBidCeilingMicros: "4000000" },
    });
    expect(req.bidding).toBe("Maximize clicks, up to $4.00 a click");
  });

  it("targets the country and language, and adds the negatives", () => {
    const criteria = created(ops, "campaignCriterionOperation");
    expect(criteria[0]).toEqual({ campaign: "customers/1234567890/campaigns/-2", location: { geoTargetConstant: "geoTargetConstants/2840" } });
    expect(criteria[1]).toMatchObject({ language: { languageConstant: "languageConstants/1000" } });
    expect(criteria.slice(2).map((c) => c.keyword)).toEqual([
      { text: "template", matchType: "PHRASE" },
      { text: "jobs", matchType: "EXACT" },
    ]);
    expect(criteria.slice(2).every((c) => c.negative === true)).toBe(true);
  });

  it("creates the assets and links them to the campaign", () => {
    const assets = created(ops, "assetOperation");
    expect(assets[0]).toMatchObject({
      finalUrls: ["https://example.com/pricing"],
      sitelinkAsset: { linkText: "Pricing", description1: "Plans from $50 a month", description2: "After your free trial" },
    });
    expect(assets[1]).toMatchObject({ sitelinkAsset: { linkText: "Demo" } });
    expect(assets[1].sitelinkAsset).not.toHaveProperty("description1");
    expect(assets[2]).toMatchObject({ calloutAsset: { calloutText: "No Credit Card Needed" } });
    expect(assets[3]).toMatchObject({ structuredSnippetAsset: { header: "Service catalog", values: ["GA4 Dashboard", "Donations", "Google Ads"] } });
    const links = created(ops, "campaignAssetOperation");
    expect(links.map((l) => [l.asset, l.fieldType])).toEqual(assets.map((a, i) => [a.resourceName, ["SITELINK", "SITELINK", "CALLOUT", "STRUCTURED_SNIPPET"][i]]));
  });

  it("creates the ad groups, keywords and ads with their pins", () => {
    const [group] = created(ops, "adGroupOperation");
    expect(group).toMatchObject({ name: "Dashboards", status: "ENABLED", type: "SEARCH_STANDARD" });
    const criteria = created(ops, "adGroupCriterionOperation");
    expect(criteria.map((c) => [c.keyword, c.negative ?? false])).toEqual([
      [{ text: "nonprofit dashboard", matchType: "PHRASE" }, false],
      [{ text: "nonprofit dashboard", matchType: "EXACT" }, false],
      [{ text: "excel", matchType: "PHRASE" }, true],
    ]);
    const [ad] = created(ops, "adGroupAdOperation");
    expect(ad).toEqual({
      adGroup: group.resourceName,
      status: "ENABLED",
      ad: {
        finalUrls: ["https://example.com/lp"],
        responsiveSearchAd: {
          headlines: [{ text: "One" }, { text: "Two", pinnedField: "HEADLINE_1" }, { text: "Three" }],
          descriptions: [{ text: "Desc one." }, { text: "Desc two." }],
          path1: "nonprofit",
          path2: "dashboard",
        },
      },
    });
    expect(req.counts).toMatchObject({ groups: 1, keywords: 2, negatives: 3, ads: 1, pins: 1, sitelinks: 2, callouts: 1, snippets: 1, locations: ["United States"] });
  });

  it("says what it leaves out", () => {
    expect(req.notes).toEqual([
      'Promotion "Black Friday" is left out: add it in Google Ads.',
      '"-free" in Dashboards starts with "-", so it\'s left out: move it to the negative keywords.',
      "Short in Dashboards is left out: it needs 3 headlines, 2 descriptions and a final URL.",
    ]);
  });
});

describe("Create in Google Ads: what blocks a campaign", () => {
  const [c1] = plan.campaigns;
  const one = (changes: Partial<typeof c1>, o = opts) => campaignRequests(cleanPlan({ ...plan, campaigns: [{ ...c1, ...changes }] }), o)[0];

  it("needs countries, so it can't show everywhere", () => {
    expect(one({ locations: "Massachusetts" }).blockers).toEqual([
      'Its locations ("Massachusetts") aren\'t only countries: Create only targets countries, so a campaign can\'t end up showing everywhere.',
    ]);
    expect(one({ locations: "" }).body).toBeNull();
  });

  it("needs bidding it can set, a budget and a language", () => {
    expect(one({ bidding: "Target ROAS 400%" }).blockers[0]).toContain("Create can't set Target ROAS yet");
    expect(one({ bidding: "" }).blockers[0]).toContain("Its bidding isn't one Create can set");
    expect(one({ budget: null }).blockers).toEqual(["It has no budget a day (a budget for the dates needs an end date)."]);
    expect(one({}, { ...opts, language: "xx" }).blockers).toEqual(["Pick its language."]);
  });

  it("sets Maximize conversions and Target CPA", () => {
    const conv = one({ bidding: "Maximize conversions" }).body?.mutateOperations ?? [];
    expect(created(conv, "campaignOperation")[0]).toMatchObject({ maximizeConversions: {} });
    const cpa = one({ bidding: "Target CPA of $35" }).body?.mutateOperations ?? [];
    expect(created(cpa, "campaignOperation")[0]).toMatchObject({ targetCpa: { targetCpaMicros: "35000000" } });
  });

  it("leaves out a start date that has passed, and stops at an end date that has", () => {
    const late = one({}, { ...opts, today: "2027-01-05" });
    expect(created(late.body?.mutateOperations ?? [], "campaignOperation")[0]).not.toHaveProperty("startDateTime");
    expect(late.notes[0]).toBe("Its start date has passed, so it starts when someone turns it on.");
    expect(one({}, { ...opts, today: "2027-04-01" }).blockers).toEqual(["Its end date has passed."]);
  });
});

describe("Create in Google Ads: Google's answer", () => {
  it("reads the new campaign's ID", () => {
    const body = {
      mutateOperationResponses: [
        { campaignBudgetResult: { resourceName: "customers/1234567890/campaignBudgets/55" } },
        { campaignResult: { resourceName: "customers/1234567890/campaigns/987" } },
      ],
    };
    expect(createdCampaignId(body, "1234567890")).toBe("987");
    expect(createdCampaignId(body, "1111111111")).toBeNull();
    expect(createdCampaignId(null, "1234567890")).toBeNull();
  });

  it("says which part Google turned down", () => {
    const body = {
      error: {
        details: [
          {
            errors: [
              {
                message: "Too long.",
                trigger: { stringValue: "A very long headline over the limit" },
                location: { fieldPathElements: [{ fieldName: "mutate_operations", index: 1 }, { fieldName: "create" }] },
              },
              { message: "Something else." },
            ],
          },
        ],
      },
    };
    expect(createErrors(body, ["The budget", "Dashboards: RSA"])).toEqual(['Dashboards: RSA: Too long. ("A very long headline over the limit")', "Something else."]);
    expect(createErrors({}, [])).toEqual([]);
  });
});
