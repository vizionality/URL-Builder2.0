import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import {
  MAX_FILES_PER_UPLOAD,
  MAX_UPLOADS_PER_CLIENT,
  MAX_UPLOAD_BYTES,
  cleanCampaign,
  cleanName,
  contentSlug,
  isUploadType,
  parseChannel,
  parseUploadStatus,
  uniqueSlug,
  type UploadChannel,
  type UploadType,
} from "@/lib/media-library";
import {
  MediaSetupError,
  UtmContentTakenError,
  countUploads,
  deleteUploadRows,
  getUploads,
  insertUpload,
  objectInfo,
  removeObjects,
  takenUtmContent,
  updateUpload,
  uploadPaths,
  type MediaAssetRow,
} from "@/lib/media-store";
import { isJsonRequest } from "@/lib/request-guard";
import { cleanUtmContent } from "@/lib/utm";
import { recordActivity } from "@/lib/activity-store";
import type { ImageChanges } from "@/lib/activity";

// Uploaded images in the Media Library: save them once their files are in
// storage (POST), edit their details (PATCH) and delete them with their files
// (DELETE). Analysts and admins, JSON requests only.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_DELETE = 100;
const MAX_SIDE = 20_000;

async function setup(req: NextRequest) {
  if (!isJsonRequest(req)) {
    return { error: NextResponse.json({ error: "Invalid request." }, { status: 415 }) };
  }
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(me, "analyst");
  if (denied) return { error: denied };
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return { error: NextResponse.json({ error: "Invalid request." }, { status: 400 }) };
  return { me, client, body: body as Record<string, unknown> };
}

const setupError = (e: MediaSetupError) => NextResponse.json({ error: e.message, code: "setup" }, { status: 500 });

const side = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= MAX_SIDE ? n : null;
};

// What the page shows for an upload after a change (its links and results stay as they were).
const details = (r: MediaAssetRow) => ({
  id: r.id,
  name: r.name,
  channel: r.channel,
  campaign: r.campaign,
  status: r.status,
  utmContent: r.utm_content,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
});

type SaveItem = { id: string; type: UploadType; size: number; name: string; width: number | null; height: number | null; thumb: boolean };

// Saves uploaded images: each file must be in storage at the path the upload
// step picked, as the type and within the size it was signed for. Each gets a
// utm_content from its name that no other image of the client uses.
export async function POST(req: NextRequest) {
  const ctx = await setup(req);
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const list: unknown[] | null = Array.isArray(body.items) ? body.items : null;
  if (!list || !list.length || list.length > MAX_FILES_PER_UPLOAD) {
    return NextResponse.json({ error: `Save 1 to ${MAX_FILES_PER_UPLOAD} images at a time.` }, { status: 400 });
  }
  const channel: UploadChannel = parseChannel(body.channel) ?? "other";
  const campaign = cleanCampaign(body.campaign);
  const items: SaveItem[] = [];
  for (const raw of list) {
    const it = (raw ?? {}) as Record<string, unknown>;
    if (typeof it.id !== "string" || !UUID_RE.test(it.id) || !isUploadType(it.type)) {
      return NextResponse.json({ error: "Invalid image." }, { status: 400 });
    }
    items.push({
      id: it.id,
      type: it.type,
      size: Number(it.size) || 0,
      name: cleanName(it.name) ?? "Image",
      width: side(it.width),
      height: side(it.height),
      thumb: it.thumb === true,
    });
  }

  try {
    const [count, existing, taken] = await Promise.all([
      countUploads(me.id, client.id),
      getUploads(me.id, client.id, items.map((i) => i.id)),
      takenUtmContent(me.id, client.id),
    ]);
    const already = new Set(existing.map((r) => r.id));
    const fresh = items.filter((i) => !already.has(i.id));
    if (count + fresh.length > MAX_UPLOADS_PER_CLIENT) {
      return NextResponse.json({ error: `A client can have up to ${MAX_UPLOADS_PER_CLIENT.toLocaleString("en-US")} uploaded images.` }, { status: 400 });
    }
    const saved: string[] = [...already];
    const failed: { id: string; message: string }[] = [];
    // The names of the images this request added, for the activity log.
    const added: string[] = [];
    for (const item of fresh) {
      const paths = uploadPaths(me.id, client.id, item.id, item.type);
      const [file, thumb] = await Promise.all([objectInfo(paths.file), item.thumb ? objectInfo(paths.thumb) : Promise.resolve(null)]);
      if (!file) {
        failed.push({ id: item.id, message: "The upload didn't finish. Try again." });
        continue;
      }
      const size = file.size > 0 ? file.size : item.size;
      const typeOk = !file.contentType || file.contentType === item.type;
      if (!typeOk || !(size > 0) || size > MAX_UPLOAD_BYTES) {
        await removeObjects([paths.file, paths.thumb]).catch(() => {});
        failed.push({ id: item.id, message: typeOk ? "Images can be at most 10 MB." : "The file isn't the image type it was uploaded as." });
        continue;
      }
      const row = {
        id: item.id,
        owner_id: me.id,
        client_id: client.id,
        storage_path: paths.file,
        thumb_path: thumb ? paths.thumb : null,
        name: item.name,
        mime_type: item.type,
        file_size: size,
        width: item.width,
        height: item.height,
        channel,
        campaign,
        status: "draft" as const,
        uploaded_by: me.email || null,
      };
      // Another upload can take the same utm_content at the same moment: try the next one.
      let inserted: MediaAssetRow | null = null;
      for (let attempt = 0; attempt < 3 && !inserted; attempt++) {
        const utm = uniqueSlug(contentSlug(item.name), taken);
        taken.add(utm);
        inserted = await insertUpload({ ...row, utm_content: utm });
        if (!inserted && (await getUploads(me.id, client.id, [item.id])).length) break;
      }
      if (inserted) added.push(item.name);
      if (inserted || (await getUploads(me.id, client.id, [item.id])).length) saved.push(item.id);
      else failed.push({ id: item.id, message: "Couldn't save this image. Try again." });
    }
    if (added.length) recordActivity(me, "content.images_uploaded", { count: added.length, names: added.slice(0, 20), channel }, client);
    return NextResponse.json({ saved, failed });
  } catch (e) {
    if (e instanceof MediaSetupError) return setupError(e);
    throw e;
  }
}

// Edits an upload's name, channel, campaign, review status or utm_content.
export async function PATCH(req: NextRequest) {
  const ctx = await setup(req);
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.id !== "string" || !UUID_RE.test(body.id)) return NextResponse.json({ error: "Invalid image." }, { status: 400 });
  const fields: Parameters<typeof updateUpload>[3] = {};
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return NextResponse.json({ error: "Give the image a name of up to 120 characters." }, { status: 400 });
    fields.name = name;
  }
  if (body.channel !== undefined) {
    const channel = parseChannel(body.channel);
    if (!channel) return NextResponse.json({ error: "Pick a channel." }, { status: 400 });
    fields.channel = channel;
  }
  if (body.campaign !== undefined) fields.campaign = cleanCampaign(body.campaign);
  if (body.status !== undefined) {
    const status = parseUploadStatus(body.status);
    if (!status) return NextResponse.json({ error: "Pick a status." }, { status: 400 });
    fields.status = status;
  }
  if (body.utmContent !== undefined) {
    const utm = cleanUtmContent(body.utmContent);
    if (!utm) {
      return NextResponse.json(
        { error: "utm_content can use lowercase letters, numbers, _ . and -, starting with a letter or number (up to 80 characters)." },
        { status: 400 }
      );
    }
    fields.utm_content = utm;
  }
  if (!Object.keys(fields).length) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  try {
    const [old] = await getUploads(me.id, client.id, [body.id]);
    const row = old ? await updateUpload(me.id, client.id, body.id, fields, me.email || null) : null;
    if (!old || !row) return NextResponse.json({ error: "Image not found." }, { status: 404 });
    // What actually changed, for the activity log.
    const changes: ImageChanges = {};
    if (old.name !== row.name) changes.name = { from: old.name, to: row.name };
    if (old.channel !== row.channel) changes.channel = { from: old.channel, to: row.channel };
    if (old.status !== row.status) changes.status = { from: old.status, to: row.status };
    if ((old.campaign ?? null) !== (row.campaign ?? null)) changes.campaign = { from: old.campaign ?? null, to: row.campaign ?? null };
    if (old.utm_content !== row.utm_content) changes.utmContent = { from: old.utm_content, to: row.utm_content };
    if (Object.keys(changes).length) recordActivity(me, "content.image_edited", { name: old.name, changes }, client);
    return NextResponse.json({ upload: details(row) });
  } catch (e) {
    if (e instanceof UtmContentTakenError) return NextResponse.json({ error: e.message }, { status: 409 });
    if (e instanceof MediaSetupError) return setupError(e);
    throw e;
  }
}

// Deletes uploads and their files.
export async function DELETE(req: NextRequest) {
  const ctx = await setup(req);
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)) : [];
  if (!ids.length || ids.length > MAX_DELETE) return NextResponse.json({ error: `Delete 1 to ${MAX_DELETE} images at a time.` }, { status: 400 });
  try {
    const rows = await getUploads(me.id, client.id, ids);
    await deleteUploadRows(
      me.id,
      client.id,
      rows.map((r) => r.id)
    );
    // The rows go first, so a file that fails to delete is never shown.
    await removeObjects(rows.flatMap((r) => (r.thumb_path ? [r.storage_path, r.thumb_path] : [r.storage_path]))).catch((err) =>
      console.error("media: removing files failed:", err instanceof Error ? err.message : err)
    );
    if (rows.length) {
      recordActivity(me, "content.images_deleted", { count: rows.length, names: rows.slice(0, 20).map((r) => r.name) }, client);
    }
    return NextResponse.json({ deleted: rows.map((r) => r.id) });
  } catch (e) {
    if (e instanceof MediaSetupError) return setupError(e);
    throw e;
  }
}
