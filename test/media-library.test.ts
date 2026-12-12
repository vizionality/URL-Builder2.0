import { describe, it, expect } from "vitest";
import {
  GOOGLE_SCORE,
  UPLOAD_SCORE,
  aspectLabel,
  buildGoogleImages,
  cleanCampaign,
  cleanName,
  cleanUtmContent,
  contentSlug,
  fileExtension,
  filterMedia,
  formatBytes,
  googleStatus,
  imageRates,
  mediaCsvRows,
  nameFromFile,
  parseChannel,
  parseUploadStatus,
  placementOf,
  scoreItems,
  scoreNote,
  scoreUploads,
  sortMedia,
  suggestedUtm,
  uniqueSlug,
  uploadProblem,
  uploadRates,
  type GoogleImage,
  type MediaItem,
  type ScoreItem,
  type StoredImage,
  type StoredImageDaily,
  type StoredImageLink,
  type UploadImage,
} from "@/lib/media-library";

const item = (key: string, volume: number, rates: [number, number][], group = "g"): ScoreItem => ({
  key,
  group,
  volume,
  rates: rates.map(([num, den]) => ({ num, den })),
});

describe("scoreItems", () => {
  it("compares each rate with the group's: 50 average, about 88 twice it, about 12 half", () => {
    const rule = { minVolume: 10, minPeers: 3, priors: [0] };
    // Pooled rate: 8 / 400 = 2%.
    const s = scoreItems(
      [item("a", 100, [[1, 100]]), item("b", 100, [[1, 100]]), item("c", 100, [[4, 100]]), item("d", 100, [[2, 100]])],
      rule
    );
    expect(s.get("a")).toEqual({ value: 12, reason: "ok", peers: 4, used: [0] });
    // The same rate scores the same.
    expect(s.get("b")?.value).toBe(12);
    expect(s.get("c")?.value).toBe(88);
    expect(s.get("d")?.value).toBe(50);
  });

  it("averages the scores of each rate", () => {
    const rule = { minVolume: 10, minPeers: 3, priors: [0, 0] };
    const s = scoreItems(
      [
        item("a", 100, [[5, 100], [0, 5]]),
        item("b", 100, [[3, 100], [3, 3]]),
        item("c", 100, [[1, 100], [0, 1]]),
      ],
      rule
    );
    // a: CTR 5% vs 3% (81.4), no conversions vs 33% (0) -> 41.
    expect(s.get("a")?.value).toBe(41);
    // b: CTR at the average (50), conversion rate 3x it (96.0) -> 73.
    expect(s.get("b")?.value).toBe(73);
    // c: CTR a third of it (4.0), no conversions (0) -> 2.
    expect(s.get("c")?.value).toBe(2);
    expect(s.get("a")?.used).toEqual([0, 1]);
  });

  it("leaves out a rate nobody in the group has", () => {
    const s = scoreItems(
      [item("a", 100, [[5, 100], [0, 5]]), item("b", 100, [[3, 100], [0, 3]]), item("c", 100, [[1, 100], [0, 1]])],
      { minVolume: 10, minPeers: 3, priors: [0, 0] }
    );
    expect(s.get("a")).toEqual({ value: 81, reason: "ok", peers: 3, used: [0] });
    expect(s.get("c")?.value).toBe(4);
  });

  it("pulls small samples toward the group's rate", () => {
    // b's raw rate (2/3) beats a's (40/100), but 3 clicks is little evidence:
    // with 20 clicks at the pooled rate (52/203) added, a comes out ahead.
    const rule = { minVolume: 1, minPeers: 3, priors: [20] };
    const s = scoreItems([item("a", 100, [[40, 100]]), item("b", 3, [[2, 3]]), item("c", 100, [[10, 100]])], rule);
    expect(s.get("a")?.value).toBe(75);
    expect(s.get("b")?.value).toBe(63);
    expect(s.get("c")?.value).toBe(11);
    // Without the prior, b would top the group.
    const raw = scoreItems([item("a", 100, [[40, 100]]), item("b", 3, [[2, 3]]), item("c", 100, [[10, 100]])], { ...rule, priors: [0] });
    expect(raw.get("b")!.value!).toBeGreaterThan(raw.get("a")!.value!);
  });

  it("says why there's no score", () => {
    const rule = { minVolume: 100, minPeers: 3, priors: [0] };
    const s = scoreItems(
      [
        item("none", 0, [[0, 0]]),
        item("small", 50, [[1, 50]]),
        item("x1", 200, [[1, 200]], "two"),
        item("x2", 200, [[2, 200]], "two"),
        item("z1", 200, [[0, 200]], "zero"),
        item("z2", 200, [[0, 200]], "zero"),
        item("z3", 200, [[0, 200]], "zero"),
      ],
      rule
    );
    expect(s.get("none")?.reason).toBe("no_results");
    expect(s.get("small")).toEqual({ value: null, reason: "low_volume", peers: 0, used: [] });
    expect(s.get("x1")).toEqual({ value: null, reason: "few_peers", peers: 2, used: [] });
    expect(s.get("z1")).toEqual({ value: null, reason: "no_signal", peers: 3, used: [] });
  });

  it("keeps groups apart", () => {
    const rule = { minVolume: 1, minPeers: 3, priors: [0] };
    const list = [1, 2, 3].flatMap((n) => [item(`a${n}`, 100, [[n, 100]], "A"), item(`b${n}`, 100, [[n * 10, 100]], "B")]);
    const s = scoreItems(list, rule);
    // Group B's rates are 10x group A's, but each is compared with its own group.
    expect(s.get("a3")?.value).toBe(76);
    expect(s.get("b3")?.value).toBe(76);
    expect(s.get("a1")?.value).toBe(12);
    expect(s.get("b1")?.value).toBe(12);
  });

  it("uses the documented thresholds", () => {
    expect(GOOGLE_SCORE).toEqual({ minVolume: 1000, minPeers: 3, priors: [500, 20] });
    expect(UPLOAD_SCORE).toEqual({ minVolume: 100, minPeers: 3, priors: [50, 50] });
  });
});

describe("Google Ads images", () => {
  it("maps placements and policy statuses", () => {
    expect(placementOf("pmax", null)).toBe("pmax");
    expect(placementOf("ads", "DEMAND_GEN")).toBe("demand_gen");
    expect(placementOf("ads", "DISCOVERY")).toBe("demand_gen");
    expect(placementOf("ads", "MULTI_CHANNEL")).toBe("app");
    expect(placementOf("account", null)).toBe("search");
    expect(placementOf("ad_group", "SEARCH")).toBe("search");
    expect(placementOf("campaign", "PERFORMANCE_MAX")).toBe("pmax");
    expect(placementOf("campaign", "SHOPPING")).toBe("other");

    expect(googleStatus("APPROVED", "REVIEWED")).toBe("approved");
    expect(googleStatus("APPROVED_LIMITED", "REVIEWED")).toBe("limited");
    expect(googleStatus("AREA_OF_INTEREST_ONLY", null)).toBe("limited");
    expect(googleStatus("DISAPPROVED", "UNDER_APPEAL")).toBe("disapproved");
    expect(googleStatus("UNKNOWN", "REVIEW_IN_PROGRESS")).toBe("in_review");
    expect(googleStatus(null, null)).toBe("unknown");
  });

  const catalog = (id: string, extra: Partial<StoredImage> = {}): StoredImage => ({
    customer_id: "1111111111",
    asset_id: id,
    name: `Image ${id} name`,
    url: `https://tpc.googlesyndication.com/simgad/${id}`,
    width: 1200,
    height: 628,
    file_size: "52000",
    mime_type: "image/png",
    source: "ADVERTISER",
    approval_status: "APPROVED",
    review_status: "REVIEWED",
    first_seen_at: "2026-11-01T10:00:00Z",
    ...extra,
  });
  const day = (id: string, date: string, impressions: number, clicks: number, conversions: number, extra: Partial<StoredImageDaily> = {}): StoredImageDaily => ({
    customer_id: "1111111111",
    date,
    asset_id: id,
    source: "pmax",
    campaign_id: "55",
    field_type: "MARKETING_IMAGE",
    campaign_name: "PMax",
    channel_type: "PERFORMANCE_MAX",
    impressions: String(impressions),
    clicks,
    cost_micros: clicks * 1_000_000,
    conversions,
    conversions_value: conversions * 50,
    ...extra,
  });

  it("sums results in the range, by placement and campaign, and scores within the account", () => {
    const links: StoredImageLink[] = [
      {
        customer_id: "1111111111",
        asset_id: "4",
        source: "display",
        campaign_id: "66",
        group_id: "8",
        ad_id: "77",
        field_type: "MARKETING_IMAGE",
        campaign_name: "Display",
        group_name: "Ad group",
        status: "ENABLED",
      },
    ];
    const images = buildGoogleImages(
      [catalog("1"), catalog("2"), catalog("3"), catalog("4"), catalog("5", { approval_status: "DISAPPROVED" })],
      links,
      [
        day("1", "2026-11-02", 3000, 90, 9),
        day("1", "2026-11-03", 2000, 60, 6, { campaign_name: "PMax renamed" }),
        day("1", "2026-10-01", 99999, 9999, 999), // outside the range
        day("1", "2026-11-03", 500, 5, 0, { source: "ads", campaign_id: "70", campaign_name: "Demand Gen", channel_type: "DEMAND_GEN" }),
        day("2", "2026-11-02", 4000, 40, 2),
        day("3", "2026-11-02", 5000, 20, 0),
        day("5", "2026-11-02", 500, 2, 0),
        day("9", "2026-11-02", 10, 0, 0), // results but not in the library
      ],
      { start: "2026-11-01", end: "2026-11-30" }
    );
    const byId = new Map(images.map((i) => [i.assetId, i]));
    expect(images).toHaveLength(6);

    const one = byId.get("1")!;
    expect(one.totals).toEqual({ impressions: 5500, clicks: 155, costMicros: 155_000_000, conversions: 15, conversionsValue: 750 });
    expect(one.placement).toBe("pmax");
    expect(one.uses.map((u) => [u.placement, u.campaignName, u.impressions])).toEqual([
      ["pmax", "PMax renamed", 5000],
      ["demand_gen", "Demand Gen", 500],
    ]);
    expect(one.status).toBe("approved");
    expect(one.fileSize).toBe(52000);
    expect(one.role).toBe("image");
    // In Performance Max (pooled CTR 1.5%, conversion rate 8.1%): CTR 3% (86.6)
    // and conversion rate 10% (63.3), each smoothed toward the pool -> 75.
    expect(one.score).toEqual({ value: 75, reason: "ok", peers: 3, used: [0, 1] });
    expect(byId.get("2")!.score.value).toBe(28);
    expect(byId.get("3")!.score.value).toBe(8);

    // Display: set up, but Google gives no per-image results.
    const four = byId.get("4")!;
    expect(four.placement).toBe("display");
    expect(four.score.reason).toBe("no_results");
    expect(scoreNote(four)).toBe("Google doesn't report results per image in Responsive Display ads.");

    expect(byId.get("5")!.score.reason).toBe("low_volume");
    expect(byId.get("5")!.status).toBe("disapproved");
    expect(byId.get("9")!.name).toBe("Image 9");
    expect(byId.get("9")!.url).toBeNull();
  });

  it("compares logos with logos", () => {
    const images = buildGoogleImages(
      [],
      [],
      [
        day("1", "2026-11-02", 2000, 20, 0),
        day("2", "2026-11-02", 2000, 40, 0),
        day("3", "2026-11-02", 2000, 60, 0),
        day("4", "2026-11-02", 2000, 2, 0, { field_type: "LOGO" }),
      ],
      { start: "2026-11-01", end: "2026-11-30" }
    );
    const logo = images.find((i) => i.assetId === "4")!;
    expect(logo.role).toBe("logo");
    expect(logo.score.reason).toBe("few_peers");
    // Images only: CTRs 1%, 2%, 3% against a pooled 2%, no conversions to compare.
    expect(images.find((i) => i.assetId === "3")!.score).toEqual({ value: 73, reason: "ok", peers: 3, used: [0] });
    expect(images.find((i) => i.assetId === "2")!.score.value).toBe(50);
    expect(images.find((i) => i.assetId === "1")!.score.value).toBe(19);
  });
});

describe("uploads", () => {
  it("checks files", () => {
    expect(uploadProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(uploadProblem({ type: "image/svg+xml", size: 1000 })).toMatch(/PNG, JPEG, WebP or GIF/);
    expect(uploadProblem({ type: "image/jpeg", size: 0 })).toMatch(/empty/);
    expect(uploadProblem({ type: "image/webp", size: 10 * 1024 * 1024 + 1 })).toMatch(/10 MB/);
    expect(fileExtension("image/jpeg")).toBe("jpg");
    expect(parseChannel("linkedin")).toBe("linkedin");
    expect(parseChannel("tiktok")).toBeNull();
    expect(parseUploadStatus("in_review")).toBe("in_review");
    expect(parseUploadStatus("winner")).toBeNull();
  });

  it("cleans names, campaigns and utm_content", () => {
    expect(nameFromFile("Summer Sale  hero.v2.png")).toBe("Summer Sale hero.v2");
    expect(nameFromFile(".png")).toBe("Image");
    expect(cleanName("  Hero   v2 ")).toBe("Hero v2");
    expect(cleanName("")).toBeNull();
    expect(cleanName("x".repeat(121))).toBeNull();
    expect(cleanCampaign("  2026_q1_summer_sale ")).toBe("2026_q1_summer_sale");
    expect(cleanCampaign("   ")).toBeNull();
    expect(contentSlug("Summer Sale: Héro v2!")).toBe("summer_sale_hero_v2");
    expect(contentSlug("!!!")).toBe("image");
    expect(contentSlug("a".repeat(70))).toHaveLength(60);
    expect(uniqueSlug("hero", new Set())).toBe("hero");
    expect(uniqueSlug("hero", new Set(["hero", "hero_2"]))).toBe("hero_3");
    expect(uniqueSlug("x".repeat(80), new Set(["x".repeat(80)]))).toBe(`${"x".repeat(78)}_2`);
    expect(cleanUtmContent(" Hero-V2.jpg ")).toBe("hero-v2.jpg");
    expect(cleanUtmContent("hero v2")).toBeNull();
    expect(cleanUtmContent("_hero")).toBeNull();
    expect(suggestedUtm("meta")).toEqual({ source: "facebook", medium: "social" });
  });

  it("scores uploads against the same channel", () => {
    const u = (key: string, channel: "linkedin" | "meta", sessions: number, engaged: number, keyEvents: number) => ({
      key,
      channel,
      results: { sessions, engagedSessions: engaged, keyEvents },
    });
    const s = scoreUploads([
      u("a", "linkedin", 400, 300, 20),
      u("b", "linkedin", 400, 200, 10),
      u("c", "linkedin", 400, 100, 0),
      u("d", "meta", 400, 100, 0),
      { key: "e", channel: "meta", results: null },
    ]);
    // Key event rate 5% vs 2.5% (86.2), engagement 75% vs 50% (74.3) -> 80.
    expect(s.get("a")).toEqual({ value: 80, reason: "ok", peers: 3, used: [0, 1] });
    expect(s.get("b")?.value).toBe(50);
    expect(s.get("c")?.value).toBe(8);
    expect(s.get("d")?.reason).toBe("few_peers");
    expect(s.get("e")?.reason).toBe("no_results");
  });
});

const google = (assetId: string, extra: Partial<GoogleImage> = {}): GoogleImage => ({
  kind: "google",
  customerId: "1111111111",
  assetId,
  name: `Google ${assetId}`,
  url: null,
  width: 1200,
  height: 628,
  fileSize: null,
  mimeType: null,
  automatic: false,
  status: "approved",
  firstSeenAt: "2026-11-01T10:00:00Z",
  role: "image",
  placement: "pmax",
  totals: { impressions: 1000, clicks: 10, costMicros: 20_000_000, conversions: 2, conversionsValue: 100 },
  uses: [{ placement: "pmax", campaignId: "55", campaignName: "Brand PMax", impressions: 1000, clicks: 10, costMicros: 20_000_000, conversions: 2, conversionsValue: 100 }],
  links: [],
  score: { value: null, reason: "low_volume", peers: 0, used: [] },
  ...extra,
  key: `g:${extra.customerId ?? "1111111111"}:${assetId}`,
});
const upload =(id: string, extra: Partial<UploadImage> = {}): UploadImage => ({
  kind: "upload",
  key: `u:${id}`,
  id,
  name: `Upload ${id}`,
  channel: "linkedin",
  campaign: null,
  status: "draft",
  utmContent: `upload_${id}`,
  mimeType: "image/png",
  fileSize: 1000,
  width: 1080,
  height: 1080,
  thumbUrl: null,
  fullUrl: null,
  uploadedBy: "a@example.com",
  uploadedAt: "2026-11-05T10:00:00Z",
  updatedBy: null,
  updatedAt: "2026-11-05T10:00:00Z",
  results: { sessions: 200, engagedSessions: 120, keyEvents: 4 },
  score: { value: null, reason: "few_peers", peers: 1, used: [] },
  ...extra,
});

describe("filters, sorting and CSV", () => {
  const items: MediaItem[] = [
    google("100", { score: { value: 40, reason: "ok", peers: 3, used: [0] } }),
    google("2000", { customerId: "2222222222", status: "disapproved", firstSeenAt: "2026-11-01T10:00:00Z" }),
    upload("a", { score: { value: 90, reason: "ok", peers: 3, used: [0, 1] }, channel: "meta", campaign: "spring_sale" }),
    upload("b", { uploadedAt: "2026-11-09T10:00:00Z", status: "approved" }),
  ];

  it("filters by source, channel, status, account and text", () => {
    const keys = (list: MediaItem[]) => list.map((i) => i.key);
    const none = { query: "", source: "" as const, channel: "" as const, status: "" as const, account: "" };
    expect(filterMedia(items, none)).toHaveLength(4);
    expect(keys(filterMedia(items, { ...none, source: "upload" }))).toEqual(["u:a", "u:b"]);
    expect(keys(filterMedia(items, { ...none, channel: "google" }))).toEqual(["g:1111111111:100", "g:2222222222:2000"]);
    expect(keys(filterMedia(items, { ...none, channel: "meta" }))).toEqual(["u:a"]);
    expect(keys(filterMedia(items, { ...none, status: "disapproved" }))).toEqual(["g:2222222222:2000"]);
    expect(keys(filterMedia(items, { ...none, account: "1111111111" }))).toEqual(["g:1111111111:100", "u:a", "u:b"]);
    expect(keys(filterMedia(items, { ...none, query: "brand pmax" }))).toEqual(["g:1111111111:100", "g:2222222222:2000"]);
    expect(keys(filterMedia(items, { ...none, query: "SPRING" }))).toEqual(["u:a"]);
  });

  it("sorts by score, newest and name", () => {
    expect(sortMedia(items, "score").map((i) => i.key)).toEqual(["u:a", "g:1111111111:100", "g:2222222222:2000", "u:b"]);
    expect(sortMedia(items, "newest").map((i) => i.key)).toEqual(["u:b", "u:a", "g:2222222222:2000", "g:1111111111:100"]);
    expect(sortMedia(items, "name").map((i) => i.name)).toEqual(["Google 100", "Google 2000", "Upload a", "Upload b"]);
  });

  it("writes CSV rows for both kinds", () => {
    const rows = mediaCsvRows(items.slice(0, 1).concat(items.slice(2, 3)), () => ({ name: "Main account", currency: "USD" }));
    expect(rows[0]).toMatchObject({
      Source: "Google Ads",
      Account: "Main account",
      Placement: "Performance Max",
      Impressions: "1000",
      CTR: "1.00%",
      "Conversion rate": "20.00%",
      Cost: "20",
      "Cost per conversion": "10",
      Currency: "USD",
      Score: "40",
      "Asset ID": "100",
    });
    expect(rows[1]).toMatchObject({
      Source: "Uploaded",
      Channel: "Meta",
      Sessions: "200",
      "Engagement rate": "60.00%",
      "Key event rate": "2.00%",
      utm_content: "upload_a",
      Score: "90",
    });
    expect(Object.keys(rows[0])).toEqual(Object.keys(rows[1]));
  });
});

describe("labels", () => {
  it("names aspect ratios and sizes", () => {
    expect(aspectLabel(1200, 628)).toBe("1.91:1");
    expect(aspectLabel(1080, 1080)).toBe("1:1");
    expect(aspectLabel(960, 1200)).toBe("4:5");
    expect(aspectLabel(1080, 1920)).toBe("9:16");
    expect(aspectLabel(1000, 300)).toBe("3.33:1");
    expect(aspectLabel(1200, 400)).toBe("3:1");
    expect(aspectLabel(500, 1250)).toBe("1:2.5");
    expect(aspectLabel(null, 100)).toBeNull();
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(52000)).toBe("51 KB");
    expect(formatBytes(2.5 * 1024 * 1024)).toBe("2.5 MB");
  });

  it("derives rates from sums", () => {
    expect(imageRates({ impressions: 0, clicks: 0, costMicros: 0, conversions: 0, conversionsValue: 0 })).toEqual({
      ctr: null,
      conversionRate: null,
      cost: 0,
      costPerConversion: null,
    });
    expect(uploadRates(null)).toEqual({ engagementRate: null, keyEventRate: null });
  });

  it("explains each score without dashes", () => {
    const notes = [
      scoreNote(google("1", { score: { value: 70, reason: "ok", peers: 4, used: [0, 1] } })),
      scoreNote(google("1", { score: { value: 70, reason: "ok", peers: 4, used: [0] } })),
      scoreNote(google("1", { role: "logo", score: { value: null, reason: "few_peers", peers: 1, used: [] } })),
      scoreNote(upload("a", { score: { value: 50, reason: "ok", peers: 3, used: [1] } })),
      scoreNote(upload("a", { score: { value: null, reason: "low_volume", peers: 0, used: [] } })),
      scoreNote(upload("a", { results: null, score: { value: null, reason: "no_results", peers: 0, used: [] } })),
    ];
    expect(notes[0]).toBe(
      "Compares its click-through and conversion rates in Performance Max with the account's 3 other images there (1,000+ impressions in these dates). 50 is their average; higher is better."
    );
    expect(notes[1]).toMatch(/No conversions to compare\.$/);
    expect(notes[2]).toMatch(/^Not enough logos to compare/);
    expect(notes[3]).toBe(
      "Compares its engagement rate with 2 other LinkedIn uploads (100+ GA4 sessions in these dates). 50 is their average; higher is better."
    );
    expect(notes[4]).toMatch(/utm_content=upload_a/);
    expect(notes[5]).toBe("GA4 results aren't available, so there's no score.");
    for (const n of notes) expect(n).not.toMatch(/—|–/);
  });
});
