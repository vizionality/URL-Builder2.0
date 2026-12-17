// Cost per donor: the client's Google Ads and Meta spend against the donations
// those ads brought, matched by the UTM fields the donation page link carried.
// Pure and browser-safe (the route reads the spend), unit-tested.
import type { StoredDonation } from "@/lib/donations";

// Google Ads paid with money, Google Ad Grants (Google's free ad credit for
// nonprofits: in-kind, not the client's money) and Meta.
export type AdChannel = "google_ads" | "ad_grants" | "meta";

export const CHANNEL_LABELS: Record<AdChannel, string> = {
  google_ads: "Google Ads",
  ad_grants: "Google Ad Grants",
  meta: "Meta Ads",
};

const PAID = /^(cpc|ppc|paid|paidsearch|paid_search|paid-search|sem|cpm|cpv|paid_social|paidsocial|paid-social|social_paid|ads?|display|sponsored|retargeting|remarketing)$/;

// Which ad platform a donation came from, by its utm_source and utm_medium: a
// Google source with a paid medium (or a Google Ads source), or a Facebook,
// Instagram or Meta source with a paid medium. Organic posts (medium social)
// and untagged donations aren't ads.
export function adPlatformOf(source: string | null, medium: string | null): "google" | "meta" | null {
  const s = (source ?? "").trim().toLowerCase();
  const m = (medium ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/^(google_?ads|googleads|adwords|google_ad_grants|ad_?grants)$/.test(s)) return "google";
  if (!PAID.test(m)) return null;
  if (s === "google" || s === "youtube") return "google";
  if (/^(facebook|fb|instagram|ig|meta|facebook_ads|fb_ads|messenger|audience_network|an)$/.test(s)) return "meta";
  return null;
}

// Campaign names compared without case, spaces or punctuation, so
// "Year End 2026" and "year_end_2026" are one campaign.
export const campaignKey = (name: string | null | undefined): string => (name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export type SpendRow = { platform: "google" | "meta"; grant: boolean; campaign: string; spend: number };

export type RoiRow = {
  key: string;
  label: string;
  channel: AdChannel;
  spend: number;
  donations: number;
  raised: number;
  donors: number;
  firstTime: number;
  // Spend divided by each; null with nothing to divide by.
  costPerDonor: number | null;
  costPerFirstTime: number | null;
  costPerDonation: number | null;
  // Raised for each unit of spend.
  roas: number | null;
};

export type RoiSummary = {
  channels: RoiRow[];
  campaigns: RoiRow[];
  // Donations from ads whose campaign didn't match a campaign with spend.
  unmatched: number;
};

type Acc = Omit<RoiRow, "costPerDonor" | "costPerFirstTime" | "costPerDonation" | "roas"> & { donorSet: Set<string>; firstSet: Set<string> };

const acc = (key: string, label: string, channel: AdChannel): Acc => ({
  key,
  label,
  channel,
  spend: 0,
  donations: 0,
  raised: 0,
  donors: 0,
  firstTime: 0,
  donorSet: new Set(),
  firstSet: new Set(),
});

const per = (spend: number, n: number) => (n > 0 && spend > 0 ? Math.round((spend / n) * 100) / 100 : null);

function finish(a: Acc): RoiRow {
  const { donorSet, firstSet, ...rest } = a;
  const donors = donorSet.size;
  const firstTime = firstSet.size;
  const spend = Math.round(a.spend * 100) / 100;
  return {
    ...rest,
    spend,
    raised: Math.round(a.raised * 100) / 100,
    donors,
    firstTime,
    costPerDonor: per(spend, donors),
    costPerFirstTime: per(spend, firstTime),
    costPerDonation: per(spend, a.donations),
    roas: spend > 0 ? Math.round((a.raised / spend) * 100) / 100 : null,
  };
}

// Spend and the donations ads brought in [start, end] (days in UTC), by
// channel and by ad campaign. `donations` are already in the report's
// currency, as is `spend`. A Google donation goes to the Ad Grants account's
// campaign of the same name, else a paid one's; with no campaign match it
// goes to paid Google Ads when the client has paid spend, else to Ad Grants.
// A donor without a donor code counts once per donation.
export function summarizeRoi(
  donations: StoredDonation[],
  spend: SpendRow[],
  o: { start: string; end: string; firstSeen: Map<string, string> }
): RoiSummary {
  const channels = new Map<AdChannel, Acc>();
  const campaigns = new Map<string, Acc>();
  const channelOf = (c: AdChannel) => channels.get(c) ?? channels.set(c, acc(c, CHANNEL_LABELS[c], c)).get(c)!;
  // Campaign name keys, per platform, to the channel whose spend they carry.
  const known = { google: new Map<string, AdChannel>(), meta: new Map<string, AdChannel>() };
  for (const s of spend) {
    if (!(s.spend > 0)) continue;
    const channel: AdChannel = s.platform === "meta" ? "meta" : s.grant ? "ad_grants" : "google_ads";
    channelOf(channel).spend += s.spend;
    const k = campaignKey(s.campaign);
    if (!k) continue;
    const id = `${channel}:${k}`;
    if (!campaigns.has(id)) campaigns.set(id, acc(id, s.campaign, channel));
    campaigns.get(id)!.spend += s.spend;
    // A paid campaign wins a name both kinds of Google account use.
    if (known[s.platform].get(k) !== "google_ads") known[s.platform].set(k, channel);
  }
  const paidGoogle = (channels.get("google_ads")?.spend ?? 0) > 0;
  let unmatched = 0;
  let anon = 0;
  for (const r of donations) {
    const day = String(r.donated_at).slice(0, 10);
    if (day < o.start || day > o.end) continue;
    const platform = adPlatformOf(r.utm_source, r.utm_medium);
    if (!platform) continue;
    const k = campaignKey(r.utm_campaign);
    const matched = k ? known[platform].get(k) : undefined;
    if (!matched) unmatched++;
    const channel: AdChannel = matched ?? (platform === "meta" ? "meta" : paidGoogle || !channels.has("ad_grants") ? "google_ads" : "ad_grants");
    const amount = Number(r.amount) || 0;
    const donor = r.donor_key ?? `anon:${anon++}`;
    const f = r.donor_key ? o.firstSeen.get(r.donor_key) : undefined;
    const first = !!f && f >= o.start && f <= o.end;
    const targets = [channelOf(channel)];
    if (matched) targets.push(campaigns.get(`${matched}:${k}`)!);
    for (const t of targets) {
      t.donations++;
      t.raised += amount;
      t.donorSet.add(donor);
      if (first) t.firstSet.add(donor);
    }
  }
  const order: AdChannel[] = ["google_ads", "ad_grants", "meta"];
  return {
    channels: order.filter((c) => channels.has(c)).map((c) => finish(channels.get(c)!)),
    campaigns: [...campaigns.values()]
      .map(finish)
      .filter((c) => c.spend > 0)
      .sort((a, b) => b.spend - a.spend || a.label.localeCompare(b.label)),
    unmatched,
  };
}
