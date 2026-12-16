import { describe, expect, it } from "vitest";
import {
  MAX_ADS,
  adsCsv,
  cleanDomain,
  googleAd,
  isGoogleAdvertiserId,
  isLongRunning,
  isMetaPageId,
  isNew,
  mergeAds,
  metaAd,
  summarize,
} from "@/lib/competitor-ads";

const TODAY = "2026-12-16";

// Shaped like SearchApi's meta_ad_library `ads[]` (trimmed).
const metaRaw = (over: Record<string, unknown> = {}) => ({
  ad_archive_id: "1045733057481599",
  page_id: "80379486838",
  is_active: true,
  start_date: "2026-08-01T07:00:00Z",
  end_date: "2026-12-15T08:00:00Z",
  publisher_platform: ["FACEBOOK", "INSTAGRAM"],
  snapshot: {
    page_name: "Example Shoes",
    body: { text: "New season, new shoes." },
    title: "Example Shoes",
    cta_text: "Shop now",
    display_format: "IMAGE",
    link_url: "https://example.com/shop",
    images: [{ original_image_url: "https://cdn.example/o.jpg", resized_image_url: "https://cdn.example/r.jpg" }],
    videos: [],
    cards: [],
  },
  ...over,
});

// Shaped like google_ads_transparency_center `ad_creatives[]`.
const googleRaw = (over: Record<string, unknown> = {}) => ({
  position: 1,
  id: "CR03335465984256376833",
  target_domain: "example.com",
  advertiser: { id: "AR17828074650563772417", name: "Example Inc." },
  first_shown_datetime: "2026-12-10T20:18:39Z",
  last_shown_datetime: "2026-12-15T19:41:49Z",
  total_days_shown: 6,
  format: "video",
  details_link: "https://adstransparency.google.com/advertiser/AR17828074650563772417/creative/CR03335465984256376833",
  ...over,
});

describe("ids and domains", () => {
  it("checks a Facebook page ID and a Google advertiser ID", () => {
    expect(isMetaPageId("80379486838")).toBe(true);
    expect(isMetaPageId("8037x")).toBe(false);
    expect(isMetaPageId(80379486838)).toBe(false);
    expect(isGoogleAdvertiserId("AR17828074650563772417")).toBe(true);
    expect(isGoogleAdvertiserId("CR17828074650563772417")).toBe(false);
  });

  it("reads a website as a bare domain", () => {
    expect(cleanDomain("https://www.Example.com/shop?x=1")).toBe("example.com");
    expect(cleanDomain("shop.example.co.uk")).toBe("shop.example.co.uk");
    expect(cleanDomain("example")).toBeNull();
    expect(cleanDomain("exa mple.com")).toBeNull();
    expect(cleanDomain("")).toBeNull();
  });

  it("reads a long crafted domain quickly", () => {
    const t = Date.now();
    expect(cleanDomain(`${"a".repeat(60)}.`.repeat(5) + "!")).toBeNull();
    expect(cleanDomain("a-".repeat(150))).toBeNull();
    expect(Date.now() - t).toBeLessThan(200);
  });
});

describe("Meta ads", () => {
  it("keeps what the page shows", () => {
    expect(metaAd(metaRaw(), TODAY)).toEqual({
      platform: "meta",
      id: "1045733057481599",
      start: "2026-08-01",
      last: "2026-12-15",
      days: 137,
      active: true,
      format: "image",
      placements: ["facebook", "instagram"],
      text: "New season, new shoes.",
      title: "Example Shoes",
      cta: "Shop now",
      link: "https://example.com/shop",
      image: "https://cdn.example/r.jpg",
      url: "https://www.facebook.com/ads/library/?id=1045733057481599",
    });
  });

  it("falls back to the first card, names catalog ads, and caps an active ad at today", () => {
    const a = metaAd(
      metaRaw({
        end_date: "2027-01-01T00:00:00Z",
        snapshot: {
          title: "{{product.name}}",
          display_format: "DPA",
          cards: [{ body: "Card text", title: "Card title", cta_text: "Shop Now", link_url: "https://example.com/p", resized_image_url: "https://cdn.example/c.jpg" }],
        },
      }),
      TODAY
    )!;
    expect([a.format, a.title, a.text, a.cta, a.link, a.image, a.last]).toEqual([
      "catalog", "Card title", "Card text", "Shop Now", "https://example.com/p", "https://cdn.example/c.jpg", TODAY,
    ]);
  });

  it("drops an ad without an id and links only to web addresses", () => {
    expect(metaAd({ ad_archive_id: "abc" }, TODAY)).toBeNull();
    expect(metaAd(null, TODAY)).toBeNull();
    const a = metaAd(metaRaw({ snapshot: { link_url: "javascript:alert(1)", images: [{ resized_image_url: "data:x" }] } }), TODAY)!;
    expect([a.link, a.image]).toEqual(["", ""]);
  });
});

describe("Google ads", () => {
  it("keeps what the page shows, active when shown in the last 3 days", () => {
    const a = googleAd(googleRaw(), TODAY)!;
    expect(a).toMatchObject({ platform: "google", id: "CR03335465984256376833", start: "2026-12-10", last: "2026-12-15", days: 6, active: true, format: "video", title: "example.com" });
    expect(a.url).toContain("adstransparency.google.com");
    expect(googleAd(googleRaw({ last_shown_datetime: "2026-11-01T00:00:00Z" }), TODAY)!.active).toBe(false);
    expect(googleAd(googleRaw({ id: "AR1" }), TODAY)).toBeNull();
    expect(googleAd(googleRaw({ total_days_shown: undefined }), TODAY)!.days).toBe(6);
  });
});

describe("the list and its summary", () => {
  const long = metaAd(metaRaw(), TODAY)!;
  const fresh = googleAd(googleRaw(), TODAY)!;

  it("flags long-running and new ads", () => {
    expect([isLongRunning(long), isNew(long, TODAY)]).toEqual([true, false]);
    expect([isLongRunning(fresh), isNew(fresh, TODAY)]).toEqual([false, true]);
  });

  it("merges newest first, each ad once, capped", () => {
    expect(mergeAds([long, fresh, long, null]).map((a) => a.id)).toEqual([fresh.id, long.id]);
    const many = Array.from({ length: MAX_ADS + 5 }, (_, i) => ({ ...long, id: String(i) }));
    expect(mergeAds(many)).toHaveLength(MAX_ADS);
  });

  it("sums up and names what they skip", () => {
    const s = summarize([long, fresh], TODAY, ["meta", "google"]);
    expect(s).toMatchObject({ total: 2, active: 2, longRunning: 1, fresh: 1, byPlatform: { meta: 1, google: 1 } });
    expect(s.skips).toEqual([
      "Meta: no ads on Messenger, Threads",
      "Meta: no video or carousel ads",
      "Google: no text or image ads",
    ]);
    expect(summarize([long], TODAY, ["meta", "google"]).skips).toContain("Google: no active ads found");
  });

  it("exports one row per ad", () => {
    const rows = adsCsv("Example", [long], TODAY);
    expect(rows[0]).toMatchObject({ Competitor: "Example", Library: "Meta", "Runs on": "Facebook, Instagram", Days: "137", "Long-running": "Yes", New: "No" });
  });
});
