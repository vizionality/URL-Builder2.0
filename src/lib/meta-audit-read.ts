import { metaGet } from "@/lib/meta-api";
import { parseAd, parseAdSet, parseCampaign, type MetaAuditSnapshot } from "@/lib/meta-audit";

// Reads an ad account's active campaigns, ad sets and ads, and each ad set's
// last 7 days, for the Meta Campaign Audit. GET only, up to 5 pages of each.
const PAGES = 5;

async function all(path: string, params: Record<string, string>, token: string, appSecret: string): Promise<unknown[]> {
  const out: unknown[] = [];
  let after: string | null = null;
  for (let page = 0; page < PAGES; page++) {
    const body = await metaGet(path, { ...params, limit: "200", ...(after ? { after } : {}) }, token, appSecret);
    if (Array.isArray(body.data)) out.push(...body.data);
    const paging = body.paging as { cursors?: { after?: unknown }; next?: unknown } | undefined;
    after = paging?.next && typeof paging.cursors?.after === "string" ? paging.cursors.after : null;
    if (!after) break;
  }
  return out;
}

const ACTIVE = JSON.stringify(["ACTIVE"]);
const AD_STATUSES = JSON.stringify(["ACTIVE", "WITH_ISSUES", "DISAPPROVED", "PENDING_REVIEW", "IN_PROCESS"]);

export async function readMetaAudit(adAccountId: string, token: string, appSecret: string): Promise<MetaAuditSnapshot> {
  const act = `act_${adAccountId}`;
  const [campaigns, adSets, ads, insights] = await Promise.all([
    all(`${act}/campaigns`, { fields: "id,name,objective,special_ad_categories,stop_time", effective_status: ACTIVE }, token, appSecret),
    all(
      `${act}/adsets`,
      {
        fields: "id,name,campaign_id,optimization_goal,promoted_object,attribution_spec,learning_stage_info,targeting{publisher_platforms}",
        effective_status: ACTIVE,
      },
      token,
      appSecret
    ),
    all(
      `${act}/ads`,
      {
        fields:
          "id,name,adset_id,campaign_id,effective_status,creative{url_tags,object_story_spec{link_data{link},video_data{call_to_action{value{link}}}},asset_feed_spec{link_urls{website_url}}}",
        effective_status: AD_STATUSES,
      },
      token,
      appSecret
    ),
    all(`${act}/insights`, { level: "adset", date_preset: "last_7d", fields: "adset_id,spend,frequency" }, token, appSecret),
  ]);
  const byAdSet = new Map<string, { spend: number; frequency: number | null }>();
  for (const raw of insights) {
    const r = raw as Record<string, unknown>;
    if (typeof r.adset_id !== "string") continue;
    const spend = Number(r.spend);
    const frequency = Number(r.frequency);
    byAdSet.set(r.adset_id, { spend: Number.isFinite(spend) ? spend : 0, frequency: Number.isFinite(frequency) ? frequency : null });
  }
  return {
    campaigns: campaigns.map(parseCampaign).filter((c): c is NonNullable<typeof c> => !!c),
    adSets: adSets.map((a) => parseAdSet(a, byAdSet)).filter((a): a is NonNullable<typeof a> => !!a),
    ads: ads.map(parseAd).filter((a): a is NonNullable<typeof a> => !!a),
  };
}
