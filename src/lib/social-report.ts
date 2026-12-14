// The Dashboard's Social Media tab: social traffic from GA4 (the sessions GA4
// files under Organic Social and Paid Social), split by network, and the posts
// published in the dates (Content's posted drafts and the Bulk Builder's
// Social posts rows) with what each one brought in. Pure, unit-tested; the
// route (app/api/social/report) reads GA4 and the database.
import { checkPostUrl, draftLink, postResults, type DraftLinkInput, type ResultsState } from "@/lib/content";
import { rowContent } from "@/lib/bulk-rows";
import { SOCIAL_PROJECT_ID } from "@/lib/social-posts";
import { addDays, isIsoDate } from "@/lib/dates";
import { bucketTrend, pctDelta, type TimeGrain } from "@/lib/report";

// ---------------------------------------------------------------------------
// Networks

export type NetworkId = "linkedin" | "facebook" | "instagram" | "x" | "youtube" | "tiktok" | "pinterest" | "other";

// In a fixed order: the chart stacks them this way and each keeps its color
// (the validated categorical palette, slot by slot) whatever else is in the
// dates. Networks past these fold into "Other social".
export const NETWORKS: { id: NetworkId; name: string; color: string }[] = [
  { id: "linkedin", name: "LinkedIn", color: "#257de0" },
  { id: "facebook", name: "Facebook", color: "#f47230" },
  { id: "instagram", name: "Instagram", color: "#00b894" },
  { id: "x", name: "X (Twitter)", color: "#f2a600" },
  { id: "youtube", name: "YouTube", color: "#ee7fac" },
  { id: "tiktok", name: "TikTok", color: "#008a17" },
  { id: "pinterest", name: "Pinterest", color: "#6a4ce2" },
  { id: "other", name: "Other social", color: "#ec4647" },
];

const ORDER = new Map(NETWORKS.map((n, i) => [n.id, i]));
export const networkName = (id: NetworkId): string => NETWORKS[ORDER.get(id) ?? NETWORKS.length - 1].name;

// A session source to its network: referrers (linkedin.com, lnkd.in,
// l.facebook.com, t.co, ...) and the utm_source values people use (linkedin,
// fb, ig, meta, ...), in any case.
const NETWORK_RULES: [NetworkId, RegExp][] = [
  ["linkedin", /linkedin|^lnkd\.in$|^li([_.-]|$)/],
  ["facebook", /facebook|^fb([_.-]|$)|^meta([_.-]|$)/],
  ["instagram", /instagram|^ig([_.-]|$)/],
  ["x", /twitter|^t\.co$|^x(\.com)?$/],
  ["youtube", /youtube|^youtu\.be$|^yt([_.-]|$)/],
  ["tiktok", /tiktok/],
  ["pinterest", /pinterest|^pin\.it$/],
];

export function networkOf(source: string): NetworkId {
  const s = String(source ?? "")
    .trim()
    .toLowerCase()
    .replace(/^(www|m|l|lm|mobile|business)\./, "");
  return NETWORK_RULES.find(([, re]) => re.test(s))?.[0] ?? "other";
}

// ---------------------------------------------------------------------------
// GA4 traffic

// GA4's default channel groups for social traffic.
export const SOCIAL_CHANNELS = ["Organic Social", "Paid Social"];
const isSocial = (channel: string) => SOCIAL_CHANNELS.includes(channel);

export type SocialMetrics = { sessions: number; engagedSessions: number; keyEvents: number; newUsers: number };
const zero = (): SocialMetrics => ({ sessions: 0, engagedSessions: 0, keyEvents: 0, newUsers: 0 });
function add(to: SocialMetrics, m: SocialMetrics): void {
  to.sessions += m.sessions;
  to.engagedSessions += m.engagedSessions;
  to.keyEvents += m.keyEvents;
  to.newUsers += m.newUsers;
}

// A report by channel group (every channel, for the share of traffic).
export type ChannelRow = SocialMetrics & { channel: string };
// The social sessions in it, and every session.
export type SocialTotals = SocialMetrics & { allSessions: number };

export function socialTotals(rows: ChannelRow[]): SocialTotals {
  const t: SocialTotals = { ...zero(), allSessions: 0 };
  for (const r of rows) {
    t.allSessions += r.sessions;
    if (isSocial(r.channel)) add(t, r);
  }
  return t;
}

// A report by day, channel group and source (social channels only).
export type SourceDayRow = SocialMetrics & { date: string; channel: string; source: string };

// One day's social traffic by network (only the networks it had).
export type SocialDay = { date: string; networks: Partial<Record<NetworkId, SocialMetrics>> };

// Every day from start to end, days without social traffic too (the chart
// shows them as nothing rather than skipping them).
export function socialDays(rows: SourceDayRow[], start: string, end: string): SocialDay[] {
  const byDate = new Map<string, SocialDay>();
  for (let d = start; d <= end; d = addDays(d, 1)) byDate.set(d, { date: d, networks: {} });
  for (const r of rows) {
    const day = byDate.get(r.date);
    if (!day || !isSocial(r.channel)) continue;
    add((day.networks[networkOf(r.source)] ??= zero()), r);
  }
  return [...byDate.values()];
}

export type NetworkRow = SocialMetrics & {
  id: NetworkId;
  // Sessions GA4 files under Paid Social.
  paidSessions: number;
  // Its GA4 sources, the most sessions first (at most 5).
  sources: { source: string; sessions: number }[];
};

// The networks in the dates, the most sessions first.
export function networkRows(rows: SourceDayRow[]): NetworkRow[] {
  const out = new Map<NetworkId, NetworkRow>();
  const sources = new Map<NetworkId, Map<string, number>>();
  for (const r of rows) {
    if (!isSocial(r.channel)) continue;
    const id = networkOf(r.source);
    const row = out.get(id) ?? { id, ...zero(), paidSessions: 0, sources: [] };
    add(row, r);
    if (r.channel === "Paid Social") row.paidSessions += r.sessions;
    out.set(id, row);
    const bySource = sources.get(id) ?? new Map<string, number>();
    bySource.set(r.source, (bySource.get(r.source) ?? 0) + r.sessions);
    sources.set(id, bySource);
  }
  return [...out.values()]
    .map((row) => ({
      ...row,
      sources: [...(sources.get(row.id) ?? new Map<string, number>())]
        .map(([source, sessions]) => ({ source, sessions }))
        .filter((s) => s.sessions > 0)
        .sort((a, b) => b.sessions - a.sessions || a.source.localeCompare(b.source))
        .slice(0, 5),
    }))
    .sort((a, b) => b.sessions - a.sessions || (ORDER.get(a.id) ?? 0) - (ORDER.get(b.id) ?? 0));
}

// The networks the days have any of the metric from, in NETWORKS order.
export function networksIn(days: SocialDay[], metric: TrendMetric = "sessions"): NetworkId[] {
  const seen = new Set<NetworkId>();
  for (const d of days) {
    for (const [id, m] of Object.entries(d.networks) as [NetworkId, SocialMetrics][]) if (m[metric] > 0) seen.add(id);
  }
  return NETWORKS.map((n) => n.id).filter((id) => seen.has(id));
}

export type TrendMetric = "sessions" | "engagedSessions" | "keyEvents";
export const TREND_METRICS: { id: TrendMetric; label: string }[] = [
  { id: "sessions", label: "Sessions" },
  { id: "engagedSessions", label: "Engaged sessions" },
  { id: "keyEvents", label: "Key events" },
];

// The chart's rows: one per day (or week, month, quarter) with a value per
// network and `posts`, how many posts went out then (postDays: one day per
// post). Counts, so buckets are sums.
export function trendRows(days: SocialDay[], metric: TrendMetric, grain: TimeGrain, postDays: string[]): Record<string, number | string>[] {
  const counts = new Map<string, number>();
  for (const d of postDays) counts.set(d, (counts.get(d) ?? 0) + 1);
  const daily = days.map((d) => {
    const row: Record<string, number | string> = { date: d.date, posts: counts.get(d.date) ?? 0 };
    for (const n of NETWORKS) row[n.id] = d.networks[n.id]?.[metric] ?? 0;
    return row;
  });
  return bucketTrend(daily, grain);
}

// The share of `part` in `whole` (0 to 1), or null without a whole.
export const share = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

// How a scorecard moved: a percent change for counts, percentage points for
// rates and shares. Null when there's nothing to compare with.
export type Delta = { value: number; unit: "%" | "pts" } | null;

export function countDelta(current: number, previous: number | null): Delta {
  if (previous === null) return null;
  const v = pctDelta(current, previous);
  return v === null ? null : { value: v, unit: "%" };
}

export function rateDelta(current: number | null, previous: number | null): Delta {
  if (current === null || previous === null) return null;
  return { value: (current - previous) * 100, unit: "pts" };
}

// ---------------------------------------------------------------------------
// Posts

export type SocialPost = {
  // "content:<draft id>" or "bulk:<row id>".
  id: string;
  from: "content" | "bulk";
  // Content's draft, for Open in Content.
  draftId: string | null;
  network: NetworkId;
  // Content: when it went out (an ISO time). Social posts rows: the day (YYYY-MM-DD).
  postedAt: string;
  // Content's topic ("" for Social posts rows).
  topic: string;
  // The page the post links to ("" without one).
  page: string;
  // The tagged link that went out, null without one (no results then).
  link: string | null;
  campaign: string;
  utmContent: string;
  // The live post (http(s) only).
  postUrl: string | null;
};

const safeUrl = (v: unknown): string | null => {
  const r = checkPostUrl(v);
  return r.ok ? r.url : null;
};

// Content's posted drafts, with or without a link.
export function contentSocialPosts(drafts: DraftLinkInput[]): SocialPost[] {
  const out: SocialPost[] = [];
  for (const d of drafts) {
    if (d.status !== "posted" || !d.postedAt || !Number.isFinite(Date.parse(d.postedAt))) continue;
    out.push({
      id: `content:${d.id}`,
      from: "content",
      draftId: d.id,
      network: d.platform,
      postedAt: d.postedAt,
      topic: d.topic,
      page: d.linkUrl ?? "",
      link: draftLink(d),
      campaign: d.campaign ?? "",
      utmContent: d.utmContent,
      postUrl: safeUrl(d.postUrl),
    });
  }
  return out;
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown): string => (typeof v === "string" ? v : "");

// The Social posts rows with a Posted date, from the client's saved Bulk
// Builder data as stored (anything that doesn't read is skipped).
export function bulkSocialPosts(projectsValue: unknown): SocialPost[] {
  const projects = asRecord(projectsValue)?.projects;
  if (!Array.isArray(projects)) return [];
  const rows = projects.map(asRecord).find((p) => p?.id === SOCIAL_PROJECT_ID)?.rows;
  if (!Array.isArray(rows)) return [];
  const out: SocialPost[] = [];
  const ids = new Set<string>();
  rows.forEach((raw, i) => {
    const row = asRecord(raw);
    if (!row || !isIsoDate(row.postedAt)) return;
    let id = text(row.id) || `row-${i}`;
    if (ids.has(id)) id = `${id}-${i}`;
    ids.add(id);
    const link = text(row.generatedUrl).trim();
    out.push({
      id: `bulk:${id}`,
      from: "bulk",
      draftId: null,
      network: networkOf(text(row.source)),
      postedAt: row.postedAt as string,
      topic: "",
      page: text(row.baseUrl).trim(),
      link: link || null,
      campaign: text(row.campaign).trim(),
      utmContent: link ? rowContent(row).trim() : "",
      postUrl: safeUrl(row.postUrl),
    });
  });
  return out;
}

// The day a post went out: Content's time on the calendar `dayOf` gives (the
// browser's own), a Social posts row's own day.
export function dayPosted(p: SocialPost, dayOf: (iso: string) => string): string {
  return p.from === "bulk" ? p.postedAt : dayOf(p.postedAt);
}

// A time's day in UTC ("" when it isn't a time).
export function utcDay(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : "";
}

// The posts that went out from start to end, newest first.
export function postsBetween(posts: SocialPost[], start: string, end: string, dayOf: (iso: string) => string): SocialPost[] {
  return posts
    .map((p) => ({ p, day: dayPosted(p, dayOf) }))
    .filter(({ day }) => day >= start && day <= end)
    .sort((a, b) => b.day.localeCompare(a.day) || b.p.postedAt.localeCompare(a.p.postedAt))
    .map(({ p }) => p);
}

// The most posts the route reads results for.
export const MAX_RESULT_POSTS = 250;

// The posts the route reads results for: those with a tagged link and a
// utm_content that can fall in the dates on the viewer's calendar (Content's
// within a day either side of them in UTC), newest first, up to
// MAX_RESULT_POSTS.
export function postsForResults(posts: SocialPost[], start: string, end: string): SocialPost[] {
  const from = addDays(start, -1);
  const to = addDays(end, 1);
  return posts
    .filter((p) => p.link && p.utmContent)
    .filter((p) => {
      const day = p.from === "bulk" ? p.postedAt : utcDay(p.postedAt);
      return p.from === "bulk" ? day >= start && day <= end : day >= from && day <= to;
    })
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt))
    .slice(0, MAX_RESULT_POSTS);
}

// What a post is called in lists: Content's topic, else the page it links to
// (without http(s)://), else its network.
export function postTitle(p: SocialPost): string {
  return p.topic.trim() || p.page.replace(/^https?:\/\//i, "").replace(/\/$/, "") || `${networkName(p.network)} post`;
}

export type PostTotals = { sessions: number; engagedSessions: number; keyEvents: number };

export type PostSortKey = "posted" | "sessions" | "keyEvents";

// Posts in the order given (postsBetween's: newest first), or the most
// sessions or key events first, those without results last.
export function sortPosts(posts: SocialPost[], results: Record<string, PostTotals>, key: PostSortKey): SocialPost[] {
  if (key === "posted") return posts;
  const value = (p: SocialPost) => results[p.id]?.[key] ?? -1;
  return posts
    .map((p, i) => ({ p, i }))
    .sort((a, b) => value(b.p) - value(a.p) || a.i - b.i)
    .map(({ p }) => p);
}

// GA4 rows by day and utm_content (any case) to what each post brought in,
// from the day before it went out on.
export function socialPostResults(
  rows: { date: string; key: string; sessions: number; engagedSessions: number; keyEvents: number }[],
  posts: SocialPost[]
): Record<string, PostTotals> {
  const results = postResults(
    rows,
    posts.filter((p) => p.link && p.utmContent).map((p) => ({ id: p.id, utmContent: p.utmContent, postedAt: p.postedAt }))
  );
  return Object.fromEntries(
    Object.entries(results).map(([id, r]) => [id, { sessions: r.sessions, engagedSessions: r.engagedSessions, keyEvents: r.keyEvents }])
  );
}

// ---------------------------------------------------------------------------
// GET /api/social/report

export type SocialPage = SocialMetrics & { page: string };

// The most rows a GA4 report returns: the day by day report (a row per day,
// channel and source) and the posts' results (a row per day and post) ask for
// this many.
export const SOCIAL_ROW_LIMIT = 100_000;

// Which reports GA4 cut at SOCIAL_ROW_LIMIT, as a notice (null when none was).
export function cutNotice(cut: { days: boolean; results: boolean }): string | null {
  const parts = [
    cut.days ? "the chart and the Networks table leave some days or sources out" : "",
    cut.results ? "some posts' results leave days out" : "",
  ].filter(Boolean);
  if (!parts.length) return null;
  return `GA4 returns up to ${SOCIAL_ROW_LIMIT.toLocaleString("en-US")} rows a report and these dates have more, so ${parts.join(", and ")}. Pick a shorter range to see them all.`;
}

export type SocialReportResponse = {
  startDate: string;
  endDate: string;
  previous: { startDate: string; endDate: string };
  ga4: ResultsState;
  totals: SocialTotals | null;
  previousTotals: SocialTotals | null;
  days: SocialDay[];
  networks: NetworkRow[];
  pages: SocialPage[];
  // Posts from the day before the previous period to the day after the end:
  // the browser places each on its own calendar.
  posts: SocialPost[];
  results: Record<string, PostTotals>;
  // GA4 stopped the day by day report or the posts' results at its row limit
  // (`cutNotice`).
  cut: { days: boolean; results: boolean };
  // Content's posts: "setup" before its migration has run, "error" when they
  // couldn't be read (the Social posts rows still show).
  content: "ok" | "setup" | "error";
};

// The posts as Export writes them.
export function socialPostsCsv(
  posts: SocialPost[],
  results: Record<string, PostTotals>,
  dayOf: (iso: string) => string
): Record<string, string>[] {
  return posts.map((p) => {
    const r = results[p.id];
    return {
      Posted: dayPosted(p, dayOf),
      Network: networkName(p.network),
      From: p.from === "content" ? "Content" : "Social posts (Bulk Builder)",
      Topic: p.topic,
      Page: p.page,
      utm_campaign: p.campaign,
      utm_content: p.utmContent,
      "Tagged link": p.link ?? "",
      "Post link": p.postUrl ?? "",
      "Sessions since posted (GA4)": r ? String(r.sessions) : "",
      "Engaged sessions since posted (GA4)": r ? String(r.engagedSessions) : "",
      "Key events since posted (GA4)": r ? String(r.keyEvents) : "",
    };
  });
}
