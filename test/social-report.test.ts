import { describe, expect, it } from "vitest";
import {
  MAX_RESULT_POSTS,
  NETWORKS,
  bulkSocialPosts,
  contentSocialPosts,
  countDelta,
  cutNotice,
  networkOf,
  networkRows,
  networksIn,
  postsBetween,
  postTitle,
  postsForResults,
  rateDelta,
  share,
  socialDays,
  socialPostResults,
  socialPostsCsv,
  socialTotals,
  sortPosts,
  trendRows,
  type SocialPost,
  type SourceDayRow,
} from "@/lib/social-report";
import type { DraftLinkInput } from "@/lib/content";

const m = (sessions: number, engagedSessions = 0, keyEvents = 0, newUsers = 0) => ({ sessions, engagedSessions, keyEvents, newUsers });
const day = (date: string, source: string, sessions: number, channel = "Organic Social", rest: Partial<SourceDayRow> = {}): SourceDayRow => ({
  date,
  channel,
  source,
  ...m(sessions),
  ...rest,
});

describe("networkOf", () => {
  it("knows each network's referrers and utm_source values, in any case", () => {
    const cases: [string, string][] = [
      ["linkedin.com", "linkedin"],
      ["www.LinkedIn.com", "linkedin"],
      ["lnkd.in", "linkedin"],
      ["linkedin", "linkedin"],
      ["li", "linkedin"],
      ["m.facebook.com", "facebook"],
      ["l.facebook.com", "facebook"],
      ["lm.facebook.com", "facebook"],
      ["facebook", "facebook"],
      ["fb", "facebook"],
      ["fb_ads", "facebook"],
      ["meta", "facebook"],
      ["l.instagram.com", "instagram"],
      ["ig", "instagram"],
      ["t.co", "x"],
      ["x.com", "x"],
      ["X", "x"],
      ["mobile.twitter.com", "x"],
      ["m.youtube.com", "youtube"],
      ["youtu.be", "youtube"],
      ["tiktok.com", "tiktok"],
      ["pinterest.co.uk", "pinterest"],
      ["pin.it", "pinterest"],
      ["reddit.com", "other"],
      ["threads.net", "other"],
      ["(not set)", "other"],
      ["", "other"],
    ];
    for (const [source, network] of cases) expect([source, networkOf(source)]).toEqual([source, network]);
  });

  it("doesn't take look-alikes for a network", () => {
    for (const source of ["metacritic.com", "xing.com", "figma.com", "lightbox.com", "igloo.com", "lnkd.example.com"]) {
      expect([source, networkOf(source)]).toEqual([source, "other"]);
    }
  });

  it("gives every network its own color", () => {
    expect(new Set(NETWORKS.map((n) => n.color)).size).toBe(NETWORKS.length);
  });
});

describe("socialTotals", () => {
  it("adds up the social channels and counts every session for the share", () => {
    const t = socialTotals([
      { channel: "Organic Social", ...m(80, 40, 4, 30) },
      { channel: "Paid Social", ...m(20, 5, 1, 15) },
      { channel: "Organic Search", ...m(300, 200, 20, 100) },
      { channel: "Direct", ...m(100) },
    ]);
    expect(t).toEqual({ sessions: 100, engagedSessions: 45, keyEvents: 5, newUsers: 45, allSessions: 500 });
    expect(share(t.sessions, t.allSessions)).toBe(0.2);
    expect(share(1, 0)).toBeNull();
  });
});

describe("socialDays", () => {
  it("has every day in the dates, each network's traffic on it, and nothing else", () => {
    const days = socialDays(
      [
        day("2026-12-01", "linkedin.com", 5),
        day("2026-12-01", "lnkd.in", 2),
        day("2026-12-01", "facebook", 3, "Paid Social", { keyEvents: 1 }),
        day("2026-12-03", "t.co", 1),
        day("2026-12-02", "google", 50, "Organic Search"),
        day("2026-11-30", "linkedin.com", 9),
      ],
      "2026-12-01",
      "2026-12-03"
    );
    expect(days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(days[0].networks.linkedin?.sessions).toBe(7);
    expect(days[0].networks.facebook?.sessions).toBe(3);
    expect(days[1].networks).toEqual({});
    expect(days[2].networks.x?.sessions).toBe(1);
    expect(networksIn(days)).toEqual(["linkedin", "facebook", "x"]);
    expect(networksIn(days, "keyEvents")).toEqual(["facebook"]);
  });
});

describe("networkRows", () => {
  it("sums each network, its paid sessions and its top sources, the most sessions first", () => {
    const rows = networkRows([
      day("2026-12-01", "linkedin.com", 5, "Organic Social", { engagedSessions: 3, keyEvents: 1, newUsers: 2 }),
      day("2026-12-02", "linkedin.com", 4),
      day("2026-12-02", "linkedin", 6, "Paid Social"),
      day("2026-12-02", "lnkd.in", 0),
      day("2026-12-01", "m.facebook.com", 30),
      day("2026-12-01", "google", 99, "Organic Search"),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["facebook", "linkedin"]);
    const li = rows[1];
    expect(li).toMatchObject({ sessions: 15, engagedSessions: 3, keyEvents: 1, newUsers: 2, paidSessions: 6 });
    expect(li.sources).toEqual([
      { source: "linkedin.com", sessions: 9 },
      { source: "linkedin", sessions: 6 },
    ]);
  });
});

describe("trendRows", () => {
  const days = socialDays(
    [day("2026-12-06", "linkedin.com", 2), day("2026-12-07", "linkedin.com", 3), day("2026-12-07", "fb", 4, "Paid Social", { keyEvents: 2 })],
    "2026-12-06",
    "2026-12-08"
  );

  it("gives each day a value per network and its posts", () => {
    const rows = trendRows(days, "sessions", "day", ["2026-12-07", "2026-12-07", "2026-12-01"]);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ date: "2026-12-07", linkedin: 3, facebook: 4, posts: 2, other: 0 });
    expect(trendRows(days, "keyEvents", "day", [])[1]).toMatchObject({ linkedin: 0, facebook: 2, posts: 0 });
  });

  it("adds days up into weeks", () => {
    // Dec 6 2026 is a Sunday: Sun to Tue are one week.
    const rows = trendRows(days, "sessions", "week", ["2026-12-08"]);
    expect(rows).toEqual([expect.objectContaining({ date: "2026-12-06", linkedin: 5, facebook: 4, posts: 1 })]);
  });
});

describe("deltas", () => {
  it("compares counts in percent and rates in points", () => {
    expect(countDelta(15, 10)).toEqual({ value: 50, unit: "%" });
    expect(countDelta(5, 0)).toBeNull();
    expect(countDelta(0, 0)).toEqual({ value: 0, unit: "%" });
    expect(countDelta(5, null)).toBeNull();
    expect(rateDelta(0.25, 0.2)?.unit).toBe("pts");
    expect(rateDelta(0.25, 0.2)?.value).toBeCloseTo(5);
    expect(rateDelta(null, 0.2)).toBeNull();
  });
});

const draft = (patch: Partial<DraftLinkInput> = {}): DraftLinkInput => ({
  id: "d1",
  platform: "linkedin",
  topic: "Spring launch",
  linkUrl: "https://acme.com/spring",
  campaign: "2026_q4_spring",
  utmContent: "li_spring_abcde",
  status: "posted",
  postedAt: "2026-12-02T15:00:00+00:00",
  postUrl: "https://www.linkedin.com/feed/update/1",
  ...patch,
});

describe("contentSocialPosts", () => {
  it("takes posted drafts, with their tagged link when they have one", () => {
    const posts = contentSocialPosts([
      draft(),
      draft({ id: "d2", platform: "facebook", linkUrl: null, postUrl: "javascript:alert(1)" }),
      draft({ id: "d3", status: "approved" }),
      draft({ id: "d4", postedAt: "not a time" }),
      draft({ id: "d5", postedAt: null }),
    ]);
    expect(posts.map((p) => p.id)).toEqual(["content:d1", "content:d2"]);
    expect(posts[0]).toMatchObject({
      from: "content",
      draftId: "d1",
      network: "linkedin",
      topic: "Spring launch",
      page: "https://acme.com/spring",
      campaign: "2026_q4_spring",
      utmContent: "li_spring_abcde",
      postUrl: "https://www.linkedin.com/feed/update/1",
    });
    expect(posts[0].link).toContain("utm_content=li_spring_abcde");
    expect(posts[1]).toMatchObject({ network: "facebook", link: null, page: "", postUrl: null });
  });
});

describe("bulkSocialPosts", () => {
  const value = {
    projects: [
      { id: "project-1", name: "Spring", rows: [{ id: "a", postedAt: "2026-12-01", generatedUrl: "https://acme.com/?utm_source=x" }] },
      {
        id: "social-posts",
        name: "Social posts",
        rows: [
          {
            id: "r1",
            baseUrl: "https://acme.com/webinar",
            source: "Instagram",
            medium: "social",
            campaign: " webinar ",
            content: "ig_story_1",
            generatedUrl: "https://acme.com/webinar?utm_source=Instagram&utm_medium=social&utm_campaign=webinar&utm_content=ig_story_1",
            postedAt: "2026-12-03",
            postUrl: "https://instagram.com/p/1",
          },
          { id: "r1", source: "tiktok", postedAt: "2026-12-04", generatedUrl: "", postUrl: "ftp://nope" },
          { id: "r3", source: "linkedin", generatedUrl: "https://acme.com/?utm_source=linkedin" },
          { id: "r4", source: "linkedin", postedAt: "2026-13-01" },
          null,
          7,
        ],
      },
    ],
  };

  it("reads the Social posts rows that have a Posted date", () => {
    const posts = bulkSocialPosts(value);
    expect(posts.map((p) => p.id)).toEqual(["bulk:r1", "bulk:r1-1"]);
    expect(posts[0]).toMatchObject({
      from: "bulk",
      draftId: null,
      network: "instagram",
      postedAt: "2026-12-03",
      page: "https://acme.com/webinar",
      campaign: "webinar",
      utmContent: "ig_story_1",
      postUrl: "https://instagram.com/p/1",
    });
    expect(posts[1]).toMatchObject({ network: "tiktok", link: null, utmContent: "", postUrl: null });
  });

  it("skips saved data that doesn't read", () => {
    for (const v of [null, "x", [], { projects: "x" }, { projects: [{ id: "social-posts", rows: "x" }] }, { projects: [null] }]) {
      expect(bulkSocialPosts(v)).toEqual([]);
    }
  });
});

const post = (id: string, postedAt: string, patch: Partial<SocialPost> = {}): SocialPost => ({
  id,
  from: postedAt.length === 10 ? "bulk" : "content",
  draftId: null,
  network: "linkedin",
  postedAt,
  topic: "",
  page: "https://acme.com",
  link: "https://acme.com/?utm_content=x",
  campaign: "c",
  utmContent: id,
  postUrl: null,
  ...patch,
});

describe("postsBetween", () => {
  it("keeps the posts that went out in the dates on the given calendar, newest first", () => {
    const posts = [
      post("a", "2026-12-01T23:30:00Z"),
      post("b", "2026-12-03"),
      post("c", "2026-11-30T10:00:00Z"),
      post("d", "2026-12-05"),
      post("e", "2026-12-03T08:00:00Z"),
    ];
    const utc = (iso: string) => iso.slice(0, 10);
    expect(postsBetween(posts, "2026-12-01", "2026-12-03", utc).map((p) => p.id)).toEqual(["e", "b", "a"]);
    // A calendar an hour ahead of UTC puts a on Dec 2.
    const ahead = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString().slice(0, 10);
    expect(postsBetween(posts, "2026-12-02", "2026-12-02", ahead).map((p) => p.id)).toEqual(["a"]);
  });
});

describe("postsForResults", () => {
  it("takes posts with a link and utm_content that can fall in the dates", () => {
    const posts = [
      post("edge-before", "2026-11-30T20:00:00Z"),
      post("too-early", "2026-11-29T20:00:00Z"),
      post("edge-after", "2026-12-04T03:00:00Z"),
      post("row-in", "2026-12-01"),
      post("row-out", "2026-11-30"),
      post("no-link", "2026-12-02T10:00:00Z", { link: null }),
      post("no-content", "2026-12-02T10:00:00Z", { utmContent: "" }),
    ];
    expect(postsForResults(posts, "2026-12-01", "2026-12-03").map((p) => p.id)).toEqual(["edge-after", "row-in", "edge-before"]);
  });

  it("reads at most MAX_RESULT_POSTS, the newest", () => {
    const many = Array.from({ length: MAX_RESULT_POSTS + 5 }, (_, i) => post(`p${i}`, `2026-12-02T${String(i % 24).padStart(2, "0")}:00:00Z`));
    expect(postsForResults(many, "2026-12-02", "2026-12-02")).toHaveLength(MAX_RESULT_POSTS);
  });
});

describe("socialPostResults", () => {
  it("adds up each post's sessions from the day before it went out, matching utm_content in any case", () => {
    const posts = [post("li_a", "2026-12-02T10:00:00Z"), post("ig_b", "2026-12-03"), post("none", "2026-12-03", { link: null })];
    const rows = [
      { date: "2026-11-30", key: "li_a", sessions: 50, engagedSessions: 50, keyEvents: 5 },
      { date: "2026-12-01", key: "LI_A", sessions: 2, engagedSessions: 1, keyEvents: 0 },
      { date: "2026-12-02", key: "li_a", sessions: 3, engagedSessions: 2, keyEvents: 1 },
      { date: "2026-12-03", key: "IG_B", sessions: 4, engagedSessions: 4, keyEvents: 2 },
    ];
    expect(socialPostResults(rows, posts)).toEqual({
      li_a: { sessions: 5, engagedSessions: 3, keyEvents: 1 },
      ig_b: { sessions: 4, engagedSessions: 4, keyEvents: 2 },
    });
  });
});

describe("socialPostsCsv", () => {
  it("writes each post with where it came from and its results", () => {
    const rows = socialPostsCsv(
      [post("c1", "2026-12-02T10:00:00Z", { topic: "Launch", network: "facebook" }), post("r1", "2026-12-03", { network: "other", link: null })],
      { c1: { sessions: 9, engagedSessions: 4, keyEvents: 1 } },
      (iso) => iso.slice(0, 10)
    );
    expect(rows[0]).toMatchObject({
      Posted: "2026-12-02",
      Network: "Facebook",
      From: "Content",
      Topic: "Launch",
      "Sessions since posted (GA4)": "9",
      "Key events since posted (GA4)": "1",
    });
    expect(rows[1]).toMatchObject({ Posted: "2026-12-03", Network: "Other social", From: "Social posts (Bulk Builder)", "Tagged link": "", "Sessions since posted (GA4)": "" });
  });
});

describe("cutNotice", () => {
  it("says which reports GA4 cut at its row limit", () => {
    expect(cutNotice({ days: false, results: false })).toBeNull();
    expect(cutNotice({ days: true, results: false })).toBe(
      "GA4 returns up to 100,000 rows a report and these dates have more, so the chart and the Networks table leave some days or sources out. Pick a shorter range to see them all."
    );
    expect(cutNotice({ days: false, results: true })).toBe(
      "GA4 returns up to 100,000 rows a report and these dates have more, so some posts' results leave days out. Pick a shorter range to see them all."
    );
    expect(cutNotice({ days: true, results: true })).toContain("leave some days or sources out, and some posts' results leave days out.");
  });
});

describe("postTitle", () => {
  it("names a post by its topic, else its page, else its network", () => {
    expect(postTitle(post("a", "2026-12-01", { topic: "  Spring sale  " }))).toBe("Spring sale");
    expect(postTitle(post("b", "2026-12-01", { page: "https://acme.com/pricing/" }))).toBe("acme.com/pricing");
    expect(postTitle(post("c", "2026-12-01", { page: "", network: "facebook" }))).toBe("Facebook post");
  });
});

describe("sortPosts", () => {
  it("keeps the given order, or puts the most sessions or key events first and posts without results last", () => {
    const posts = [post("a", "2026-12-03"), post("b", "2026-12-02"), post("c", "2026-12-01"), post("d", "2026-11-30")];
    const results = {
      a: { sessions: 2, engagedSessions: 1, keyEvents: 0 },
      b: { sessions: 9, engagedSessions: 4, keyEvents: 1 },
      d: { sessions: 2, engagedSessions: 2, keyEvents: 3 },
    };
    expect(sortPosts(posts, results, "posted").map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
    expect(sortPosts(posts, results, "sessions").map((p) => p.id)).toEqual(["b", "a", "d", "c"]);
    expect(sortPosts(posts, results, "keyEvents").map((p) => p.id)).toEqual(["d", "b", "a", "c"]);
  });
});
