import { describe, expect, it } from "vitest";
import { STRUCTURE_QUERIES } from "@/lib/ad-grants-structure";
import {
  AUDIT_FALLBACKS,
  AUDIT_QUERIES,
  gaql,
  paramGaps,
  usedParams,
  selectingFilters,
  DEFAULT_TRACKING_TEMPLATE,
  accountChecks,
  accountCsv,
  auditSnapshot,
  auditTotals,
  biddingName,
  campaignUpdate,
  fixFor,
  fixValueText,
  withFix,
  campaignCsv,
  campaignKind,
  campaignRows,
  endDateOf,
  plain,
  type AuditPart,
} from "@/lib/campaign-audit";

// Google's searchStream rows (camelCase), a small account.
const parts: Record<AuditPart, Record<string, unknown>[]> = {
  customer: [
    {
      customer: {
        id: "1",
        descriptiveName: "Sample",
        autoTaggingEnabled: true,
        trackingUrlTemplate: DEFAULT_TRACKING_TEMPLATE,
        optimizationScore: 0.72,
        callReportingSetting: { callReportingEnabled: true },
      },
    },
  ],
  campaigns: [
    {
      campaign: {
        id: "10",
        name: "us_brand_search",
        advertisingChannelType: "SEARCH",
        biddingStrategyType: "MAXIMIZE_CONVERSIONS",
        adServingOptimizationStatus: "OPTIMIZE",
        networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true, targetContentNetwork: false },
        geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE", negativeGeoTargetType: "PRESENCE" },
        urlCustomParameters: [{ key: "campaign", value: "us_brand_search" }],
      },
    },
    {
      campaign: {
        id: "11",
        name: "US NonBrand Search",
        advertisingChannelType: "SEARCH",
        biddingStrategyType: "MANUAL_CPC",
        adServingOptimizationStatus: "ROTATE_INDEFINITELY",
        networkSettings: { targetSearchNetwork: true, targetContentNetwork: true },
        geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST", negativeGeoTargetType: "PRESENCE" },
        trackingUrlTemplate: "{lpurl}?x=1",
      },
    },
    { campaign: { id: "12", name: "pmax_all", advertisingChannelType: "PERFORMANCE_MAX", biddingStrategyType: "MAXIMIZE_CONVERSION_VALUE" } },
  ],
  dates: [
    { campaign: { id: "10", startDateTime: "2026-01-01 00:00:00", endDateTime: "2037-12-30 23:59:59" } },
    { campaign: { id: "11", startDate: "2026-01-01", endDate: "2026-12-31" } },
  ],
  criteria: [
    { campaign: { id: "10" }, campaignCriterion: { type: "LANGUAGE", language: { languageConstant: "languageConstants/1000" } } },
    { campaign: { id: "10" }, campaignCriterion: { type: "LOCATION", location: { geoTargetConstant: "geoTargetConstants/2840" } } },
    { campaign: { id: "10" }, campaignCriterion: { type: "LOCATION", negative: true, location: { geoTargetConstant: "geoTargetConstants/21137" } } },
    { campaign: { id: "11" }, campaignCriterion: { type: "AD_SCHEDULE" } },
  ],
  ad_groups: [
    {
      campaign: { id: "10" },
      adGroup: { id: "100", name: "Brand", type: "SEARCH_STANDARD", targetingSetting: { targetRestrictions: [{ targetingDimension: "AUDIENCE", bidOnly: true }] } },
    },
  ],
  ad_group_criteria: [
    { adGroup: { id: "100" }, adGroupCriterion: { type: "KEYWORD", keyword: { matchType: "EXACT" }, qualityInfo: { qualityScore: 7 } } },
    { adGroup: { id: "100" }, adGroupCriterion: { type: "KEYWORD", keyword: { matchType: "PHRASE" }, qualityInfo: { qualityScore: 4 } } },
    { adGroup: { id: "100" }, adGroupCriterion: { type: "KEYWORD", negative: true, keyword: { matchType: "EXACT" } } },
    { adGroup: { id: "100" }, adGroupCriterion: { type: "USER_LIST" } },
  ],
  ads: [
    {
      campaign: { id: "10" },
      adGroup: { id: "100" },
      adGroupAd: {
        status: "ENABLED",
        adStrength: "GOOD",
        policySummary: { approvalStatus: "APPROVED" },
        ad: { id: "1000", type: "RESPONSIVE_SEARCH_AD", responsiveSearchAd: { headlines: [{ text: "a" }, { text: "b" }], descriptions: [{ text: "c" }] } },
      },
    },
  ],
  campaign_assets: [{ campaign: { id: "10" }, campaignAsset: { fieldType: "SITELINK" } }, { campaign: { id: "10" }, campaignAsset: { fieldType: "BUSINESS_LOGO" } }],
  account_assets: [{ customerAsset: { fieldType: "BUSINESS_NAME" } }, { customerAsset: { fieldType: "SITELINK" } }],
  conversions: [
    { conversionAction: { id: "1", name: "Lead form", status: "ENABLED", primaryForGoal: true, clickThroughLookbackWindowDays: "30", viewThroughLookbackWindowDays: "1" } },
    { conversionAction: { id: "2", name: "Page view", status: "ENABLED", primaryForGoal: false } },
  ],
};

describe("queries", () => {
  const all = [...Object.values(AUDIT_QUERIES), ...Object.values(AUDIT_FALLBACKS), ...Object.values(STRUCTURE_QUERIES)];

  it("only ever reads", () => {
    for (const q of all) expect(q.startsWith("SELECT ")).toBe(true);
  });

  it("selects every field it filters on, as Google requires", () => {
    for (const q of all) {
      const [select, rest] = q.slice("SELECT ".length).split(" FROM ");
      const fields = select.split(", ");
      const where = rest.split(" WHERE ")[1];
      if (!where) continue;
      for (const cond of where.split(" AND ")) expect(fields).toContain(cond.trim().split(/\s+/)[0]);
    }
  });

  it("adds filter fields to the select once", () => {
    expect(gaql(["a.id", "a.status"], "a", ["a.status = 'ENABLED'", "b.status != 'REMOVED'"])).toBe(
      "SELECT a.id, a.status, b.status FROM a WHERE a.status = 'ENABLED' AND b.status != 'REMOVED'"
    );
    expect(gaql(["customer.id"], "customer")).toBe("SELECT customer.id FROM customer");
    expect(selectingFilters("SELECT asset.id FROM customer_asset WHERE customer_asset.status = 'ENABLED'")).toBe(
      "SELECT asset.id, customer_asset.status FROM customer_asset WHERE customer_asset.status = 'ENABLED'"
    );
  });
});

describe("auditSnapshot", () => {
  const s = auditSnapshot(parts);

  it("reads the account and each campaign", () => {
    expect(s.account).toEqual({ name: "Sample", autoTagging: true, trackingTemplate: DEFAULT_TRACKING_TEMPLATE, optimizationScore: 0.72, callReporting: true, finalUrlSuffix: null });
    expect(s.campaigns.map((c) => c.id)).toEqual(["10", "11", "12"]);
    expect(s.campaigns[0]).toMatchObject({ searchPartners: true, display: false, endDate: null, languages: 1, locations: 1, adSchedule: false });
    expect(s.campaigns[1]).toMatchObject({ endDate: "2026-12-31", adSchedule: true, trackingTemplate: "{lpurl}?x=1" });
  });

  it("sums ad groups, ads, assets and conversions", () => {
    expect(s.adGroups[0]).toMatchObject({ keywords: 2, matches: { EXACT: 1, PHRASE: 1 }, minQualityScore: 4, audiences: 1 });
    expect(s.adGroups[0].targeting).toEqual([{ dimension: "AUDIENCE", bidOnly: true }]);
    expect(s.ads[0]).toMatchObject({ headlines: 2, descriptions: 1, strength: "GOOD" });
    expect(s.campaignAssets).toEqual({ "10": { SITELINK: 1, BUSINESS_LOGO: 1 } });
    expect(s.accountAssets).toEqual({ BUSINESS_NAME: 1, SITELINK: 1 });
    expect(s.conversions[0]).toMatchObject({ primary: true, clickDays: 30, viewDays: 1 });
  });

  it("copes with an empty account", () => {
    const empty = Object.fromEntries(Object.keys(parts).map((k) => [k, []])) as unknown as typeof parts;
    const e = auditSnapshot(empty);
    expect(e.campaigns).toEqual([]);
    expect(e.account.autoTagging).toBe(false);
  });
});

describe("helpers", () => {
  it("reads Google's far-off end date as none", () => {
    expect(endDateOf("2037-12-30")).toBeNull();
    expect(endDateOf("2037-12-30 23:59:59")).toBeNull();
    expect(endDateOf("2026-05-01 23:59:59")).toBe("2026-05-01");
    expect(endDateOf(undefined)).toBeNull();
  });

  it("tells campaign kinds apart by name", () => {
    expect(campaignKind("US NonBrand Search")).toBe("non-brand");
    expect(campaignKind("us_nb_search")).toBe("non-brand");
    expect(campaignKind("Competitor terms")).toBe("competitor");
    expect(campaignKind("us_brand")).toBe("brand");
    expect(campaignKind("Spring sale")).toBe("other");
  });

});

describe("accountChecks", () => {
  const s = auditSnapshot(parts);
  const byName = (t: string | null) => Object.fromEntries(accountChecks(s, t).map((c) => [c.check, c.cell]));

  it("scores the account", () => {
    const c = byName(null);
    expect(c["Auto-tagging on"].result).toBe("pass");
    expect(c["Call reporting off"].result).toBe("review");
    expect(c["Account tracking template"].result).toBe("pass");
    expect(c["Optimization score 80% or more"]).toEqual({ result: "fail", text: "72%" });
    // The logo is on one campaign of three only; the name is on the account.
    expect(c["Business logo"]).toEqual({ result: "review", text: "1 of 3 campaigns" });
    expect(c["Business name"]).toEqual({ result: "pass", text: "Account" });
    expect(c["One primary conversion action"].result).toBe("pass");
    expect(c["Conversion windows (primary)"].text).toBe("1 to check");
  });

  it("compares the template with the client's own", () => {
    expect(byName("{lpurl}?utm_source=bing")["Account tracking template"].result).toBe("review");
    const none = auditSnapshot({ ...parts, customer: [{ customer: { autoTaggingEnabled: false } }] });
    const c = Object.fromEntries(accountChecks(none, null).map((x) => [x.check, x.cell]));
    expect(c["Account tracking template"].result).toBe("fail");
    expect(c["Auto-tagging on"].result).toBe("fail");
    expect(c["Optimization score 80% or more"].result).toBe("na");
  });
});

describe("campaignRows", () => {
  const rows = campaignRows(auditSnapshot(parts));

  it("scores a well set up brand campaign", () => {
    const r = rows[0];
    expect(r.kind).toBe("brand");
    const failing = Object.entries(r.cells).filter(([, c]) => c.result === "fail").map(([k]) => k);
    expect(failing).toEqual([]);
    expect(r.cells["Tracking set"].text).toBe("Template, account");
  });

  it("flags a non-brand campaign's problems", () => {
    const c = rows[1].cells;
    expect(rows[1].kind).toBe("non-brand");
    expect(c.Underscores.result).toBe("fail");
    expect(c["Search partners"].result).toBe("fail");
    expect(c["Display off"].result).toBe("fail");
    expect(c["No end date"]).toEqual({ result: "fail", text: "2026-12-31" });
    expect(c["Ad rotation"].result).toBe("fail");
    expect(c["Location: presence"].result).toBe("fail");
    expect(c["Automated bidding"].result).toBe("fail");
    expect(c["No ad schedule"].result).toBe("fail");
    expect(c["Tracking set"].text).toBe("Template, campaign");
    expect(c["Automated bidding"].text).toBe("manual CPC");
  });

  it("leaves Search-only checks out of other channels", () => {
    const c = rows[2].cells;
    expect(c["Search partners"].result).toBe("na");
    expect(c["Display off"].result).toBe("na");
    expect(c["Ad rotation"].result).toBe("na");
  });

  it("counts and exports", () => {
    const account = accountChecks(auditSnapshot(parts), null);
    const t = auditTotals(account, rows);
    expect(t.pass + t.fail + t.review).toBeGreaterThan(0);
    expect(t.fail).toBeGreaterThanOrEqual(8);
    expect(campaignCsv(rows)[1]["Search partners"]).toBe("Fail On");
    expect(accountCsv(account)[0]).toEqual({ Check: "Auto-tagging on", Result: "Pass", Value: "On", Notes: "GA4 needs it to see Google Ads clicks." });
  });
});

describe("plain", () => {
  it("writes Google's codes in plain words", () => {
    expect(plain("ROTATE_INDEFINITELY")).toBe("rotate indefinitely");
    expect(plain(null)).toBe("");
  });
});

describe("what Google Ads shows", () => {
  const base = { ...parts, customer: [{ customer: { autoTaggingEnabled: true } }] };

  it("counts radius targets, and locations set on ad groups", () => {
    const s = auditSnapshot({
      ...base,
      criteria: [
        { campaign: { id: "10" }, campaignCriterion: { type: "LOCATION", location: { geoTargetConstant: "g/1" } } },
        { campaign: { id: "10" }, campaignCriterion: { type: "PROXIMITY" } },
        { campaign: { id: "10" }, campaignCriterion: { type: "PROXIMITY" } },
      ],
      ad_group_criteria: [
        { adGroup: { id: "200" }, adGroupCriterion: { type: "LOCATION" } },
        { adGroup: { id: "200" }, adGroupCriterion: { type: "LOCATION" } },
        { adGroup: { id: "200" }, adGroupCriterion: { type: "LOCATION", negative: true } },
      ],
      ad_groups: [{ campaign: { id: "12" }, adGroup: { id: "200", name: "Video" } }],
    });
    const rows = campaignRows(s);
    expect(rows[0].cells.Locations.text).toBe("3");
    expect(rows[2].cells.Locations.text).toBe("2 on ad groups");
    expect(rows[1].cells.Locations.text).toBe("0");
  });

  it("leaves Google's hidden conversion actions out and lists each primary window", () => {
    const s = auditSnapshot({
      ...base,
      conversions: [
        { conversionAction: { name: "Request Quote", status: "ENABLED", primaryForGoal: true, clickThroughLookbackWindowDays: 90, viewThroughLookbackWindowDays: 1 } },
        { conversionAction: { name: "Calls from ads", status: "ENABLED", primaryForGoal: true, clickThroughLookbackWindowDays: 30 } },
        { conversionAction: { name: "Smart campaign map clicks", status: "HIDDEN", primaryForGoal: true, clickThroughLookbackWindowDays: 30, viewThroughLookbackWindowDays: 30 } },
      ],
    });
    expect(s.conversions).toHaveLength(2);
    const c = accountChecks(s, null).find((x) => x.check === "Conversion windows (primary)")!;
    expect(c.cell.text).toBe("2 to check");
    expect(c.note).toBe("Request Quote: 90 day click, 1 day view; Calls from ads: 30 day click, no view window");
    expect(AUDIT_QUERIES.conversions).toContain("conversion_action.status != 'HIDDEN'");
  });

  it("counts UTMs in a final URL suffix as tracking", () => {
    const s = auditSnapshot({
      ...base,
      campaigns: [{ campaign: { id: "10", name: "Brand", advertisingChannelType: "SEARCH", finalUrlSuffix: "utm_source=google&utm_medium=cpc" } }],
    });
    expect(campaignRows(s)[0].cells["Tracking set"]).toEqual({ result: "pass", text: "UTM suffix, campaign" });
    const t = accountChecks(s, null).find((x) => x.check === "Account tracking template")!;
    expect(t.cell).toEqual({ result: "review", text: "None, UTMs in final URL suffixes" });
    const none = auditSnapshot({ ...base, campaigns: [{ campaign: { id: "11", name: "x" } }] });
    expect(campaignRows(none)[0].cells["Tracking set"]).toEqual({ result: "fail", text: "None" });
  });

  it("names bid strategies as Google Ads does", () => {
    expect(biddingName("TARGET_SPEND")).toBe("maximize clicks");
    expect(biddingName("MAXIMIZE_CONVERSIONS")).toBe("maximize conversions");
    expect(biddingName(null)).toBe("");
  });

  it("reads a snapshot saved before these fields existed", () => {
    const s = auditSnapshot(parts);
    const old = {
      ...s,
      account: { ...s.account, finalUrlSuffix: undefined },
      campaigns: s.campaigns.map((c) => ({ ...c, finalUrlSuffix: undefined, adGroupLocations: undefined })),
    };
    expect(() => campaignRows(old)).not.toThrow();
    expect(() => accountChecks(old, null)).not.toThrow();
  });
});

describe("Fix and Undo", () => {
  const s = auditSnapshot(parts);
  const brand = s.campaigns[0];
  const nonBrand = s.campaigns[1];

  it("fixes the location option only where it isn't Presence", () => {
    expect(fixFor(brand, "presence", s.account, null)).toBeNull();
    expect(fixFor(nonBrand, "presence", s.account, null)).toEqual({ from: "PRESENCE_OR_INTEREST", to: "PRESENCE" });
  });

  it("fixes tracking only where nothing tracks the campaign, with the client's template", () => {
    // The account has a template here, so nothing to fix.
    expect(fixFor(brand, "tracking", s.account, null)).toBeNull();
    const bare = { ...s.account, trackingTemplate: null, finalUrlSuffix: null };
    const untracked = { ...brand, trackingTemplate: null, finalUrlSuffix: null };
    expect(fixFor(untracked, "tracking", bare, null)).toEqual({ from: "", to: DEFAULT_TRACKING_TEMPLATE });
    expect(fixFor(untracked, "tracking", bare, "{lpurl}?a=1")).toEqual({ from: "", to: "{lpurl}?a=1" });
    expect(fixFor({ ...untracked, finalUrlSuffix: "utm_source=google" }, "tracking", bare, null)).toBeNull();
  });

  it("offers no Fix on Video campaigns, which Google doesn't let apps change", () => {
    const bare = { ...s.account, trackingTemplate: null, finalUrlSuffix: null };
    const video = { ...nonBrand, channel: "VIDEO", trackingTemplate: null, finalUrlSuffix: null };
    expect(fixFor(video, "presence", bare, null)).toBeNull();
    expect(fixFor(video, "tracking", bare, null)).toBeNull();
    const v = auditSnapshot({ ...parts, customer: [{ customer: {} }], campaigns: [{ campaign: { id: "9", name: "kozy_video", advertisingChannelType: "VIDEO", geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST" } } }] });
    const cells = campaignRows(v)[0].cells;
    expect(cells["Tracking set"]).toEqual({ result: "fail", text: "None, change in Google Ads" });
    expect(cells["Location: presence"]).toEqual({ result: "fail", text: "change in Google Ads" });
  });

  it("sends one campaign update with its field mask", () => {
    expect(campaignUpdate("1234567890", "11", "presence", "PRESENCE")).toEqual({
      operations: [
        {
          update: { resourceName: "customers/1234567890/campaigns/11", geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" } },
          updateMask: "geo_target_type_setting.positive_geo_target_type",
        },
      ],
    });
    expect(campaignUpdate("1234567890", "11", "tracking", "")).toEqual({
      operations: [{ update: { resourceName: "customers/1234567890/campaigns/11", trackingUrlTemplate: "" }, updateMask: "tracking_url_template" }],
    });
  });

  it("shows a change in the snapshot straight away, and reads values in plain words", () => {
    const after = withFix(s, "11", "presence", "PRESENCE");
    expect(campaignRows(after)[1].cells["Location: presence"].result).toBe("pass");
    expect(withFix(s, "11", "tracking", "").campaigns[1].trackingTemplate).toBeNull();
    expect(fixValueText("presence", "PRESENCE_OR_INTEREST")).toBe("Presence or interest");
    expect(fixValueText("tracking", "")).toBe("none");
  });
});

describe("custom parameters in the tracking", () => {
  it("finds the {_name} parameters a template or suffix uses", () => {
    expect(usedParams(DEFAULT_TRACKING_TEMPLATE, "utm_content={_ad}&x={_campaign}", null)).toEqual(["campaign", "ad"]);
    expect(usedParams("{lpurl}?utm_campaign={campaignid}")).toEqual([]);
  });

  const account = { trackingTemplate: DEFAULT_TRACKING_TEMPLATE, finalUrlSuffix: null };
  const base = { trackingTemplate: null, finalUrlSuffix: null, groupParams: {}, groupCount: 2 };

  it("passes when the campaign or every ad group sets them", () => {
    expect(paramGaps({ ...base, customParams: ["campaign"] }, account)).toEqual({ missing: [], partial: [] });
    expect(paramGaps({ ...base, customParams: [], groupParams: { campaign: 2 } }, account)).toEqual({ missing: [], partial: [] });
  });

  it("flags them missing, or set on only some ad groups", () => {
    expect(paramGaps({ ...base, customParams: [] }, account)).toEqual({ missing: ["campaign"], partial: [] });
    expect(paramGaps({ ...base, customParams: [], groupParams: { campaign: 1 } }, account)).toEqual({ missing: [], partial: [{ key: "campaign", groups: 1, of: 2 }] });
    expect(paramGaps({ ...base, customParams: undefined }, account)).toBeNull();
  });

  it("turns Tracking set into a fail or a review", () => {
    const missing = auditSnapshot({
      ...parts,
      campaigns: [{ campaign: { id: "10", name: "au_pmax", advertisingChannelType: "PERFORMANCE_MAX", trackingUrlTemplate: DEFAULT_TRACKING_TEMPLATE } }],
      ad_groups: [],
    });
    expect(campaignRows(missing)[0].cells["Tracking set"]).toEqual({ result: "fail", text: "Template, campaign: {_campaign} not set on the campaign" });
    const someGroups = auditSnapshot({
      ...parts,
      campaigns: [{ campaign: { id: "10", name: "au_brand", advertisingChannelType: "SEARCH" } }],
      ad_groups: [
        { campaign: { id: "10" }, adGroup: { id: "1", urlCustomParameters: [{ key: "_campaign", value: "au_brand" }] } },
        { campaign: { id: "10" }, adGroup: { id: "2", urlCustomParameters: [{ key: "campaign", value: "" }] } },
      ],
    });
    expect(campaignRows(someGroups)[0].cells["Tracking set"]).toEqual({ result: "review", text: "Template, account: {_campaign} set on 1 of 2 ad groups" });
  });
});
