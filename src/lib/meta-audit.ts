// The Meta Campaign Audit: turning Meta's campaigns, ad sets and ads into one
// compact snapshot (parse*), and scoring it against the team's audit list
// (metaAuditChecks). Pure, unit-tested; the GET reads are in meta-audit-read.ts.

export type MetaAuditCampaign = { id: string; name: string; objective: string | null; specialAdCategories: string[]; stopTime: string | null };

export type MetaAuditAdSet = {
  id: string;
  name: string;
  campaignId: string;
  optimizationGoal: string | null;
  hasPixel: boolean;
  // "7-day click, 1-day view" etc., null when Meta didn't say.
  attribution: string | null;
  // Meta's learning_stage_info.status: LEARNING, SUCCESS or FAIL ("Learning limited").
  learning: string | null;
  // No publisher platforms chosen: Advantage+ (automatic) placements.
  autoPlacements: boolean;
  spend7d: number;
  frequency7d: number | null;
};

export type MetaAuditAd = { id: string; name: string; adSetId: string; campaignId: string; status: string; hasUtms: boolean };

export type MetaAuditSnapshot = { campaigns: MetaAuditCampaign[]; adSets: MetaAuditAdSet[]; ads: MetaAuditAd[] };

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const id = (v: unknown) => (typeof v === "string" && /^[0-9]{1,30}$/.test(v) ? v : null);
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function parseCampaign(raw: unknown): MetaAuditCampaign | null {
  const r = obj(raw);
  const cid = id(r?.id);
  if (!r || !cid) return null;
  const cats = Array.isArray(r.special_ad_categories) ? r.special_ad_categories.filter((c): c is string => typeof c === "string" && c !== "NONE").slice(0, 5) : [];
  return {
    id: cid,
    name: str(r.name, 400) || `Campaign ${cid}`,
    objective: str(r.objective, 64) || null,
    specialAdCategories: cats,
    stopTime: str(r.stop_time, 40) || null,
  };
}

// [{event_type: CLICK_THROUGH, window_days: 7}, {event_type: VIEW_THROUGH, window_days: 1}] -> "7-day click, 1-day view".
export function attributionText(spec: unknown): string | null {
  if (!Array.isArray(spec) || !spec.length) return null;
  const names: Record<string, string> = { CLICK_THROUGH: "click", VIEW_THROUGH: "view", ENGAGED_VIDEO_VIEW: "engaged view" };
  const parts = spec
    .map((s) => obj(s))
    .filter((s): s is Record<string, unknown> => !!s && typeof s.event_type === "string" && typeof s.window_days === "number")
    .map((s) => ({ order: ["CLICK_THROUGH", "ENGAGED_VIDEO_VIEW", "VIEW_THROUGH"].indexOf(String(s.event_type)), text: `${s.window_days}-day ${names[String(s.event_type)] ?? String(s.event_type).toLowerCase()}` }))
    .sort((a, b) => a.order - b.order)
    .map((p) => p.text);
  return parts.length ? parts.join(", ") : null;
}

export function parseAdSet(raw: unknown, insights: Map<string, { spend: number; frequency: number | null }>): MetaAuditAdSet | null {
  const r = obj(raw);
  const sid = id(r?.id);
  const cid = id(r?.campaign_id);
  if (!r || !sid || !cid) return null;
  const promoted = obj(r.promoted_object);
  const targeting = obj(r.targeting);
  const learning = obj(r.learning_stage_info);
  const i = insights.get(sid);
  return {
    id: sid,
    name: str(r.name, 400) || `Ad set ${sid}`,
    campaignId: cid,
    optimizationGoal: str(r.optimization_goal, 64) || null,
    hasPixel: Boolean(promoted && (promoted.pixel_id || promoted.offline_conversion_data_set_id || promoted.dataset_id)),
    attribution: attributionText(r.attribution_spec),
    learning: str(learning?.status, 20) || null,
    autoPlacements: !(Array.isArray(targeting?.publisher_platforms) && targeting.publisher_platforms.length > 0),
    spend7d: i?.spend ?? 0,
    frequency7d: i?.frequency ?? null,
  };
}

const UTM = /[?&]?utm_(source|medium|campaign)=/i;

// UTMs in the ad's URL parameters field (url_tags) or in its link.
export function adHasUtms(creative: unknown): boolean {
  const c = obj(creative);
  if (!c) return false;
  if (typeof c.url_tags === "string" && UTM.test(c.url_tags)) return true;
  const story = obj(c.object_story_spec);
  const links = [
    obj(story?.link_data)?.link,
    obj(obj(obj(story?.video_data)?.call_to_action)?.value)?.link,
    ...(Array.isArray(obj(c.asset_feed_spec)?.link_urls) ? (obj(c.asset_feed_spec)!.link_urls as unknown[]).map((l) => obj(l)?.website_url) : []),
  ];
  return links.some((l) => typeof l === "string" && UTM.test(l));
}

export function parseAd(raw: unknown): MetaAuditAd | null {
  const r = obj(raw);
  const aid = id(r?.id);
  const sid = id(r?.adset_id);
  const cid = id(r?.campaign_id);
  if (!r || !aid || !sid || !cid) return null;
  return { id: aid, name: str(r.name, 400) || `Ad ${aid}`, adSetId: sid, campaignId: cid, status: str(r.effective_status, 40) || "UNKNOWN", hasUtms: adHasUtms(r.creative) };
}

// ---------- Scoring ----------

export type MetaAuditResult = "pass" | "fail" | "review" | "na";
export type MetaAuditGroup = "tracking" | "structure" | "delivery" | "settings";

export type MetaAuditCheck = {
  id: string;
  group: MetaAuditGroup;
  label: string;
  result: MetaAuditResult;
  // The headline: "All 12 ads", "3 of 12 ads", ...
  value: string;
  hint: string;
  // What to look at (ad, ad set or campaign names), up to 50.
  items: string[];
};

export const GROUP_TITLES: Record<MetaAuditGroup, string> = {
  tracking: "Tracking and UTMs",
  structure: "Structure",
  delivery: "Delivery and approval",
  settings: "Settings",
};

const CONVERSION_GOALS = new Set(["OFFSITE_CONVERSIONS", "VALUE", "CONVERSIONS"]);
const ISSUE_STATUSES = new Set(["DISAPPROVED", "WITH_ISSUES"]);
const RUNNING_ADS = new Set(["ACTIVE", "WITH_ISSUES", "PENDING_REVIEW", "IN_PROCESS"]);
export const EXPECTED_ATTRIBUTION = "7-day click, 1-day view";
export const MAX_FREQUENCY = 4;
const list = (names: string[]) => names.slice(0, 50);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
// "All 3 ads", but "1 ad" for one.
const allOf = (n: number, w: string) => (n === 1 ? `1 ${w}` : `All ${n} ${w}s`);

// Sectors whose ads usually need one of Meta's special ad categories.
const SPECIAL_SECTORS = new Set(["finance", "real_estate"]);

export function metaAuditChecks(s: MetaAuditSnapshot, o: { sector?: string | null } = {}): MetaAuditCheck[] {
  const out: MetaAuditCheck[] = [];
  const adSetName = new Map(s.adSets.map((a) => [a.id, a.name]));
  const running = s.ads.filter((a) => RUNNING_ADS.has(a.status));

  // Tracking and UTMs
  const noUtm = running.filter((a) => !a.hasUtms);
  out.push({
    id: "utms",
    group: "tracking",
    label: "UTMs on every ad",
    result: !running.length ? "na" : noUtm.length ? "fail" : "pass",
    value: !running.length ? "No running ads" : noUtm.length ? `${noUtm.length} of ${plural(running.length, "ad")} without` : allOf(running.length, "ad"),
    hint: "In the ad's URL parameters (or its link): utm_source, utm_medium and utm_campaign, so GA4 credits Meta.",
    items: list(noUtm.map((a) => `${a.name} (${adSetName.get(a.adSetId) ?? "ad set"})`)),
  });
  const conv = s.adSets.filter((a) => a.optimizationGoal && CONVERSION_GOALS.has(a.optimizationGoal));
  const noPixel = conv.filter((a) => !a.hasPixel);
  out.push({
    id: "pixel",
    group: "tracking",
    label: "Pixel or dataset on conversion ad sets",
    result: !conv.length ? "na" : noPixel.length ? "fail" : "pass",
    value: !conv.length ? "No conversion ad sets" : noPixel.length ? `${noPixel.length} of ${plural(conv.length, "ad set")} without` : allOf(conv.length, "ad set"),
    hint: "Ad sets optimizing for website conversions need the pixel (or a dataset) to see them.",
    items: list(noPixel.map((a) => a.name)),
  });

  // Structure
  const adsPer = new Map<string, number>();
  for (const a of running) adsPer.set(a.adSetId, (adsPer.get(a.adSetId) ?? 0) + 1);
  const offCount = s.adSets.filter((a) => {
    const n = adsPer.get(a.id) ?? 0;
    return n < 3 || n > 6;
  });
  out.push({
    id: "ads_per_set",
    group: "structure",
    label: "3 to 6 ads per ad set",
    result: !s.adSets.length ? "na" : offCount.length ? "review" : "pass",
    value: !s.adSets.length ? "No active ad sets" : offCount.length ? `${offCount.length} of ${plural(s.adSets.length, "ad set")} outside` : allOf(s.adSets.length, "ad set"),
    hint: "Enough ads for Meta to test, few enough that each gets spend.",
    items: list(offCount.map((a) => `${a.name}: ${plural(adsPer.get(a.id) ?? 0, "ad")}`)),
  });
  const limited = s.adSets.filter((a) => a.learning === "FAIL");
  out.push({
    id: "learning",
    group: "structure",
    label: "Not stuck in Learning limited",
    result: !s.adSets.length ? "na" : limited.length ? "review" : "pass",
    value: !s.adSets.length ? "No active ad sets" : limited.length ? plural(limited.length, "ad set") : "None",
    hint: "Learning limited ad sets get too few results to settle: combine ad sets, widen the audience or raise the budget.",
    items: list(limited.map((a) => a.name)),
  });
  const badNames = s.campaigns.filter((c) => !c.name.includes("_"));
  out.push({
    id: "naming",
    group: "structure",
    label: "Campaign names use underscores",
    result: !s.campaigns.length ? "na" : badNames.length ? "fail" : "pass",
    value: !s.campaigns.length ? "No active campaigns" : badNames.length ? `${badNames.length} of ${plural(s.campaigns.length, "campaign")}` : allOf(s.campaigns.length, "campaign"),
    hint: "The team's naming, as on Google Ads, so utm_campaign values stay clean.",
    items: list(badNames.map((c) => c.name)),
  });

  // Delivery and approval
  const issues = s.ads.filter((a) => ISSUE_STATUSES.has(a.status));
  out.push({
    id: "approval",
    group: "delivery",
    label: "No disapproved or limited ads",
    result: !s.ads.length ? "na" : issues.length ? "fail" : "pass",
    value: !s.ads.length ? "No ads" : issues.length ? plural(issues.length, "ad") : "None",
    hint: "Disapproved ads don't run; ads with issues may run less. See why in Ads Manager.",
    items: list(issues.map((a) => `${a.name}: ${a.status === "DISAPPROVED" ? "disapproved" : "has issues"}`)),
  });
  const tired = s.adSets.filter((a) => a.frequency7d !== null && a.frequency7d > MAX_FREQUENCY);
  out.push({
    id: "frequency",
    group: "delivery",
    label: `Frequency ${MAX_FREQUENCY} or under (last 7 days)`,
    result: !s.adSets.length ? "na" : tired.length ? "review" : "pass",
    value: !s.adSets.length ? "No active ad sets" : tired.length ? plural(tired.length, "ad set") : "All under",
    hint: "The same people seeing the ads too often: refresh the ads or widen the audience.",
    items: list(tired.map((a) => `${a.name}: ${a.frequency7d!.toFixed(1)}`)),
  });
  const idle = s.adSets.filter((a) => a.spend7d <= 0);
  out.push({
    id: "spending",
    group: "delivery",
    label: "Active ad sets spending",
    result: !s.adSets.length ? "na" : idle.length ? "review" : "pass",
    value: !s.adSets.length ? "No active ad sets" : idle.length ? `${idle.length} with no spend in 7 days` : "All spending",
    hint: "An active ad set that spent nothing lately may have a budget, audience or approval problem.",
    items: list(idle.map((a) => a.name)),
  });

  // Settings
  const otherAttr = s.adSets.filter((a) => a.attribution !== null && a.attribution !== EXPECTED_ATTRIBUTION);
  out.push({
    id: "attribution",
    group: "settings",
    label: `Attribution: ${EXPECTED_ATTRIBUTION}`,
    result: !s.adSets.length ? "na" : otherAttr.length ? "review" : "pass",
    value: !s.adSets.length ? "No active ad sets" : otherAttr.length ? `${otherAttr.length} of ${plural(s.adSets.length, "ad set")} differ` : allOf(s.adSets.length, "ad set"),
    hint: "Meta's standard window, so results compare across ad sets and clients.",
    items: list(otherAttr.map((a) => `${a.name}: ${a.attribution}`)),
  });
  const manual = s.adSets.filter((a) => !a.autoPlacements);
  out.push({
    id: "placements",
    group: "settings",
    label: "Advantage+ placements",
    result: !s.adSets.length ? "na" : manual.length ? "review" : "pass",
    value: !s.adSets.length ? "No active ad sets" : manual.length ? `${manual.length} with manual placements` : allOf(s.adSets.length, "ad set"),
    hint: "Letting Meta place ads usually lowers costs; manual placements are fine when chosen on purpose.",
    items: list(manual.map((a) => a.name)),
  });
  const withCat = s.campaigns.filter((c) => c.specialAdCategories.length);
  const needs = o.sector ? SPECIAL_SECTORS.has(o.sector) : false;
  const missing = needs ? s.campaigns.filter((c) => !c.specialAdCategories.length) : [];
  out.push({
    id: "special_category",
    group: "settings",
    label: "Special ad category when needed",
    result: !s.campaigns.length ? "na" : missing.length ? "review" : withCat.length ? "pass" : "na",
    value: !s.campaigns.length
      ? "No active campaigns"
      : missing.length
        ? `${missing.length} of ${plural(s.campaigns.length, "campaign")} without one`
        : withCat.length
          ? `${plural(withCat.length, "campaign")} set`
          : "None set",
    hint: "Ads about credit, jobs, housing or social issues must set one. Reviewed for clients in finance or real estate.",
    items: list(missing.length ? missing.map((c) => c.name) : withCat.map((c) => `${c.name}: ${c.specialAdCategories.join(", ").toLowerCase()}`)),
  });
  const ending = s.campaigns.filter((c) => c.stopTime);
  out.push({
    id: "end_date",
    group: "settings",
    label: "No end date",
    result: !s.campaigns.length ? "na" : ending.length ? "review" : "pass",
    value: !s.campaigns.length ? "No active campaigns" : ending.length ? plural(ending.length, "campaign") : "None set",
    hint: "An end date stops a campaign on its own; fine for a promotion, a surprise for an always-on one.",
    items: list(ending.map((c) => `${c.name}: ends ${c.stopTime!.slice(0, 10)}`)),
  });
  return out;
}

export function auditTotals(checks: MetaAuditCheck[]): Record<MetaAuditResult, number> {
  const t: Record<MetaAuditResult, number> = { pass: 0, fail: 0, review: 0, na: 0 };
  for (const c of checks) t[c.result]++;
  return t;
}

export function metaAuditCsv(checks: MetaAuditCheck[]): Record<string, string>[] {
  const words: Record<MetaAuditResult, string> = { pass: "Pass", fail: "Fail", review: "Review", na: "N/A" };
  return checks.map((c) => ({ Group: GROUP_TITLES[c.group], Check: c.label, Result: words[c.result], Value: c.value, "To look at": c.items.join("; ") }));
}
