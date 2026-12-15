// Google Ads audience results for the Audiences page: the queries the nightly
// sync runs (SELECT only), reading Google's answers into rows, and the report
// on read. Pure, unit-tested (test/ads-audiences.test.ts).
//
// Parts: audiences added to ad groups (ad_group_audience_view) and to whole
// campaigns (campaign_audience_view): remarketing and customer lists,
// interest and in-market segments, custom and combined audiences; results by
// age (age_range_view) and gender (gender_view); and the account's audience
// lists (user_list), used or not. Performance Max and Smart campaigns give no
// results per audience.
import { isIsoDate } from "@/lib/dates";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

export type AudiencePart = "ad_group" | "campaign" | "age" | "gender";
export const AUDIENCE_PARTS: readonly AudiencePart[] = ["ad_group", "campaign", "age", "gender"];

const METRICS = "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value";

// One part's query for [start, end]. `plain` leaves out display_name, for an
// API version that won't take it there (the name then falls back to the type).
export function audienceQuery(part: AudiencePart, start: string, end: string, plain = false): string {
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new Error("Invalid date range.");
  const where = `WHERE segments.date BETWEEN '${start}' AND '${end}' AND metrics.impressions > 0`;
  const base = "SELECT segments.date, campaign.id, campaign.name, campaign.advertising_channel_type,";
  switch (part) {
    case "ad_group":
      return `${base} ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.type,${plain ? "" : " ad_group_criterion.display_name,"} ${METRICS} FROM ad_group_audience_view ${where}`;
    case "campaign":
      return `${base} campaign_criterion.criterion_id, campaign_criterion.type,${plain ? "" : " campaign_criterion.display_name,"} ${METRICS} FROM campaign_audience_view ${where}`;
    case "age":
      return `${base} ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.age_range.type, ${METRICS} FROM age_range_view ${where}`;
    case "gender":
      return `${base} ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.gender.type, ${METRICS} FROM gender_view ${where}`;
  }
}

export const USER_LIST_QUERY =
  "SELECT user_list.id, user_list.name, user_list.type, user_list.membership_status, user_list.size_for_search, user_list.size_for_display FROM user_list LIMIT 2000";

export type AudienceDailyRow = {
  part: AudiencePart;
  date: string;
  campaign_id: string;
  campaign_name: string;
  channel_type: string | null;
  // "" for campaign-level audiences.
  ad_group_id: string;
  criterion_id: string;
  // USER_LIST, USER_INTEREST, CUSTOM_AUDIENCE, COMBINED_AUDIENCE, AGE_RANGE, GENDER, ...
  criterion_type: string | null;
  name: string;
  cost_micros: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversions_value: number;
};

const AGE: Record<string, string> = {
  AGE_RANGE_18_24: "18-24",
  AGE_RANGE_25_34: "25-34",
  AGE_RANGE_35_44: "35-44",
  AGE_RANGE_45_54: "45-54",
  AGE_RANGE_55_64: "55-64",
  AGE_RANGE_65_UP: "65+",
  AGE_RANGE_UNDETERMINED: "Unknown",
};
const GENDER: Record<string, string> = { MALE: "Male", FEMALE: "Female", UNDETERMINED: "Unknown" };

export const CRITERION_LABELS: Record<string, string> = {
  USER_LIST: "Your data (remarketing or customer list)",
  USER_INTEREST: "Interest or in-market segment",
  CUSTOM_AUDIENCE: "Custom segment",
  COMBINED_AUDIENCE: "Combined segment",
  LIFE_EVENT: "Life event",
  AGE_RANGE: "Age",
  GENDER: "Gender",
};

export function criterionLabel(type: string | null): string {
  return (type && CRITERION_LABELS[type]) || "Audience";
}

// Google's answers for one part into rows, one per day, campaign, ad group
// and audience (repeats summed).
export function toAudienceRows(part: AudiencePart, results: Json[]): AudienceDailyRow[] {
  const byKey = new Map<string, AudienceDailyRow>();
  for (const r of results) {
    const date = str(obj(r.segments)?.date);
    const c = obj(r.campaign);
    const campaignId = str(c?.id);
    const crit = obj(part === "campaign" ? r.campaignCriterion : r.adGroupCriterion);
    const criterionId = str(crit?.criterionId);
    if (!isIsoDate(date) || !campaignId || !crit || !criterionId) continue;
    const adGroupId = part === "campaign" ? "" : (str(obj(r.adGroup)?.id) ?? "");
    const type = part === "age" ? "AGE_RANGE" : part === "gender" ? "GENDER" : str(crit.type);
    const name =
      part === "age"
        ? (AGE[str(obj(crit.ageRange)?.type) ?? ""] ?? "Unknown")
        : part === "gender"
          ? (GENDER[str(obj(crit.gender)?.type) ?? ""] ?? "Unknown")
          : (str(crit.displayName) ?? `${criterionLabel(type)} ${criterionId}`);
    const m = obj(r.metrics) ?? {};
    const key = `${date}|${campaignId}|${adGroupId}|${criterionId}`;
    const row = byKey.get(key) ?? {
      part,
      date,
      campaign_id: campaignId,
      campaign_name: str(c?.name) ?? campaignId,
      channel_type: str(c?.advertisingChannelType),
      ad_group_id: adGroupId,
      criterion_id: criterionId,
      criterion_type: type,
      name: name.slice(0, 300),
      cost_micros: 0,
      impressions: 0,
      clicks: 0,
      conversions: 0,
      conversions_value: 0,
    };
    row.cost_micros += num(m.costMicros);
    row.impressions += num(m.impressions);
    row.clicks += num(m.clicks);
    row.conversions += num(m.conversions);
    row.conversions_value += num(m.conversionsValue);
    byKey.set(key, row);
  }
  return [...byKey.values()];
}

export type UserListRow = { list_id: string; name: string; list_type: string | null; status: string | null; size_search: number | null; size_display: number | null };

export function toUserLists(results: Json[]): UserListRow[] {
  const out: UserListRow[] = [];
  for (const r of results) {
    const u = obj(r.userList);
    const id = str(u?.id);
    if (!u || !id) continue;
    const size = (v: unknown) => (v === undefined || v === null ? null : num(v));
    out.push({
      list_id: id,
      name: (str(u.name) ?? id).slice(0, 300),
      list_type: str(u.type),
      status: str(u.membershipStatus),
      size_search: size(u.sizeForSearch),
      size_display: size(u.sizeForDisplay),
    });
  }
  return out;
}

// ---------- The report ----------

export type AdsAudienceMetrics = { cost: number; impressions: number; clicks: number; conversions: number; value: number };

export type AdsAudienceRow = {
  key: string;
  name: string;
  type: string | null;
  // Where it's added: campaigns (and ad groups) it got impressions in.
  campaigns: number;
} & AdsAudienceMetrics;

export type StoredAudienceRow = Pick<
  AudienceDailyRow,
  "part" | "date" | "campaign_id" | "criterion_id" | "criterion_type" | "name" | "cost_micros" | "impressions" | "clicks" | "conversions" | "conversions_value"
> & { customer_id: string };

const sum = (rows: StoredAudienceRow[]): AdsAudienceMetrics => ({
  cost: rows.reduce((s, r) => s + num(r.cost_micros), 0) / 1_000_000,
  impressions: rows.reduce((s, r) => s + num(r.impressions), 0),
  clicks: rows.reduce((s, r) => s + num(r.clicks), 0),
  conversions: rows.reduce((s, r) => s + num(r.conversions), 0),
  value: rows.reduce((s, r) => s + num(r.conversions_value), 0),
});

// Rows summed per audience (by type and name, so the same list added to
// several campaigns is one row), most spend first.
export function adsAudienceRows(rows: StoredAudienceRow[], parts: readonly AudiencePart[]): AdsAudienceRow[] {
  const groups = new Map<string, StoredAudienceRow[]>();
  for (const r of rows) {
    if (!parts.includes(r.part)) continue;
    const key = `${r.criterion_type ?? ""}|${r.name.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([key, list]) => ({
      key,
      name: list[0].name,
      type: list[0].criterion_type,
      campaigns: new Set(list.map((r) => `${r.customer_id}:${r.campaign_id}`)).size,
      ...sum(list),
    }))
    .sort((a, b) => b.cost - a.cost || b.clicks - a.clicks || a.name.localeCompare(b.name));
}

export const ctr = (m: AdsAudienceMetrics) => (m.impressions ? m.clicks / m.impressions : null);
export const costPerConversion = (m: AdsAudienceMetrics) => (m.conversions ? m.cost / m.conversions : null);
export const roas = (m: AdsAudienceMetrics) => (m.cost && m.value ? m.value / m.cost : null);

// What the Audiences page gets about Google Ads.
export type AdsAudiencesState =
  | { state: "none" | "setup" | "waiting" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      currency: string | null;
      // The days every account in view has audience results for.
      dataStart: string | null;
      dataEnd: string | null;
      accounts: number;
      otherCurrency: number;
      // Some accounts in view are Ad Grants accounts (spend is Google's grant).
      adGrants: boolean;
      audiences: AdsAudienceRow[];
      age: AdsAudienceRow[];
      gender: AdsAudienceRow[];
      // The accounts' audience lists, used or not.
      lists: { name: string; type: string | null; size: number | null }[];
    };
