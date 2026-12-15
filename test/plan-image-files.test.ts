import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { PICK_IMAGE_SIDE, clearSmallImages, fetchGoogleImage, shrink, smallImages } from "@/lib/plan-image-files";
import type { PlanImage } from "@/lib/campaign-plan-images";

const GOOGLE = "https://tpc.googlesyndication.com/simgad/123";

async function png(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 0.5 } } }).png().toBuffer());
}

async function sizeOf(base64: string) {
  const m = await sharp(Buffer.from(base64, "base64")).metadata();
  return { width: m.width, height: m.height, format: m.format };
}

function imageResponse(bytes: Uint8Array, headers: Record<string, string> = {}): Response {
  return new Response(Buffer.from(bytes), { status: 200, headers: { "content-type": "image/png", ...headers } });
}

const upload = (n: number): PlanImage => ({ ref: `u:${n}`, source: "upload", name: `Upload ${n}`, label: "", file: { storage: `owner/client/${n}-thumb.webp` } });
const googleImage = (n: number): PlanImage => ({ ref: `g:1:${n}`, source: "google", name: `Google ${n}`, label: "", file: { url: `${GOOGLE}${n}` } });

beforeEach(() => clearSmallImages());

describe("small copies for Claude", () => {
  it("fit the box as a JPEG, keeping the shape", async () => {
    const small = await shrink(await png(1200, 600));
    expect(small?.mediaType).toBe("image/jpeg");
    expect(await sizeOf(small!.data)).toEqual({ width: PICK_IMAGE_SIDE, height: PICK_IMAGE_SIDE / 2, format: "jpeg" });
  });

  it("never grow a small image, and read nothing from bytes that aren't an image", async () => {
    const small = await shrink(await png(120, 80));
    expect(await sizeOf(small!.data)).toEqual({ width: 120, height: 80, format: "jpeg" });
    expect(await shrink(new TextEncoder().encode("not an image"))).toBeNull();
  });
});

describe("reading Google Ads images", () => {
  it("only from Google's image host, never following a redirect", async () => {
    const bytes = await png(10, 10);
    const fetcher = vi.fn(async () => imageResponse(bytes));
    expect(await fetchGoogleImage("https://example.com/simgad/1", fetcher)).toBeNull();
    expect(await fetchGoogleImage("http://tpc.googlesyndication.com/simgad/1", fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await fetchGoogleImage(GOOGLE, fetcher)).toEqual(bytes);
    expect(fetcher).toHaveBeenCalledWith(GOOGLE, expect.objectContaining({ redirect: "error" }));
  });

  it("leaves out answers that aren't an image, failed, or are too big", async () => {
    const bytes = await png(10, 10);
    expect(await fetchGoogleImage(GOOGLE, async () => new Response("<html>", { headers: { "content-type": "text/html" } }))).toBeNull();
    expect(await fetchGoogleImage(GOOGLE, async () => new Response("", { status: 404, headers: { "content-type": "image/png" } }))).toBeNull();
    expect(await fetchGoogleImage(GOOGLE, async () => imageResponse(bytes, { "content-length": "999999999" }))).toBeNull();
    // Too big without saying so: stops reading at the cap.
    expect(await fetchGoogleImage(GOOGLE, async () => imageResponse(bytes), bytes.byteLength - 1)).toBeNull();
    expect(
      await fetchGoogleImage(GOOGLE, async () => {
        throw new TypeError("redirect");
      })
    ).toBeNull();
  });
});

describe("the images Claude sees", () => {
  it("keep their order, leave out what can't be read, and are read once", async () => {
    const bytes = await png(800, 800);
    const download = vi.fn(async (path: string) => (path.includes("/2-") ? null : bytes));
    const fetcher = vi.fn(async () => imageResponse(bytes));
    const images = [upload(1), googleImage(1), upload(2), upload(3)];
    const got = await smallImages(images, Date.now() + 10_000, { download, fetcher });
    expect(got.map((g) => g.image.ref)).toEqual(["u:1", "g:1:1", "u:3"]);
    expect(await sizeOf(got[0].small.data)).toEqual({ width: PICK_IMAGE_SIDE, height: PICK_IMAGE_SIDE, format: "jpeg" });
    expect(download).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await smallImages(images, Date.now() + 10_000, { download, fetcher });
    // Only the one that failed is tried again.
    expect(download).toHaveBeenCalledTimes(4);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("stop at the deadline", async () => {
    const download = vi.fn(async () => new Promise<Uint8Array>(() => undefined));
    const started = Date.now();
    expect(await smallImages([upload(1), upload(2)], Date.now() + 50, { download })).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(await smallImages([upload(3)], Date.now() - 1, { download })).toEqual([]);
  });
});
