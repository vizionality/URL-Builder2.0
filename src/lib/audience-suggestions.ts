// Audiences page, part 3: GA4 audiences next to Google Ads (whether the ads use
// each one), and suggestions worked out by rules from the client's own
// numbers. Pure, unit-tested (test/audience-suggestions.test.ts). Suggestions
// only: nothing is ever changed in an Ads account, and no figure is made up.
import { wilsonInterval } from "@/lib/indicators/wilson";
import { costPerConversion, roas, type AdsAudienceMetrics, type AdsAudienceRow, type AdsAudiencesState } from "@/lib/ads-audiences";
import type { AudienceMetrics, AudienceRow } from "@/lib/audiences";

// How much data a judgment needs.
export const RULES = {
  // A GA4 audience: sessions and key events in the dates.
  minSessions: 100,
  minKeyEvents: 5,
  // Clearly above the site: the rate's 95% lower bound at least this much above the site's rate.
  rateLift: 1.2,
  // Revenue per session at least this many times the site's.
  revenueLift: 1.5,
  // A Google Ads audience: conversions to call it better.
  minConversions: 5,
  // Better: ROAS 25% above the account's, or cost per conversion 25% below.
  better: 1.25,
  // Worse: spend of at least 2 conversions at the account's cost, with none, or half the ROAS / double the cost.
  worseSpendCpas: 2,
  // Without an account cost per conversion: clicks before calling spend without conversions wasted.
  minClicksNoBase: 100,
} as const;

export type AdsUse = "used" | "listed" | "not_in_ads" | "no_ads";

export const key = (name: string) => name.trim().toLowerCase();

// Whether the ads use a GA4 audience: it got impressions as a Google Ads
// audience of the same name; or it's one of the accounts' lists (GA4 shares
// audiences to linked Google Ads accounts under their own name) that no
// campaign uses; or neither.
export function adsUse(name: string, ads: AdsAudiencesState): AdsUse {
  if (ads.state !== "ok") return "no_ads";
  const k = key(name);
  if (ads.audiences.some((a) => key(a.name) === k && a.impressions > 0)) return "used";
  if (ads.lists.some((l) => key(l.name) === k)) return "listed";
  return "not_in_ads";
}

export const ADS_USE_TEXT: Record<AdsUse, string> = {
  used: "Used in ads",
  listed: "In Google Ads, not used yet",
  not_in_ads: "Not in Google Ads",
  no_ads: "",
};

export type SuggestionKind = "grow" | "bid_up" | "cut_back" | "find_more" | "basis" | "not_enough";

export type Suggestion = {
  kind: SuggestionKind;
  audience: string | null;
  title: string;
  // The numbers behind it.
  why: string;
  // What to do, by hand.
  action: string;
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const times = (v: number) => `${v.toFixed(1)}x`;

// A GA4 audience that clearly beats the site: its key event rate's 95% lower
// bound above the site's rate by RULES.rateLift, or revenue per session
// RULES.revenueLift times the site's. Null when it doesn't, or there's too little data.
export function strongAudience(a: AudienceMetrics, site: AudienceMetrics): { rateLift: number | null; revenueLift: number | null } | null {
  if (a.sessions < RULES.minSessions || a.keyEvents < RULES.minKeyEvents || !site.sessions) return null;
  const siteRate = site.keyEvents / site.sessions;
  const lower = wilsonInterval(Math.min(a.keyEvents, a.sessions), a.sessions, 1.96).lower;
  const rateLift = siteRate > 0 && lower >= siteRate * RULES.rateLift ? a.keyEvents / a.sessions / siteRate : null;
  const siteRps = site.revenue / site.sessions;
  const rps = a.revenue / a.sessions;
  const revenueLift = siteRps > 0 && rps >= siteRps * RULES.revenueLift ? rps / siteRps : null;
  return rateLift !== null || revenueLift !== null ? { rateLift, revenueLift } : null;
}

function sumAds(rows: AdsAudienceRow[]): AdsAudienceMetrics {
  return rows.reduce(
    (s, r) => ({
      cost: s.cost + r.cost,
      impressions: s.impressions + r.impressions,
      clicks: s.clicks + r.clicks,
      conversions: s.conversions + r.conversions,
      value: s.value + r.value,
    }),
    { cost: 0, impressions: 0, clicks: 0, conversions: 0, value: 0 }
  );
}

export function audienceSuggestions(o: {
  ga4: AudienceRow[] | null;
  site: AudienceMetrics | null;
  ads: AdsAudiencesState;
  money: (v: number) => string;
}): Suggestion[] {
  const out: Suggestion[] = [];

  // GA4: audiences that clearly beat the site.
  const strong = (o.ga4 && o.site ? o.ga4 : [])
    .filter((r) => !r.placeholder)
    .map((r) => ({ r, s: strongAudience(r.cur, o.site!) }))
    .filter((x): x is { r: AudienceRow; s: NonNullable<ReturnType<typeof strongAudience>> } => x.s !== null)
    .sort((a, b) => (b.s.rateLift ?? 0) - (a.s.rateLift ?? 0) || (b.s.revenueLift ?? 0) - (a.s.revenueLift ?? 0));
  const siteRate = o.site && o.site.sessions ? o.site.keyEvents / o.site.sessions : 0;
  for (const { r, s } of strong) {
    const use = adsUse(r.name, o.ads);
    if (use === "used") continue;
    const why = [
      s.rateLift !== null ? `Key event rate ${pct(r.cur.keyEvents / r.cur.sessions)}, ${times(s.rateLift)} the site's ${pct(siteRate)}` : null,
      s.revenueLift !== null ? `revenue per session ${times(s.revenueLift)} the site's` : null,
    ]
      .filter(Boolean)
      .join("; ");
    out.push({
      kind: "grow",
      audience: r.name,
      title: `Grow: ${r.name}`,
      why: `${why}, over ${r.cur.sessions.toLocaleString("en-US")} sessions.`,
      action:
        use === "listed"
          ? "It's a list in Google Ads that no campaign uses. Add it to your Search campaigns as Observation, then raise bids if it keeps converting."
          : use === "not_in_ads"
            ? "Share it with Google Ads: link the Google Ads account in GA4 (Admin, Product links) and the audience appears there as a list, then add it to campaigns as Observation."
            : "Use it once the client runs ads: as a remarketing list in Google Ads, or a custom audience in Meta.",
    });
  }

  // Google Ads: audiences against the account (age rows cover the ad groups
  // once each, so they're the account's baseline; else the audiences summed).
  if (o.ads.state === "ok") {
    const base = sumAds(o.ads.age.length ? o.ads.age : o.ads.audiences);
    const byValue = base.value > 0 && !o.ads.adGrants;
    const baseRoas = roas(base);
    const baseCpa = costPerConversion(base);
    const baseCpc = base.clicks ? base.conversions / base.clicks : null;
    const basis = byValue ? "ROAS" : o.ads.adGrants ? "conversions per click" : "cost per conversion";
    for (const a of o.ads.audiences) {
      const aRoas = roas(a);
      const aCpa = costPerConversion(a);
      const aCpc = a.clicks ? a.conversions / a.clicks : null;
      if (a.conversions >= RULES.minConversions) {
        const better = byValue
          ? aRoas !== null && baseRoas !== null && aRoas >= baseRoas * RULES.better
          : o.ads.adGrants
            ? aCpc !== null && baseCpc !== null && baseCpc > 0 && aCpc >= baseCpc * RULES.better
            : aCpa !== null && baseCpa !== null && aCpa <= baseCpa / RULES.better;
        if (better) {
          out.push({
            kind: "bid_up",
            audience: a.name,
            title: `Bid up: ${a.name}`,
            why: byValue
              ? `ROAS ${times(aRoas!)} against the account's ${times(baseRoas!)}, on ${o.money(a.cost)} and ${a.conversions.toFixed(0)} conversions.`
              : o.ads.adGrants
                ? `${pct(aCpc!)} of clicks convert against the account's ${pct(baseCpc!)}, over ${a.clicks.toLocaleString("en-US")} clicks.`
                : `${o.money(aCpa!)} a conversion against the account's ${o.money(baseCpa!)}, on ${a.conversions.toFixed(0)} conversions.`,
            action: "Raise its bid adjustment, or give it its own ad group with ads written for it.",
          });
          continue;
        }
      }
      const enoughSpend = baseCpa !== null ? a.cost >= baseCpa * RULES.worseSpendCpas : a.clicks >= RULES.minClicksNoBase;
      if (!enoughSpend) continue;
      const worse =
        a.conversions === 0 ||
        (byValue
          ? aRoas !== null && baseRoas !== null && aRoas <= baseRoas / 2
          : o.ads.adGrants
            ? aCpc !== null && baseCpc !== null && aCpc <= baseCpc / 2
            : aCpa !== null && baseCpa !== null && aCpa >= baseCpa * 2);
      if (worse) {
        out.push({
          kind: "cut_back",
          audience: a.name,
          title: `Cut back: ${a.name}`,
          why:
            a.conversions === 0
              ? `${o.money(a.cost)} and ${a.clicks.toLocaleString("en-US")} clicks with no conversions.`
              : byValue
                ? `ROAS ${times(aRoas!)} against the account's ${times(baseRoas!)}, on ${o.money(a.cost)}.`
                : o.ads.adGrants
                  ? `${pct(aCpc!)} of clicks convert against the account's ${pct(baseCpc!)}.`
                  : `${o.money(aCpa!)} a conversion against the account's ${o.money(baseCpa!)}.`,
          action: "Lower its bid adjustment, or exclude it from the campaigns where it spends without results.",
        });
      }
    }
    if (out.some((s) => s.kind === "bid_up" || s.kind === "cut_back")) {
      out.push({
        kind: "basis",
        audience: null,
        title: `Google Ads audiences judged by ${basis}`,
        why:
          basis === "ROAS"
            ? "Google Ads conversion values against spend."
            : o.ads.adGrants
              ? "Ad Grants spend is Google's grant, so return on spend means little."
              : "The accounts record no conversion values, so ROAS isn't known.",
        action: "",
      });
    }
  }

  // Find more like the best one.
  if (strong.length) {
    const best = strong[0].r;
    out.push({
      kind: "find_more",
      audience: best.name,
      title: `Find more like ${best.name}`,
      why: "It converts best of the client's audiences.",
      action:
        "Upload it as a customer list (or share it from GA4) and build on it with Google's lookalike segments in Demand Gen, a similar custom audience in Meta, and its name in a Campaign Plan's ad group audience.",
    });
  }

  if (!out.length) {
    out.push({
      kind: "not_enough",
      audience: null,
      title: "No suggestions yet",
      why: `Suggestions need an audience with ${RULES.minSessions}+ sessions and ${RULES.minKeyEvents}+ key events that clearly beats the site, or a Google Ads audience with enough spend to judge.`,
      action: "Pick a longer date range, or check back once more data is in.",
    });
  }
  return out;
}
