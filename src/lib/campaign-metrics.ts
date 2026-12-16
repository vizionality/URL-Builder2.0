// What GA4 reports for a campaign, how campaign names are matched across GA4,
// the builder and Google Ads, and the Google Ads status a report shows. Shared
// by campaign plans' Results, Reports and the campaign data reads. No IO.

// What GA4 reports for a campaign (or one of its parts). Revenue is GA4's
// totalRevenue, in the property's currency.
export type CampaignMetrics = {
  sessions: number;
  engagedSessions: number;
  keyEvents: number;
  revenue: number;
};

export const EMPTY_METRICS: CampaignMetrics = { sessions: 0, engagedSessions: 0, keyEvents: 0, revenue: 0 };

// part / whole, or null without a whole.
export const rate = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

// The campaign name as rows are matched: GA4, the Bulk Builder and Google Ads
// can each spell it in another case or with stray spaces.
export const campaignKey = (name: string): string => name.trim().toLowerCase();

// GA4's own values for sessions without a campaign: (direct), (organic),
// (referral), (not set) and the like. Never a campaign of the client's.
export function isPlaceholderCampaign(name: string): boolean {
  const v = name.trim();
  return v === "" || /^\(.*\)$/.test(v);
}

export type AdsStatus =
  // No Google Ads account is linked to the client.
  | { state: "none" }
  // The Google Ads tables are missing (migration not run).
  | { state: "setup" }
  // Linked, but no account has finished its first sync.
  | { state: "waiting" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      // Every account in view uses it; accounts in other currencies are left out.
      currency: string | null;
      // The first day every account in view has synced data for, and the last
      // complete one (the day before the oldest last sync).
      dataStart: string | null;
      dataEnd: string | null;
      updatedAt: string | null;
      accounts: { customerId: string; name: string }[];
      // Linked accounts still waiting for their first sync, and those in another currency.
      waiting: number;
      otherCurrency: number;
    };
