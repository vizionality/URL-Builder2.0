import { describe, expect, it } from "vitest";
import { cleanPlan } from "@/lib/campaign-plans";
import {
  FIX_STRATEGIES,
  biddingFixText,
  campaignRequests,
  createErrors,
  createdCampaignId,
  liveStatuses,
  liveConversions,
  conversionWarning,
  bidsOnConversions,
  locationsFixText,
  statusQuery,
  statusUpdate,
  type MutateOperation,
} from "@/lib/campaign-plan-google-ads";
import { COUNTRY_NAMES, readBidding, readTargeting } from "@/lib/campaign-plan-settings";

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

  it("says which blockers the panel can fix on the spot", () => {
    expect(one({}).fixes).toEqual([]);
    expect(one({ locations: "Boston" }).fixes).toEqual(["locations"]);
    expect(one({ bidding: "Target ROAS 400%", budget: null }).fixes).toEqual(["budget", "bidding"]);
    expect(one({ bidding: "Target CPA" }).fixes).toEqual(["bidding"]);
    expect(one({ name: "" }).fixes).toEqual([]);
  });

  it("writes fixes the plan reads back, and they unblock the campaign", () => {
    expect(readBidding(biddingFixText("Maximize clicks", 4, "USD"))).toEqual({ strategy: "Maximize clicks", maxCpc: 4, target: null });
    expect(readBidding(biddingFixText("Maximize clicks", 2.5, "EUR"))).toEqual({ strategy: "Maximize clicks", maxCpc: 2.5, target: null });
    expect(readBidding(biddingFixText("Maximize clicks", null, "USD"))).toEqual({ strategy: "Maximize clicks", maxCpc: null, target: null });
    expect(readBidding(biddingFixText("Maximize conversions", 9, "USD"))?.strategy).toBe("Maximize conversions");
    expect(readBidding(biddingFixText("Target CPA", 35, "USD"))).toEqual({ strategy: "Target CPA", maxCpc: null, target: 35 });
    expect(readBidding(biddingFixText("Target CPA", 35, "GBP"))).toEqual({ strategy: "Target CPA", maxCpc: null, target: 35 });
    expect(FIX_STRATEGIES).toHaveLength(3);
    // Every country the picker offers is one the plan reads, alone or together.
    for (const name of COUNTRY_NAMES) expect(readTargeting(locationsFixText([name]))?.countries.map((c) => c.name)).toEqual([name]);
    expect(readTargeting(locationsFixText(COUNTRY_NAMES))?.countries).toHaveLength(COUNTRY_NAMES.length);
    const fixed = one({ locations: locationsFixText(["United States", "Canada"]), bidding: biddingFixText("Target CPA", 30, "USD"), budget: 15 });
    expect(fixed.blockers).toEqual([]);
    expect(fixed.body).not.toBeNull();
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
    expect(createErrors(body, ["The budget", "Dashboards: RSA"])).toEqual(['Dashboards: RSA: Too long: "A very long headline over the limit".', "Something else."]);
    expect(createErrors({}, [])).toEqual([]);
  });

  it("says it in plain words", () => {
    const at = (index: number, ...rest: { fieldName: string; index?: number }[]) => ({
      fieldPathElements: [{ fieldName: "mutate_operations", index }, ...rest],
    });
    const body = {
      error: {
        details: [
          {
            errors: [
              {
                errorCode: { stringLengthError: "TOO_LONG" },
                message: "Too long.",
                trigger: { stringValue: "Nonprofit Dashboards Made Simple" },
                location: at(2, { fieldName: "ad_group_ad" }, { fieldName: "ad" }, { fieldName: "responsive_search_ad" }, { fieldName: "headlines", index: 3 }, { fieldName: "text" }),
              },
              {
                errorCode: { policyFindingError: "POLICY_FINDING" },
                message: "A policy was violated.",
                trigger: { stringValue: "Guaranteed Results" },
                location: at(2, { fieldName: "ad_group_ad" }, { fieldName: "ad" }, { fieldName: "responsive_search_ad" }, { fieldName: "descriptions", index: 0 }),
                details: { policyFindingDetails: { policyTopicEntries: [{ topic: "UNSUBSTANTIATED_CLAIMS" }] } },
              },
              { errorCode: { campaignError: "DUPLICATE_CAMPAIGN_NAME" }, message: "Duplicate.", location: at(1) },
              { errorCode: { criterionError: "KEYWORD_HAS_INVALID_CHARS" }, message: "Bad.", trigger: { stringValue: "dash|board" }, location: at(3) },
              { errorCode: { stringLengthError: "TOO_LONG" }, message: "Too long.", location: at(4, { fieldName: "sitelink_asset" }, { fieldName: "link_text" }) },
              { errorCode: { stringLengthError: "TOO_LONG" }, message: "Too long.", location: at(4, { fieldName: "sitelink_asset" }, { fieldName: "link_text" }) },
            ],
          },
        ],
      },
    };
    expect(createErrors(body, ["The budget", "The campaign", "Dashboards: RSA", "Dashboards: keyword", "Sitelink Pricing"])).toEqual([
      'Dashboards: RSA: Headline 4 is longer than Google allows (30 characters): "Nonprofit Dashboards Made Simple".',
      'Dashboards: RSA: Google\'s ad policy flagged description 1 (unsubstantiated claims): "Guaranteed Results": reword it.',
      "The campaign: A campaign with this name is already in this Google Ads account: rename it in the plan.",
      'Dashboards: keyword: Google doesn\'t accept this keyword: "dash|board" (it has a character Google doesn\'t allow).',
      "Sitelink Pricing: Link text is longer than Google allows (25 characters).",
    ]);
  });
});

describe("Create in Google Ads: turning campaigns on", () => {
  it("reads only the campaigns asked about", () => {
    expect(statusQuery(["24638302950", "24642960383"])).toBe(
      "SELECT campaign.id, campaign.status, campaign.primary_status, campaign.start_date_time, campaign_budget.amount_micros FROM campaign WHERE campaign.id IN (24638302950, 24642960383)",
    );
    expect(statusQuery(["1 OR 1=1"])).toBeNull();
    expect(statusQuery([])).toBeNull();
  });

  it("says each one's status in plain words", () => {
    const rows = [
      { campaign: { id: "1", status: "PAUSED", primaryStatus: "PAUSED", startDateTime: "2026-12-21 00:00:00" }, campaignBudget: { amountMicros: "20000000" } },
      { campaign: { id: "2", status: "ENABLED", primaryStatus: "PENDING" }, campaignBudget: { amountMicros: "15500000" } },
      { campaign: { id: "3", status: "ENABLED", primaryStatus: "ELIGIBLE" } },
      { campaign: { id: "4", status: "REMOVED", primaryStatus: "REMOVED" } },
    ];
    expect(liveStatuses(rows, ["1", "2", "3", "4", "5"])).toEqual([
      { googleCampaignId: "1", status: "PAUSED", serving: "Paused", budget: 20, start: "2026-12-21" },
      { googleCampaignId: "2", status: "ENABLED", serving: "Turned on: starts on its start date", budget: 15.5, start: null },
      { googleCampaignId: "3", status: "ENABLED", serving: "Running", budget: null, start: null },
      { googleCampaignId: "4", status: "REMOVED", serving: "Deleted in Google Ads", budget: null, start: null },
      { googleCampaignId: "5", status: null, serving: "Not in this Google Ads account anymore", budget: null, start: null },
    ]);
  });

  it("changes the status only", () => {
    expect(statusUpdate("6232864939", "24638302950", true)).toEqual({
      operations: [{ update: { resourceName: "customers/6232864939/campaigns/24638302950", status: "ENABLED" }, updateMask: "status" }],
    });
    expect(statusUpdate("6232864939", "24638302950", false).operations[0].update.status).toBe("PAUSED");
  });
});

describe("Create in Google Ads: conversion tracking before Turn on", () => {
  const rows = [
    { conversionAction: { name: "account_created", primaryForGoal: true, category: "SIGNUP" } },
    { conversionAction: { name: "demo_booked", primaryForGoal: false, category: "BOOK_APPOINTMENT" } },
    { conversionAction: { name: "" } },
  ];

  it("reads the conversion actions that are on", () => {
    expect(liveConversions(rows)).toEqual([
      { name: "account_created", primary: true, category: "SIGNUP" },
      { name: "demo_booked", primary: false, category: "BOOK_APPOINTMENT" },
    ]);
  });

  it("says nothing when a primary one is on", () => {
    expect(conversionWarning(liveConversions(rows), true)).toBeNull();
  });

  it("warns when none is primary, more when the campaigns bid to conversions", () => {
    const none = conversionWarning([], false);
    expect(none).toContain("no primary conversion action turned on");
    expect(none).not.toContain("bid to conversions");
    const secondary = conversionWarning([{ name: "demo_booked", primary: false, category: null }], true);
    expect(secondary).toContain('It has "demo_booked", but none is primary');
    expect(secondary).toContain("These campaigns bid to conversions");
    expect(bidsOnConversions("Target CPA")).toBe(true);
    expect(bidsOnConversions("Maximize conversions")).toBe(true);
    expect(bidsOnConversions("Maximize clicks")).toBe(false);
    expect(bidsOnConversions(null)).toBe(false);
  });
});
