// Google Ad Grants structure checks: the account's enabled Search campaigns
// against the program's structure rules, from a snapshot the nightly sync
// reads (SELECT only, Ad Grants accounts only). Pure, unit-tested
// (test/ad-grants-structure.test.ts): the queries, reading Google's answers
// into a small snapshot, and the checks on read.
//
// Google's rules (checked December 2026, GRANT_LINKS in lib/ad-grants.ts):
// keywords with a Quality Score of 1 or 2 must be paused ("no score" is
// exempt); no single-word keywords (own brand names, recognized medical
// conditions and a few others allowed); at least 2 ad groups a campaign and 2
// sitelinks; ads shown only where the organization works (location targeting);
// a $2.00 max cost per click under manual bidding and Maximize clicks, lifted
// for Maximize conversions, Target CPA and Target ROAS. 2 ads an ad group is
// Google's advice, not a rule any more.

import { selectingFilters } from "@/lib/campaign-audit";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export const MAX_CPC_MICROS = 2_000_000;
// How many keywords of each kind the snapshot keeps to list; the counts stay whole.
export const MAX_LISTED = 100;

// Bidding where Google lifts the $2 cap.
const UNCAPPED: ReadonlySet<string> = new Set(["MAXIMIZE_CONVERSIONS", "TARGET_CPA", "TARGET_ROAS", "MAXIMIZE_CONVERSION_VALUE"]);
const MANUAL: ReadonlySet<string> = new Set(["MANUAL_CPC", "ENHANCED_CPC"]);

const LIVE = "campaign.status = 'ENABLED' AND campaign.advertising_channel_type = 'SEARCH'";

export type StructurePart = "campaigns" | "ad_groups" | "ads" | "keywords" | "sitelinks" | "account_sitelinks" | "locations";

// Every field a read filters on is selected too: Google refuses the query
// otherwise (EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE).
const WRITTEN: Record<StructurePart, string> = {
  campaigns: `SELECT campaign.id, campaign.name, campaign.bidding_strategy_type, campaign.target_spend.cpc_bid_ceiling_micros FROM campaign WHERE ${LIVE}`,
  ad_groups: `SELECT campaign.id, ad_group.id, ad_group.name, ad_group.cpc_bid_micros FROM ad_group WHERE ${LIVE} AND ad_group.status = 'ENABLED'`,
  ads: `SELECT ad_group.id, ad_group_ad.ad.id FROM ad_group_ad WHERE ${LIVE} AND ad_group.status = 'ENABLED' AND ad_group_ad.status = 'ENABLED'`,
  keywords:
    "SELECT campaign.id, ad_group.id, ad_group.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, " +
    `ad_group_criterion.quality_info.quality_score FROM keyword_view WHERE ${LIVE} AND ad_group.status = 'ENABLED' ` +
    "AND ad_group_criterion.status = 'ENABLED' AND ad_group_criterion.negative = FALSE",
  sitelinks: `SELECT campaign.id, asset.id FROM campaign_asset WHERE ${LIVE} AND campaign_asset.field_type = 'SITELINK' AND campaign_asset.status = 'ENABLED'`,
  account_sitelinks: "SELECT asset.id FROM customer_asset WHERE customer_asset.field_type = 'SITELINK' AND customer_asset.status = 'ENABLED'",
  locations:
    `SELECT campaign.id, campaign_criterion.criterion_id FROM campaign_criterion WHERE ${LIVE} ` +
    "AND campaign_criterion.type IN ('LOCATION', 'PROXIMITY') AND campaign_criterion.negative = FALSE",
};
export const STRUCTURE_QUERIES = Object.fromEntries(
  Object.entries(WRITTEN).map(([part, q]) => [part, selectingFilters(q)])
) as Record<StructurePart, string>;

export type SnapshotKeyword = { campaignId: string; adGroup: string; text: string; matchType: string | null; qualityScore: number | null };

export type StructureSnapshot = {
  campaigns: {
    id: string;
    name: string;
    bidding: string | null;
    // Maximize clicks' bid limit, in micros; null when none is set.
    cpcCeilingMicros: number | null;
    adGroups: number;
    sitelinks: number;
    locations: number;
  }[];
  // Ad groups with fewer than 2 ads, or a manual bid over the cap.
  adGroups: { campaignId: string; name: string; ads: number; cpcBidMicros: number | null; overCap: boolean }[];
  accountSitelinks: number;
  keywords: number;
  lowQuality: SnapshotKeyword[];
  lowQualityCount: number;
  singleWord: SnapshotKeyword[];
  singleWordCount: number;
};

// A keyword of one word, its match type's brackets, quotes and + left out.
export function isSingleWord(text: string): boolean {
  const words = text.replace(/[[\]"+]/g, " ").trim().split(/\s+/).filter(Boolean);
  return words.length === 1;
}

const idOf = (r: Json, key: string, field = "id") => str(obj(r[key])?.[field]);

// Reads Google's answers (one result list a part) into the snapshot.
export function structureSnapshot(parts: Record<StructurePart, Json[]>): StructureSnapshot {
  const campaigns = new Map<string, StructureSnapshot["campaigns"][number]>();
  for (const r of parts.campaigns) {
    const c = obj(r.campaign);
    const id = idOf(r, "campaign");
    if (!c || !id) continue;
    campaigns.set(id, {
      id,
      name: str(c.name) ?? id,
      bidding: str(c.biddingStrategyType),
      cpcCeilingMicros: num(obj(c.targetSpend)?.cpcBidCeilingMicros),
      adGroups: 0,
      sitelinks: 0,
      locations: 0,
    });
  }

  const ads = new Map<string, number>();
  for (const r of parts.ads) {
    const id = idOf(r, "adGroup");
    if (id) ads.set(id, (ads.get(id) ?? 0) + 1);
  }
  const adGroups: StructureSnapshot["adGroups"] = [];
  for (const r of parts.ad_groups) {
    const g = obj(r.adGroup);
    const id = idOf(r, "adGroup");
    const c = campaigns.get(idOf(r, "campaign") ?? "");
    if (!g || !id || !c) continue;
    c.adGroups++;
    const n = ads.get(id) ?? 0;
    const bid = num(g.cpcBidMicros);
    const overCap = MANUAL.has(c.bidding ?? "") && bid !== null && bid > MAX_CPC_MICROS;
    if ((n < 2 || overCap) && adGroups.length < 500) adGroups.push({ campaignId: c.id, name: str(g.name) ?? id, ads: n, cpcBidMicros: bid, overCap });
  }

  const sitelinks = new Map<string, Set<string>>();
  for (const r of parts.sitelinks) {
    const c = idOf(r, "campaign");
    const a = idOf(r, "asset");
    if (c && a) sitelinks.set(c, (sitelinks.get(c) ?? new Set()).add(a));
  }
  for (const [id, set] of sitelinks) {
    const c = campaigns.get(id);
    if (c) c.sitelinks = set.size;
  }
  for (const r of parts.locations) {
    const c = campaigns.get(idOf(r, "campaign") ?? "");
    if (c) c.locations++;
  }

  const lowQuality: SnapshotKeyword[] = [];
  const singleWord: SnapshotKeyword[] = [];
  let lowQualityCount = 0;
  let singleWordCount = 0;
  let keywords = 0;
  for (const r of parts.keywords) {
    const crit = obj(r.adGroupCriterion);
    const text = str(obj(crit?.keyword)?.text);
    const campaignId = idOf(r, "campaign");
    if (!crit || !text || !campaignId || !campaigns.has(campaignId)) continue;
    keywords++;
    const k: SnapshotKeyword = {
      campaignId,
      adGroup: str(obj(r.adGroup)?.name) ?? "",
      text,
      matchType: str(obj(crit.keyword)?.matchType),
      qualityScore: num(obj(crit.qualityInfo)?.qualityScore),
    };
    if (k.qualityScore !== null && k.qualityScore <= 2) {
      lowQualityCount++;
      if (lowQuality.length < MAX_LISTED) lowQuality.push(k);
    }
    if (isSingleWord(text)) {
      singleWordCount++;
      if (singleWord.length < MAX_LISTED) singleWord.push(k);
    }
  }

  const accountSitelinks = new Set(parts.account_sitelinks.map((r) => idOf(r, "asset")).filter(Boolean)).size;
  return {
    campaigns: [...campaigns.values()],
    adGroups,
    accountSitelinks,
    keywords,
    lowQuality,
    lowQualityCount,
    singleWord,
    singleWordCount,
  };
}

export type CheckId = "quality" | "single_word" | "ad_groups" | "sitelinks" | "locations" | "max_cpc" | "ads";

export type StructureCheck = {
  id: CheckId;
  title: string;
  // rule: Google can deactivate the account; advice: Google recommends it.
  kind: "rule" | "advice";
  ok: boolean;
  summary: string;
  // What to fix, up to MAX_LISTED lines.
  items: string[];
  more: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

function keywordLine(k: SnapshotKeyword, campaigns: Map<string, string>, withScore: boolean): string {
  const where = [campaigns.get(k.campaignId), k.adGroup].filter(Boolean).join(" > ");
  return `${k.text}${withScore ? ` (Quality Score ${k.qualityScore})` : ""}${where ? `, in ${where}` : ""}`;
}

// The checks on a snapshot. usd: the account bills in US dollars (the $2 cap
// is in dollars; other currencies skip that check).
export function structureChecks(s: StructureSnapshot, o: { usd: boolean }): StructureCheck[] {
  const names = new Map(s.campaigns.map((c) => [c.id, c.name]));
  const list = <T>(rows: T[], line: (r: T) => string) => ({ items: rows.slice(0, MAX_LISTED).map(line), more: Math.max(0, rows.length - MAX_LISTED) });
  const checks: StructureCheck[] = [];

  checks.push({
    id: "quality",
    title: "No keywords with a Quality Score of 1 or 2",
    kind: "rule",
    ok: s.lowQualityCount === 0,
    summary: s.lowQualityCount
      ? `${plural(s.lowQualityCount, "keyword")} with a Quality Score of 1 or 2: pause or remove them.`
      : `None of the ${plural(s.keywords, "active keyword")} has a Quality Score of 1 or 2.`,
    items: s.lowQuality.map((k) => keywordLine(k, names, true)),
    more: s.lowQualityCount - s.lowQuality.length,
  });

  checks.push({
    id: "single_word",
    title: "No single-word keywords",
    kind: "rule",
    ok: s.singleWordCount === 0,
    summary: s.singleWordCount
      ? `${plural(s.singleWordCount, "keyword")} of one word. Pause them unless they're the organization's own brand name or another exception Google allows.`
      : "Every active keyword has more than one word.",
    items: s.singleWord.map((k) => keywordLine(k, names, false)),
    more: s.singleWordCount - s.singleWord.length,
  });

  const fewGroups = s.campaigns.filter((c) => c.adGroups < 2);
  checks.push({
    id: "ad_groups",
    title: "At least 2 ad groups in each campaign",
    kind: "rule",
    ok: fewGroups.length === 0,
    summary: fewGroups.length
      ? `${plural(fewGroups.length, "campaign")} with fewer than 2 active ad groups.`
      : `Each of the ${plural(s.campaigns.length, "active Search campaign")} has 2 or more.`,
    ...list(fewGroups, (c) => `${c.name}: ${plural(c.adGroups, "ad group")}`),
  });

  // Account sitelinks show on every campaign, beside its own.
  const fewLinks = s.campaigns.filter((c) => c.sitelinks + s.accountSitelinks < 2);
  checks.push({
    id: "sitelinks",
    title: "At least 2 sitelinks",
    kind: "rule",
    ok: fewLinks.length === 0,
    summary: fewLinks.length
      ? `${plural(fewLinks.length, "campaign")} with fewer than 2 sitelinks (its own and the account's).`
      : s.accountSitelinks >= 2
        ? `The account has ${plural(s.accountSitelinks, "sitelink")}, which every campaign shows.`
        : "Every campaign has 2 or more.",
    ...list(fewLinks, (c) => `${c.name}: ${plural(c.sitelinks + s.accountSitelinks, "sitelink")}`),
  });

  const noPlace = s.campaigns.filter((c) => c.locations === 0);
  checks.push({
    id: "locations",
    title: "Location targeting set",
    kind: "rule",
    ok: noPlace.length === 0,
    summary: noPlace.length
      ? `${plural(noPlace.length, "campaign")} without location targeting: show ads only where the organization works.`
      : "Every campaign targets locations.",
    ...list(noPlace, (c) => c.name),
  });

  if (o.usd) {
    const overBids = s.adGroups.filter((g) => g.overCap);
    const overCeilings = s.campaigns.filter(
      (c) => c.bidding === "TARGET_SPEND" && (c.cpcCeilingMicros === null || c.cpcCeilingMicros > MAX_CPC_MICROS)
    );
    const lines = [
      ...overCeilings.map((c) =>
        c.cpcCeilingMicros === null ? `${c.name}: Maximize clicks without a bid limit` : `${c.name}: bid limit ${dollars(c.cpcCeilingMicros)}`
      ),
      ...overBids.map((g) => `${names.get(g.campaignId) ?? ""} > ${g.name}: max CPC ${dollars(g.cpcBidMicros!)}`),
    ];
    const uncapped = s.campaigns.filter((c) => UNCAPPED.has(c.bidding ?? "")).length;
    checks.push({
      id: "max_cpc",
      title: "Max cost per click of $2.00",
      kind: "rule",
      ok: lines.length === 0,
      summary: lines.length
        ? "Over the $2.00 cap. Google allows more only with Maximize conversions, Target CPA or Target ROAS."
        : uncapped
          ? `No bid over $2.00. ${plural(uncapped, "campaign")} use conversion-based bidding, where Google lifts the cap.`
          : "No bid over $2.00.",
      items: lines.slice(0, MAX_LISTED),
      more: Math.max(0, lines.length - MAX_LISTED),
    });
  }

  const fewAds = s.adGroups.filter((g) => g.ads < 2);
  checks.push({
    id: "ads",
    title: "2 or more ads in each ad group",
    kind: "advice",
    ok: fewAds.length === 0,
    summary: fewAds.length ? `${plural(fewAds.length, "ad group")} with fewer than 2 active ads. Google recommends at least 2.` : "Every ad group has 2 or more ads.",
    ...list(fewAds, (g) => `${names.get(g.campaignId) ?? ""} > ${g.name}: ${plural(g.ads, "ad")}`),
  });

  return checks;
}

// What Ad Grants Health gets: the checks on the last snapshot; waiting before
// the first read (with the error of one that failed); setup before the
// 20261217 migration.
export type StructureState =
  | { state: "setup" }
  | { state: "waiting"; error: string | null }
  | { state: "ok"; readAt: string | null; error: string | null; campaigns: number; checks: StructureCheck[] };
