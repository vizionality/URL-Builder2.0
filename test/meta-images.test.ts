import { afterEach, describe, expect, it, vi } from "vitest";
import { creativeHashes, isMetaImageUrl, parseAdImage, readMetaImages } from "@/lib/meta-images";
import { metaLabel, parseRef, pickCandidates, type MetaCandidate } from "@/lib/campaign-plan-images";
import { PICK_REF_RE } from "@/lib/campaign-plans";
import { fetchGoogleImage } from "@/lib/plan-image-files";

afterEach(() => vi.unstubAllGlobals());

const H1 = "0123456789abcdef0123456789abcdef";
const H2 = "fedcba9876543210fedcba9876543210";
const URL1 = "https://scontent-iad3-1.xx.fbcdn.net/v/t45.1600-4/abc.jpg?oh=1&oe=2";

const meta = (o: Partial<MetaCandidate> & { hash: string }): MetaCandidate => ({
  adAccountId: "555",
  name: `Img ${o.hash.slice(0, 4)}`,
  url: URL1,
  width: 1080,
  height: 1080,
  running: false,
  createdTime: "2026-11-01T00:00:00+0000",
  ...o,
});

describe("Meta image reads", () => {
  it("accepts only Meta's image CDN", () => {
    expect(isMetaImageUrl(URL1)).toBe(true);
    expect(isMetaImageUrl("http://scontent.xx.fbcdn.net/a.jpg")).toBe(false);
    expect(isMetaImageUrl("https://fbcdn.net.evil.com/a.jpg")).toBe(false);
    expect(isMetaImageUrl("https://user:pw@scontent.fbcdn.net/a.jpg")).toBe(false);
    expect(isMetaImageUrl("not a url")).toBe(false);
  });

  it("parses images and the hashes ads use", () => {
    const running = new Set([H1]);
    expect(parseAdImage({ hash: H1.toUpperCase(), name: " Patio ", url: URL1, width: 1200, height: 628, status: "ACTIVE" }, running)).toMatchObject({
      hash: H1,
      name: "Patio",
      running: true,
      width: 1200,
    });
    expect(parseAdImage({ hash: H1, url: URL1, status: "DELETED" }, running)).toBeNull();
    expect(parseAdImage({ hash: H1, url: "https://example.com/a.jpg" }, running)).toBeNull();
    expect(parseAdImage({ hash: "nope", url: URL1 }, running)).toBeNull();
    expect(
      creativeHashes({
        image_hash: H1,
        object_story_spec: { link_data: { child_attachments: [{ image_hash: H2 }, { image_hash: "bad" }] } },
        asset_feed_spec: { images: [{ hash: H1 }] },
      })
    ).toEqual([H1, H2, H1]);
  });

  it("reads the library and active ads with GET only", async () => {
    const paths: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        expect(init.method).toBe("GET");
        const u = new URL(url);
        paths.push(u.pathname);
        if (u.pathname.endsWith("/adimages")) return new Response(JSON.stringify({ data: [{ hash: H1, url: URL1, status: "ACTIVE" }, { hash: H2, url: URL1, status: "ACTIVE" }] }));
        return new Response(JSON.stringify({ data: [{ creative: { image_hash: H2 } }] }));
      })
    );
    const imgs = await readMetaImages("555", "T", "S");
    expect(imgs.map((i) => [i.hash, i.running])).toEqual([
      [H1, false],
      [H2, true],
    ]);
    expect(paths.sort()).toEqual(["/v26.0/act_555/adimages", "/v26.0/act_555/ads"]);
  });
});

describe("Meta images in Pick images", () => {
  it("adds them beside Google Ads images, running ones first, with a ref", () => {
    const list = pickCandidates({ uploads: [], google: [], meta: [meta({ hash: H1 }), meta({ hash: H2, running: true })] });
    expect(list.map((i) => i.ref)).toEqual([`m:555:${H2}`, `m:555:${H1}`]);
    expect(list[0]).toMatchObject({ source: "meta", file: { url: URL1 } });
    expect(metaLabel(meta({ hash: H2, name: "Patio set", running: true }))).toBe('Meta ads: "Patio set", 1080 x 1080 (1:1), used in an active ad now');
    expect(pickCandidates({ uploads: [], google: [], meta: [meta({ hash: H1, url: "https://example.com/x.jpg" })] })).toEqual([]);
  });

  it("parses and keeps Meta refs", () => {
    expect(parseRef(`m:555:${H1}`)).toEqual({ kind: "meta", adAccountId: "555", hash: H1 });
    expect(parseRef("m:abc:xyz")).toBeNull();
    expect(PICK_REF_RE.test(`m:555:${H1}`)).toBe(true);
  });

  it("fetches small copies only from Google's or Meta's image host, without redirects", async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.redirect).toBe("error");
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
    });
    expect(await fetchGoogleImage(URL1, fetcher)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await fetchGoogleImage("https://example.com/a.jpg", fetcher)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
