import { addDays, daysBetween } from "@/lib/dates";
import { metaGet } from "@/lib/meta-api";

// Daily campaign results from the Meta Insights API (GET only), one row per
// campaign per day, in the ad account's time zone and currency.

export type MetaDailyRow = {
  date: string;
  campaignId: string;
  campaignName: string;
  objective: string | null;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  leads: number;
  purchases: number;
  purchaseValue: number;
  actions: Record<string, number>;
};

export const INSIGHT_FIELDS = [
  "campaign_id",
  "campaign_name",
  "objective",
  "spend",
  "impressions",
  "reach",
  "clicks",
  "inline_link_clicks",
  "actions",
  "action_values",
].join(",");

// Meta counts the same purchase or lead under several action types (on Meta,
// through the pixel, all of them). The first one present is used, so nothing
// is counted twice.
const PURCHASE_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase", "onsite_web_purchase"];
const LEAD_TYPES = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"];
const MAX_ACTION_TYPES = 60;

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function actionMap(list: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Array.isArray(list)) return out;
  for (const a of list) {
    if (Object.keys(out).length >= MAX_ACTION_TYPES) break;
    const type = a && typeof a === "object" ? (a as Record<string, unknown>).action_type : null;
    if (typeof type !== "string" || !/^[a-z0-9_.:-]{1,80}$/i.test(type)) continue;
    out[type] = num((a as Record<string, unknown>).value);
  }
  return out;
}

function firstOf(map: Record<string, number>, types: string[]): number {
  for (const t of types) if (t in map) return map[t];
  return 0;
}

export function parseInsightRow(raw: unknown): MetaDailyRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const date = typeof r.date_start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date_start) ? r.date_start : null;
  const campaignId = typeof r.campaign_id === "string" && /^[0-9]{1,30}$/.test(r.campaign_id) ? r.campaign_id : null;
  if (!date || !campaignId) return null;
  const actions = actionMap(r.actions);
  const values = actionMap(r.action_values);
  return {
    date,
    campaignId,
    campaignName: typeof r.campaign_name === "string" && r.campaign_name.trim() ? r.campaign_name.trim().slice(0, 400) : `Campaign ${campaignId}`,
    objective: typeof r.objective === "string" ? r.objective.slice(0, 64) : null,
    spend: num(r.spend),
    impressions: Math.round(num(r.impressions)),
    reach: Math.round(num(r.reach)),
    clicks: Math.round(num(r.clicks)),
    linkClicks: Math.round(num(r.inline_link_clicks)),
    leads: firstOf(actions, LEAD_TYPES),
    purchases: firstOf(actions, PURCHASE_TYPES),
    purchaseValue: firstOf(values, PURCHASE_TYPES),
    actions,
  };
}

// Splits a date range into pieces of at most `days` days, oldest first.
export function dateChunks(since: string, until: string, days = 30): { since: string; until: string }[] {
  const out: { since: string; until: string }[] = [];
  for (let s = since; daysBetween(s, until) >= 0; s = addDays(s, days)) {
    const e = addDays(s, days - 1);
    out.push({ since: s, until: daysBetween(e, until) < 0 ? until : e });
  }
  return out;
}

const MAX_PAGES = 20;

// Every campaign's daily results for the account in [since, until].
export async function fetchCampaignDaily(
  adAccountId: string,
  since: string,
  until: string,
  token: string,
  appSecret: string
): Promise<MetaDailyRow[]> {
  const rows: MetaDailyRow[] = [];
  for (const range of dateChunks(since, until)) {
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const params: Record<string, string> = {
        level: "campaign",
        time_increment: "1",
        time_range: JSON.stringify(range),
        fields: INSIGHT_FIELDS,
        limit: "500",
      };
      if (after) params.after = after;
      const body = await metaGet(`act_${adAccountId}/insights`, params, token, appSecret);
      for (const raw of Array.isArray(body.data) ? body.data : []) {
        const row = parseInsightRow(raw);
        if (row) rows.push(row);
      }
      const paging = body.paging as { cursors?: { after?: unknown }; next?: unknown } | undefined;
      after = paging?.next && typeof paging.cursors?.after === "string" ? paging.cursors.after : null;
      if (!after) break;
    }
  }
  return rows;
}

// How far back to read: 90 days the first time, 30 once a week (Meta keeps
// adding conversions for up to 28 days after a click), else the last 7.
export function syncWindow(
  today: string,
  state: { synced_at: string | null; full_synced_at: string | null } | null,
  now = Date.now()
): { since: string; until: string; full: boolean } {
  if (!state?.synced_at) return { since: addDays(today, -89), until: today, full: true };
  const full = !state.full_synced_at || now - Date.parse(state.full_synced_at) > 7 * 86_400_000;
  return { since: addDays(today, full ? -29 : -6), until: today, full };
}

// ---------- Where and who (breakdowns, account level) ----------

export type BreakdownKind = "placement" | "age_gender" | "region";
export const BREAKDOWN_KINDS: BreakdownKind[] = ["placement", "age_gender", "region"];

const BREAKDOWN_PARAM: Record<BreakdownKind, string> = {
  placement: "publisher_platform,platform_position",
  age_gender: "age,gender",
  region: "region",
};

export type MetaBreakdownRow = {
  date: string;
  kind: BreakdownKind;
  key: string;
  spend: number;
  impressions: number;
  linkClicks: number;
  leads: number;
  purchases: number;
  purchaseValue: number;
};

const part = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\|/g, "/").slice(0, 70) : "");

// The segment's key: "facebook|feed", "25-34|female" or the region's name.
export function breakdownKey(kind: BreakdownKind, r: Record<string, unknown>): string | null {
  const key =
    kind === "placement"
      ? [part(r.publisher_platform), part(r.platform_position)].filter(Boolean).join("|")
      : kind === "age_gender"
        ? [part(r.age), part(r.gender)].filter(Boolean).join("|")
        : part(r.region);
  return key || null;
}

export function parseBreakdownRow(kind: BreakdownKind, raw: unknown): MetaBreakdownRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const date = typeof r.date_start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date_start) ? r.date_start : null;
  const key = breakdownKey(kind, r);
  if (!date || !key) return null;
  const actions = actionMap(r.actions);
  const values = actionMap(r.action_values);
  return {
    date,
    kind,
    key,
    spend: num(r.spend),
    impressions: Math.round(num(r.impressions)),
    linkClicks: Math.round(num(r.inline_link_clicks)),
    leads: firstOf(actions, LEAD_TYPES),
    purchases: firstOf(actions, PURCHASE_TYPES),
    purchaseValue: firstOf(values, PURCHASE_TYPES),
  };
}

// The account's daily results split one way, in [since, until] (GET only).
export async function fetchBreakdownDaily(
  adAccountId: string,
  kind: BreakdownKind,
  since: string,
  until: string,
  token: string,
  appSecret: string
): Promise<MetaBreakdownRow[]> {
  const rows: MetaBreakdownRow[] = [];
  for (const range of dateChunks(since, until)) {
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const params: Record<string, string> = {
        level: "account",
        time_increment: "1",
        time_range: JSON.stringify(range),
        breakdowns: BREAKDOWN_PARAM[kind],
        fields: "spend,impressions,inline_link_clicks,actions,action_values",
        limit: "500",
      };
      if (after) params.after = after;
      const body = await metaGet(`act_${adAccountId}/insights`, params, token, appSecret);
      for (const raw of Array.isArray(body.data) ? body.data : []) {
        const row = parseBreakdownRow(kind, raw);
        if (row) rows.push(row);
      }
      const paging = body.paging as { cursors?: { after?: unknown }; next?: unknown } | undefined;
      after = paging?.next && typeof paging.cursors?.after === "string" ? paging.cursors.after : null;
      if (!after) break;
    }
  }
  return rows;
}
