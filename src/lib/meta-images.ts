import { metaGet } from "@/lib/meta-api";

// Meta ad images for Campaign Plans (GET only): the ad account's image library
// and which images its active ads use. Parsing is pure and unit-tested.

export type MetaImage = {
  hash: string;
  name: string;
  url: string;
  width: number | null;
  height: number | null;
  running: boolean;
  createdTime: string | null;
};

const HASH = /^[0-9a-f]{16,64}$/;

// Only Meta's image CDN, over https.
export function isMetaImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "fbcdn.net" || u.hostname.endsWith(".fbcdn.net")) && !u.username && !u.password && !u.port;
  } catch {
    return false;
  }
}

export function parseAdImage(raw: unknown, running: Set<string>): MetaImage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const hash = typeof r.hash === "string" ? r.hash.toLowerCase() : "";
  const url = typeof r.url === "string" ? r.url : "";
  if (!HASH.test(hash) || !isMetaImageUrl(url) || url.length > 2000) return null;
  if (typeof r.status === "string" && r.status !== "ACTIVE") return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null);
  return {
    hash,
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 400) : `Image ${hash.slice(0, 8)}`,
    url,
    width: n(r.width),
    height: n(r.height),
    running: running.has(hash),
    createdTime: typeof r.created_time === "string" ? r.created_time.slice(0, 40) : null,
  };
}

// Every image hash an ad's creative uses: the single image, a carousel's
// cards, or dynamic creative's images.
export function creativeHashes(creative: unknown): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string" && HASH.test(v.toLowerCase())) out.push(v.toLowerCase());
  };
  const c = creative && typeof creative === "object" ? (creative as Record<string, unknown>) : null;
  if (!c) return out;
  add(c.image_hash);
  const story = c.object_story_spec as Record<string, unknown> | undefined;
  const link = story?.link_data as Record<string, unknown> | undefined;
  add(link?.image_hash);
  for (const card of Array.isArray(link?.child_attachments) ? link.child_attachments : []) add((card as Record<string, unknown>)?.image_hash);
  const feed = c.asset_feed_spec as Record<string, unknown> | undefined;
  for (const img of Array.isArray(feed?.images) ? feed.images : []) add((img as Record<string, unknown>)?.hash);
  return out;
}

const PAGES = 5;

async function all(path: string, params: Record<string, string>, token: string, appSecret: string): Promise<unknown[]> {
  const out: unknown[] = [];
  let after: string | null = null;
  for (let page = 0; page < PAGES; page++) {
    const body = await metaGet(path, { ...params, limit: "200", ...(after ? { after } : {}) }, token, appSecret);
    if (Array.isArray(body.data)) out.push(...body.data);
    const paging = body.paging as { cursors?: { after?: unknown }; next?: unknown } | undefined;
    after = paging?.next && typeof paging.cursors?.after === "string" ? paging.cursors.after : null;
    if (!after) break;
  }
  return out;
}

// Up to 1,000 images and the active ads' image hashes: 2 GET reads, paged.
export async function readMetaImages(adAccountId: string, token: string, appSecret: string): Promise<MetaImage[]> {
  const act = `act_${adAccountId}`;
  const [images, ads] = await Promise.all([
    all(`${act}/adimages`, { fields: "hash,name,url,width,height,status,created_time" }, token, appSecret),
    all(
      `${act}/ads`,
      {
        fields: "creative{image_hash,object_story_spec{link_data{image_hash,child_attachments{image_hash}}},asset_feed_spec{images{hash}}}",
        effective_status: JSON.stringify(["ACTIVE"]),
      },
      token,
      appSecret
    ),
  ]);
  const running = new Set(ads.flatMap((a) => creativeHashes((a as Record<string, unknown>)?.creative)));
  const seen = new Set<string>();
  const out: MetaImage[] = [];
  for (const raw of images) {
    const img = parseAdImage(raw, running);
    if (img && !seen.has(img.hash)) {
      seen.add(img.hash);
      out.push(img);
    }
  }
  return out;
}
