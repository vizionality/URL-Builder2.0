// Uploaded images for the Media Library: the media_assets table (migration
// 20261010_media_library.sql) and their files in the private storage bucket.
// Server-only: every read and write goes through the service role, and the
// browser only ever gets one-time signed upload URLs and signed URLs that
// expire after an hour. updated_at has no trigger: writes here set it.
import { createAdminClient } from "@/lib/supabase/admin";
import { MAX_UPLOADS_PER_CLIENT, MEDIA_BUCKET, fileExtension, type UploadChannel, type UploadStatus, type UploadType } from "@/lib/media-library";

export const MEDIA_MIGRATION = "20261010_media_library.sql";
// How long a signed URL to view an upload lasts.
export const VIEW_URL_SECONDS = 3600;

// The table or bucket doesn't exist yet: the migration hasn't been run.
export class MediaSetupError extends Error {
  constructor() {
    super(`The Media Library isn't set up yet. Run supabase/migrations/${MEDIA_MIGRATION} in Supabase.`);
    this.name = "MediaSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new MediaSetupError();
  throw error;
}

// Storage answers "Bucket not found" before the migration has made the bucket.
function checkStorage(error: { message?: string } | null): void {
  if (!error) return;
  if (/bucket not found/i.test(error.message ?? "")) throw new MediaSetupError();
  throw error;
}

export type MediaAssetRow = {
  id: string;
  owner_id: string;
  client_id: string;
  storage_path: string;
  thumb_path: string | null;
  name: string;
  mime_type: UploadType;
  file_size: number | string;
  width: number | null;
  height: number | null;
  channel: UploadChannel;
  campaign: string | null;
  status: UploadStatus;
  utm_content: string;
  uploaded_by: string | null;
  uploaded_at: string;
  updated_by: string | null;
  updated_at: string;
};

const COLUMNS =
  "id, owner_id, client_id, storage_path, thumb_path, name, mime_type, file_size, width, height, channel, campaign, status, utm_content, uploaded_by, uploaded_at, updated_by, updated_at";

// Where an upload's file and thumbnail live: <owner>/<client>/<id>.<ext>. The
// server picks every path, so a request can only ever reach its own client's folder.
export function uploadPaths(ownerId: string, clientId: string, id: string, type: UploadType): { file: string; thumb: string } {
  const dir = `${ownerId}/${clientId}`;
  return { file: `${dir}/${id}.${fileExtension(type)}`, thumb: `${dir}/${id}-thumb.webp` };
}

export async function listUploads(ownerId: string, clientId: string): Promise<MediaAssetRow[]> {
  const { data, error } = await createAdminClient()
    .from("media_assets")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("uploaded_at", { ascending: false })
    .limit(MAX_UPLOADS_PER_CLIENT);
  check(error);
  return (data ?? []) as MediaAssetRow[];
}

export async function countUploads(ownerId: string, clientId: string): Promise<number> {
  const { count, error } = await createAdminClient()
    .from("media_assets")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId);
  check(error);
  return count ?? 0;
}

export async function getUploads(ownerId: string, clientId: string, ids: string[]): Promise<MediaAssetRow[]> {
  if (!ids.length) return [];
  const { data, error } = await createAdminClient()
    .from("media_assets")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .in("id", ids);
  check(error);
  return (data ?? []) as MediaAssetRow[];
}

// The utm_content values a client's uploads already use.
export async function takenUtmContent(ownerId: string, clientId: string): Promise<Set<string>> {
  const { data, error } = await createAdminClient()
    .from("media_assets")
    .select("utm_content")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .limit(MAX_UPLOADS_PER_CLIENT * 2);
  check(error);
  return new Set((data ?? []).map((r) => r.utm_content as string));
}

export type NewUpload = Omit<MediaAssetRow, "uploaded_at" | "updated_at" | "updated_by">;

// Saves one upload. Null when its path or utm_content is already taken.
export async function insertUpload(row: NewUpload): Promise<MediaAssetRow | null> {
  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("media_assets")
    .insert({ ...row, uploaded_at: now, updated_at: now })
    .select(COLUMNS)
    .single();
  if (error?.code === "23505") return null;
  check(error);
  return data as MediaAssetRow;
}

export class UtmContentTakenError extends Error {
  constructor() {
    super("Another image already uses that utm_content.");
    this.name = "UtmContentTakenError";
  }
}

export async function updateUpload(
  ownerId: string,
  clientId: string,
  id: string,
  fields: Partial<Pick<MediaAssetRow, "name" | "channel" | "campaign" | "status" | "utm_content">>,
  by: string | null
): Promise<MediaAssetRow | null> {
  const { data, error } = await createAdminClient()
    .from("media_assets")
    .update({ ...fields, updated_by: by, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  if (error?.code === "23505") throw new UtmContentTakenError();
  check(error);
  return (data as MediaAssetRow | null) ?? null;
}

export async function deleteUploadRows(ownerId: string, clientId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await createAdminClient().from("media_assets").delete().eq("owner_id", ownerId).eq("client_id", clientId).in("id", ids);
  check(error);
}

// ---------- Storage ----------

// One-time signed upload URLs (valid two hours) for paths the server chose.
export async function signUploads(paths: string[]): Promise<{ path: string; token: string }[]> {
  const bucket = createAdminClient().storage.from(MEDIA_BUCKET);
  return Promise.all(
    paths.map(async (path) => {
      const { data, error } = await bucket.createSignedUploadUrl(path);
      checkStorage(error);
      return { path, token: data!.token };
    })
  );
}

// What storage holds at a path (null when nothing is there). Size and type
// come from the object, else from its metadata; 0 and null when neither says.
export async function objectInfo(path: string): Promise<{ size: number; contentType: string | null } | null> {
  const { data, error } = await createAdminClient().storage.from(MEDIA_BUCKET).info(path);
  if (error || !data) return null;
  const meta = (data.metadata ?? {}) as Record<string, unknown>;
  const size = Number(data.size ?? meta.size ?? meta.contentLength ?? 0);
  const type = data.contentType ?? meta.mimetype ?? null;
  return { size: Number.isFinite(size) ? size : 0, contentType: typeof type === "string" ? type : null };
}

// Signed URLs to view files, by path (paths that fail are left out), signed
// 500 at a time.
export async function viewUrls(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  const bucket = createAdminClient().storage.from(MEDIA_BUCKET);
  const chunks: string[][] = [];
  for (let i = 0; i < paths.length; i += 500) chunks.push(paths.slice(i, i + 500));
  const signed = await Promise.all(chunks.map((chunk) => bucket.createSignedUrls(chunk, VIEW_URL_SECONDS)));
  for (const { data, error } of signed) {
    checkStorage(error);
    for (const d of data ?? []) if (d.path && d.signedUrl && !d.error) out.set(d.path, d.signedUrl);
  }
  return out;
}

export async function removeObjects(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const { error } = await createAdminClient().storage.from(MEDIA_BUCKET).remove(paths);
  checkStorage(error);
}
