// Campaign Plans: the Media Library images Claude picks from, read and made
// small for it. Server-only (the service role and Google's image host).
//
// Uploads come from the private storage bucket (their 480px thumbnail, else
// the file). Google Ads images only when an admin let Claude see the client's
// (`clients.claude_ads_images`), from the synced library of its linked
// accounts, and only from Google's image host, with no redirects. Each image
// is shrunk to fit 400 x 400 and sent as a JPEG, so a call with 60 images
// stays small and cheap; one that can't be read in time is left out.
import sharp from "sharp";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, todayUtc } from "@/lib/dates";
import type { ClientRecord } from "@/lib/clients";
import { chunked } from "@/lib/db-paging";
import { MEDIA_BUCKET, buildGoogleImages, isGoogleImageUrl, type GoogleImage } from "@/lib/media-library";
import { MediaSetupError, countUploads, getUploads, listUploads, viewUrls } from "@/lib/media-store";
import {
  AdsSetupError,
  ImagesTooLargeError,
  hasImageColumns,
  imageCatalogRows,
  imageDailyRows,
  imageLinkRows,
  imagesByIds,
  linkedAccounts,
  type ImageId,
} from "@/lib/google-ads-store";
import { RAN_LATELY_DAYS, parseRef, pickCandidates, type MetaCandidate, type PickView, type PlanImage, type UploadCandidate } from "@/lib/campaign-plan-images";
import { MetaSetupError, linkedMetaAccounts, metaImagesByRefs, metaImagesFor } from "@/lib/meta-store";
import { isMetaImageUrl } from "@/lib/meta-images";

// The long side of the copy Claude sees.
export const PICK_IMAGE_SIDE = 400;
// The most a source image may weigh, and how long one fetch may take.
export const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const FETCH_MS = 5_000;
const AT_ONCE = 8;
// Small copies kept in memory, so the next batch of ad groups reads them again for free.
const CACHE_MAX = 300;

// Whether an admin let Claude see this client's ad account images (Google Ads
// and Meta: one switch).
export const googleAllowed = (client: ClientRecord): boolean => client.claude_ads_images === true;

async function uploadCandidates(ownerId: string, clientId: string): Promise<UploadCandidate[]> {
  try {
    const rows = await listUploads(ownerId, clientId);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      width: r.width,
      height: r.height,
      channel: r.channel,
      campaign: r.campaign,
      status: r.status,
      uploadedAt: r.uploaded_at,
      path: r.thumb_path ?? r.storage_path,
    }));
  } catch (e) {
    // Without the Media Library's tables there are no uploads.
    if (e instanceof MediaSetupError) return [];
    throw e;
  }
}

// The client's Google Ads images from the synced library, with where they're
// set up and how much they ran lately (for the order only).
async function googleCandidates(ownerId: string, clientId: string): Promise<GoogleImage[]> {
  try {
    const linked = await linkedAccounts(ownerId, clientId);
    if (!linked.length || !hasImageColumns(linked[0])) return [];
    const ids = linked.map((a) => a.customer_id);
    const end = todayUtc();
    const start = addDays(end, -RAN_LATELY_DAYS);
    const [catalog, links, daily] = await Promise.all([
      imageCatalogRows(ownerId, ids),
      imageLinkRows(ownerId, ids),
      imageDailyRows(ownerId, ids, start, end).catch((e) => {
        if (e instanceof ImagesTooLargeError) return [];
        throw e;
      }),
    ]);
    return buildGoogleImages(catalog, links, daily, { start, end });
  } catch (e) {
    if (e instanceof AdsSetupError || e instanceof ImagesTooLargeError) return [];
    throw e;
  }
}

// The client's Meta ad images, from the nightly read of its linked ad accounts.
async function metaCandidates(ownerId: string, clientId: string): Promise<MetaCandidate[]> {
  try {
    const linked = await linkedMetaAccounts(ownerId, clientId);
    const rows = await metaImagesFor(ownerId, linked.map((a) => a.id));
    return rows
      .filter((r) => r.url && isMetaImageUrl(r.url))
      .map((r) => ({
        adAccountId: r.ad_account_id,
        hash: r.hash,
        name: r.name ?? "",
        url: r.url as string,
        width: r.width,
        height: r.height,
        running: r.running,
        createdTime: r.created_time,
      }));
  } catch (e) {
    if (e instanceof MetaSetupError) return [];
    throw e;
  }
}

// The images Claude may pick from for this client.
export async function planCandidates(ownerId: string, client: ClientRecord): Promise<PlanImage[]> {
  const allowed = googleAllowed(client);
  const [uploads, google, meta] = await Promise.all([
    uploadCandidates(ownerId, client.id),
    allowed ? googleCandidates(ownerId, client.id) : Promise.resolve([]),
    allowed ? metaCandidates(ownerId, client.id) : Promise.resolve([]),
  ]);
  return pickCandidates({ uploads, google, meta });
}

// What the Write with Claude panel says Claude looks at: the uploads, the
// linked Google Ads and Meta ad accounts, and whether an admin let Claude see
// their images.
export async function pickSources(ownerId: string, client: ClientRecord) {
  const [uploads, accounts, metaAccounts] = await Promise.all([
    countUploads(ownerId, client.id).catch((e) => {
      if (e instanceof MediaSetupError) return 0;
      throw e;
    }),
    linkedAccounts(ownerId, client.id).then(
      (a) => a.length,
      (e) => {
        if (e instanceof AdsSetupError) return 0;
        throw e;
      }
    ),
    linkedMetaAccounts(ownerId, client.id).then(
      (a) => a.length,
      (e) => {
        if (e instanceof MetaSetupError) return 0;
        throw e;
      }
    ),
  ]);
  return { uploads, googleAccounts: accounts, metaAccounts, googleAllowed: googleAllowed(client) };
}

// ---------- Showing the picks ----------

// The most picked images a plan's page or review shows at once.
const MAX_VIEWS = 1000;

// Where the browser shows each picked image, by ref: an upload's thumbnail
// (else its file), signed for an hour; a Google Ads image's own URL (the page
// shows it through the app's image optimizer) while it's in an account
// linked to the client. Images no longer there are left out. Nothing here
// needs the switch: the team picked these, and the page only shows them.
export async function pickViews(ownerId: string, clientId: string, refs: string[]): Promise<Record<string, PickView>> {
  const out: Record<string, PickView> = {};
  const uploadIds: string[] = [];
  const googleIds: ImageId[] = [];
  const metaIds: { adAccountId: string; hash: string }[] = [];
  for (const ref of refs.slice(0, MAX_VIEWS)) {
    const p = parseRef(ref);
    if (p?.kind === "upload") uploadIds.push(p.id);
    else if (p?.kind === "google") googleIds.push({ customerId: p.customerId, assetId: p.assetId });
    else if (p?.kind === "meta") metaIds.push({ adAccountId: p.adAccountId, hash: p.hash });
  }
  if (uploadIds.length) {
    try {
      const rows = (await Promise.all(chunked(uploadIds).map((ids) => getUploads(ownerId, clientId, ids)))).flat();
      const urls = await viewUrls(rows.map((r) => r.thumb_path ?? r.storage_path));
      for (const r of rows) out[`u:${r.id}`] = { url: urls.get(r.thumb_path ?? r.storage_path) ?? null, google: false };
    } catch (e) {
      if (!(e instanceof MediaSetupError)) throw e;
    }
  }
  if (googleIds.length) {
    try {
      const linked = new Set((await linkedAccounts(ownerId, clientId)).map((a) => a.customer_id));
      const ids = googleIds.filter((g) => linked.has(g.customerId));
      const rows = (await Promise.all(chunked(ids, 50).map((part) => imagesByIds(ownerId, part)))).flat();
      for (const r of rows) {
        if (r.url && isGoogleImageUrl(r.url)) out[`g:${r.customer_id}:${r.asset_id}`] = { url: r.url, google: true };
      }
    } catch (e) {
      if (!(e instanceof AdsSetupError)) throw e;
    }
  }
  if (metaIds.length) {
    try {
      // Meta's own image address, refreshed each night while the ad account is
      // linked; the browser loads it straight from Meta's image host.
      const linked = new Set((await linkedMetaAccounts(ownerId, clientId)).map((a) => a.id));
      const rows = await metaImagesByRefs(ownerId, metaIds.filter((m) => linked.has(m.adAccountId)));
      for (const r of rows) if (r.url && isMetaImageUrl(r.url)) out[`m:${r.ad_account_id}:${r.hash}`] = { url: r.url, google: false };
    } catch (e) {
      if (!(e instanceof MetaSetupError)) throw e;
    }
  }
  return out;
}

// ---------- Small copies ----------

export type SmallImage = { data: string; mediaType: "image/jpeg" };

// An image made small for Claude: turned upright, fitted in the box, on white
// where it's see-through, as a JPEG. Null when it isn't an image sharp reads.
export async function shrink(bytes: Uint8Array): Promise<SmallImage | null> {
  try {
    const out = await sharp(bytes, { failOn: "none", limitInputPixels: 40_000_000 })
      .rotate()
      .resize(PICK_IMAGE_SIDE, PICK_IMAGE_SIDE, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 70 })
      .toBuffer();
    return { data: out.toString("base64"), mediaType: "image/jpeg" };
  } catch {
    return null;
  }
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
type Downloader = (path: string) => Promise<Uint8Array | null>;

// A body read up to `max` bytes; null when it's longer.
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!res.body) return null;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

// An ad image from Google's or Meta's image host only, never through a redirect.
export async function fetchGoogleImage(url: string, fetcher: Fetcher = fetch, max = MAX_SOURCE_BYTES): Promise<Uint8Array | null> {
  if (!isGoogleImageUrl(url) && !isMetaImageUrl(url)) return null;
  try {
    const res = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_MS), headers: { accept: "image/*" } });
    if (!res.ok || !/^image\//i.test(res.headers.get("content-type") ?? "")) return null;
    return await readCapped(res, max);
  } catch {
    return null;
  }
}

// What a promise gives, or null when `ms` runs out first.
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), Math.max(0, ms));
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

async function downloadUpload(path: string): Promise<Uint8Array | null> {
  const { data, error } = await createAdminClient().storage.from(MEDIA_BUCKET).download(path);
  if (error || !data || data.size > MAX_SOURCE_BYTES) return null;
  return new Uint8Array(await data.arrayBuffer());
}

const cache = new Map<string, SmallImage>();
const cacheKey = (image: PlanImage) => ("storage" in image.file ? `s:${image.file.storage}` : `u:${image.file.url}`);

function remember(key: string, small: SmallImage): void {
  cache.delete(key);
  cache.set(key, small);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

// Small copies of the images, in their order, 8 at a time; those that can't
// be read, or aren't read by `deadline`, are left out.
export async function smallImages(
  images: PlanImage[],
  deadline: number,
  io: { fetcher?: Fetcher; download?: Downloader } = {}
): Promise<{ image: PlanImage; small: SmallImage }[]> {
  const fetcher = io.fetcher ?? fetch;
  const download = io.download ?? downloadUpload;
  const out: ({ image: PlanImage; small: SmallImage } | null)[] = images.map(() => null);
  let next = 0;
  const one = async (image: PlanImage): Promise<SmallImage | null> => {
    const key = cacheKey(image);
    const hit = cache.get(key);
    if (hit) return hit;
    const bytes = "storage" in image.file ? await download(image.file.storage).catch(() => null) : await fetchGoogleImage(image.file.url, fetcher);
    const small = bytes ? await shrink(bytes) : null;
    if (small) remember(key, small);
    return small;
  };
  const worker = async () => {
    while (next < images.length && Date.now() < deadline) {
      const i = next;
      next += 1;
      const small = await within(one(images[i]), deadline - Date.now());
      if (small) out[i] = { image: images[i], small };
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, images.length) }, worker));
  return out.filter((x): x is { image: PlanImage; small: SmallImage } => x !== null);
}

// For tests: forget the small copies kept in memory.
export function clearSmallImages(): void {
  cache.clear();
}
