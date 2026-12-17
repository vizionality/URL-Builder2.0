// Pure helpers for the Search Terms page's Meta tab ("where and who"): sums of
// the synced breakdown rows per segment, labels, and the segments spending
// without results. No IO, unit-tested.

export type WhereWhoKind = "placement" | "age_gender" | "region";

export type SegmentBase = { spend: number; impressions: number; linkClicks: number; leads: number; purchases: number; purchaseValue: number };

export type Segment = SegmentBase & {
  kind: WhereWhoKind;
  key: string;
  label: string;
  share: number; // of the kind's spend, 0 to 1
  results: number;
  costPerResult: number | null;
  flag: "no_results" | "costly" | null;
};

export type WhereWho = {
  // Leads, or purchases when the range has more purchases than leads.
  result: "leads" | "purchases";
  totals: SegmentBase & { results: number; costPerResult: number | null };
  segments: Record<WhereWhoKind, Segment[]>;
};

const EMPTY: SegmentBase = { spend: 0, impressions: 0, linkClicks: 0, leads: 0, purchases: 0, purchaseValue: 0 };

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

const PLATFORMS: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  messenger: "Messenger",
  audience_network: "Audience Network",
  threads: "Threads",
  whatsapp: "WhatsApp",
};

const POSITIONS: Record<string, string> = {
  feed: "Feed",
  story: "Stories",
  instagram_stories: "Stories",
  facebook_stories: "Stories",
  instagram_reels: "Reels",
  facebook_reels: "Reels",
  facebook_reels_overlay: "Reels overlay",
  reels: "Reels",
  instream_video: "In-stream video",
  video_feeds: "Video feeds",
  marketplace: "Marketplace",
  right_hand_column: "Right column",
  search: "Search results",
  instagram_explore: "Explore",
  instagram_explore_grid_home: "Explore home",
  instagram_profile_feed: "Profile feed",
  messenger_inbox: "Inbox",
  messenger_stories: "Stories",
  an_classic: "Native, banner and interstitial",
  rewarded_video: "Rewarded video",
  profile_feed: "Profile feed",
  notification: "Notifications",
};

const words = (s: string) => {
  const t = s.replace(/_/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// "facebook|feed" -> "Facebook Feed", "25-34|female" -> "25 to 34, women".
export function segmentLabel(kind: WhereWhoKind, key: string): string {
  if (kind === "region") return key === "Unknown" ? "Unknown region" : key;
  const [a, b = ""] = key.split("|");
  if (kind === "placement") {
    const platform = PLATFORMS[a] ?? words(a);
    const position = POSITIONS[b] ?? (b ? words(b) : "");
    return position ? `${platform} ${position}` : platform;
  }
  const age = a === "Unknown" || a === "unknown" ? "Unknown age" : a.includes("-") ? a.replace("-", " to ") : a === "65+" ? "65 and over" : a;
  const gender = b === "female" ? "women" : b === "male" ? "men" : "gender unknown";
  return `${age}, ${gender}`;
}

// Sums rows per kind and segment, then flags segments against the account's
// usual cost per result (the whole range's): one that spent at least that
// much (and had 3+ link clicks) with no results, or got results at 2x or more
// of it on at least that much spend. Nothing is flagged without any results.
export function buildWhereWho(
  rows: { kind: string; key: string; spend: unknown; impressions: unknown; link_clicks: unknown; leads: unknown; purchases: unknown; purchase_value: unknown }[]
): WhereWho {
  const sums = new Map<string, SegmentBase & { kind: WhereWhoKind; key: string }>();
  const byKind: Record<WhereWhoKind, SegmentBase> = { placement: { ...EMPTY }, age_gender: { ...EMPTY }, region: { ...EMPTY } };
  for (const r of rows) {
    if (r.kind !== "placement" && r.kind !== "age_gender" && r.kind !== "region") continue;
    const kind = r.kind as WhereWhoKind;
    const id = `${kind}:${r.key}`;
    let s = sums.get(id);
    if (!s) {
      s = { kind, key: r.key, ...EMPTY };
      sums.set(id, s);
    }
    const b = { spend: num(r.spend), impressions: num(r.impressions), linkClicks: num(r.link_clicks), leads: num(r.leads), purchases: num(r.purchases), purchaseValue: num(r.purchase_value) };
    for (const k of Object.keys(b) as (keyof SegmentBase)[]) {
      s[k] += b[k];
      byKind[kind][k] += b[k];
    }
  }
  // Every kind splits the same results, so placements' sums are the account's.
  const base = byKind.placement.spend > 0 ? byKind.placement : byKind.age_gender.spend > 0 ? byKind.age_gender : byKind.region;
  const result: WhereWho["result"] = base.purchases > base.leads ? "purchases" : "leads";
  const resultsOf = (b: SegmentBase) => (result === "purchases" ? b.purchases : b.leads);
  const usual = resultsOf(base) > 0 ? base.spend / resultsOf(base) : null;
  const segments: Record<WhereWhoKind, Segment[]> = { placement: [], age_gender: [], region: [] };
  for (const s of sums.values()) {
    const results = resultsOf(s);
    const cpr = results > 0 ? s.spend / results : null;
    let flag: Segment["flag"] = null;
    if (usual !== null && s.spend >= usual) {
      if (results === 0 && s.linkClicks >= 3) flag = "no_results";
      else if (cpr !== null && cpr >= 2 * usual) flag = "costly";
    }
    const kindSpend = byKind[s.kind].spend;
    segments[s.kind].push({
      ...s,
      label: segmentLabel(s.kind, s.key),
      share: kindSpend > 0 ? s.spend / kindSpend : 0,
      results,
      costPerResult: cpr,
      flag,
    });
  }
  for (const k of Object.keys(segments) as WhereWhoKind[]) segments[k].sort((a, b) => b.spend - a.spend || a.label.localeCompare(b.label));
  return { result, totals: { ...base, results: resultsOf(base), costPerResult: usual }, segments };
}

export type SegmentSortKey = "label" | "spend" | "share" | "linkClicks" | "results" | "costPerResult";

export function sortSegments(rows: Segment[], key: SegmentSortKey, dir: "asc" | "desc"): Segment[] {
  const sign = dir === "asc" ? 1 : -1;
  if (key === "label") return [...rows].sort((a, b) => sign * a.label.localeCompare(b.label));
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x === null || y === null) return x === y ? a.label.localeCompare(b.label) : x === null ? 1 : -1;
    return sign * (x - y) || a.label.localeCompare(b.label);
  });
}

export const KIND_TITLES: Record<WhereWhoKind, string> = { placement: "Placements", age_gender: "Age and gender", region: "Regions" };

export function whereWhoCsv(w: WhereWho, currency: string | null): Record<string, string>[] {
  const fixed = (v: number | null) => (v === null ? "" : v.toFixed(2));
  const resultName = w.result === "purchases" ? "Purchases" : "Leads";
  const out: Record<string, string>[] = [];
  for (const kind of ["placement", "age_gender", "region"] as WhereWhoKind[]) {
    for (const s of w.segments[kind]) {
      out.push({
        Breakdown: KIND_TITLES[kind],
        Segment: s.label,
        Currency: currency ?? "",
        Spend: fixed(s.spend),
        "Share of spend": `${(s.share * 100).toFixed(1)}%`,
        Impressions: String(Math.round(s.impressions)),
        "Link clicks": String(Math.round(s.linkClicks)),
        [resultName]: fixed(s.results),
        [`Cost per ${resultName === "Leads" ? "lead" : "purchase"}`]: fixed(s.costPerResult),
        Flag: s.flag === "no_results" ? "Spending without results" : s.flag === "costly" ? "2x the usual cost" : "",
      });
    }
  }
  return out;
}
