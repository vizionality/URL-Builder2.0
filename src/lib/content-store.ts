// Content (migration 20261011_content.sql): each client's brand voice, every
// time Claude wrote drafts (with what it cost) and the drafts the team saved.
// Server-only: every read and write goes through the service role, always
// filtered by owner and client. updated_at has no trigger: writes here set it.
import { createAdminClient } from "@/lib/supabase/admin";
import {
  MAX_DRAFTS_PER_CLIENT,
  type DraftStatus,
  type GeneratedDraft,
  type Generation,
  type Platform,
  type SavedDraft,
  type Voice,
} from "@/lib/content";

export const CONTENT_MIGRATION = "20261011_content.sql";

// The tables don't exist yet: the migration hasn't been run.
export class ContentSetupError extends Error {
  constructor() {
    super(`Content isn't set up yet. Run supabase/migrations/${CONTENT_MIGRATION} in Supabase.`);
    this.name = "ContentSetupError";
  }
}

// Another draft of the client already has this utm_content.
export class DraftTakenError extends Error {
  constructor() {
    super("This draft is already saved.");
    this.name = "DraftTakenError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new ContentSetupError();
  if (error.code === "23505") throw new DraftTakenError();
  throw error;
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// ---------------------------------------------------------------------------
// Brand voice

type VoiceRow = {
  client_id: string;
  owner_id: string;
  pillars: string[] | null;
  tone: string;
  avoid: string[] | null;
  hashtags: string[] | null;
  sample_post: string;
  author_name: string;
  author_headline: string;
  updated_by: string | null;
  updated_at: string;
};

export type StoredVoice = Voice & { updatedBy: string | null; updatedAt: string | null };

const VOICE_COLUMNS = "client_id, owner_id, pillars, tone, avoid, hashtags, sample_post, author_name, author_headline, updated_by, updated_at";

function voiceOf(r: VoiceRow | null): StoredVoice | null {
  if (!r) return null;
  return {
    pillars: r.pillars ?? [],
    tone: r.tone ?? "",
    avoid: r.avoid ?? [],
    hashtags: r.hashtags ?? [],
    samplePost: r.sample_post ?? "",
    authorName: r.author_name ?? "",
    authorHeadline: r.author_headline ?? "",
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  };
}

export async function getVoice(ownerId: string, clientId: string): Promise<StoredVoice | null> {
  const { data, error } = await createAdminClient()
    .from("content_voices")
    .select(VOICE_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .maybeSingle();
  check(error);
  return voiceOf(data as VoiceRow | null);
}

export async function saveVoice(ownerId: string, clientId: string, v: Voice, by: string | null): Promise<StoredVoice> {
  const { data, error } = await createAdminClient()
    .from("content_voices")
    .upsert(
      {
        client_id: clientId,
        owner_id: ownerId,
        pillars: v.pillars,
        tone: v.tone,
        avoid: v.avoid,
        hashtags: v.hashtags,
        sample_post: v.samplePost,
        author_name: v.authorName,
        author_headline: v.authorHeadline,
        updated_by: by,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "client_id" }
    )
    .select(VOICE_COLUMNS)
    .single();
  check(error);
  return voiceOf(data as VoiceRow) as StoredVoice;
}

// ---------------------------------------------------------------------------
// Generations

export type GenerationRow = {
  id: string;
  owner_id: string;
  client_id: string;
  user_id: string | null;
  platform: Platform;
  topic: string;
  link_url: string | null;
  campaign: string | null;
  drafts: GeneratedDraft[];
  status: "ok" | "refused" | "cut";
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | string;
  created_by: string | null;
  created_at: string;
};

const GENERATION_COLUMNS =
  "id, owner_id, client_id, user_id, platform, topic, link_url, campaign, drafts, status, model, input_tokens, output_tokens, cost_usd, created_by, created_at";

export function generationOf(r: GenerationRow): Generation {
  return {
    id: r.id,
    platform: r.platform,
    topic: r.topic,
    linkUrl: r.link_url,
    campaign: r.campaign,
    drafts: Array.isArray(r.drafts) ? r.drafts : [],
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

export async function saveGeneration(row: Omit<GenerationRow, "id" | "created_at">): Promise<GenerationRow> {
  const { data, error } = await createAdminClient().from("content_generations").insert(row).select(GENERATION_COLUMNS).single();
  check(error);
  return data as GenerationRow;
}

// The person's newest drafts from Claude for this client since `sinceIso`.
export async function latestGeneration(ownerId: string, clientId: string, userId: string, sinceIso: string): Promise<GenerationRow | null> {
  const { data, error } = await createAdminClient()
    .from("content_generations")
    .select(GENERATION_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("user_id", userId)
    .eq("status", "ok")
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  check(error);
  return (data as GenerationRow | null) ?? null;
}

export async function getGeneration(ownerId: string, clientId: string, id: string): Promise<GenerationRow | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("content_generations")
    .select(GENERATION_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  return (data as GenerationRow | null) ?? null;
}

// What the account's drafts from Claude cost since `sinceIso` (every client, every status).
export async function contentSpendSince(ownerId: string, sinceIso: string): Promise<number> {
  const admin = createAdminClient();
  let total = 0;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("content_generations")
      .select("cost_usd")
      .eq("owner_id", ownerId)
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: true })
      .range(from, from + 999);
    check(error);
    const rows = (data ?? []) as { cost_usd: number | string }[];
    for (const r of rows) {
      const n = Number(r.cost_usd);
      if (Number.isFinite(n)) total += n;
    }
    if (rows.length < 1000) return total;
  }
}

// ---------------------------------------------------------------------------
// Saved drafts

type DraftRow = {
  id: string;
  owner_id: string;
  client_id: string;
  generation_id: string | null;
  platform: Platform;
  topic: string;
  angle: string;
  body: string;
  pillars: string[] | null;
  link_url: string | null;
  utm_campaign: string | null;
  utm_content: string;
  status: DraftStatus;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
  approved_by: string | null;
  approved_at: string | null;
};

const DRAFT_COLUMNS =
  "id, owner_id, client_id, generation_id, platform, topic, angle, body, pillars, link_url, utm_campaign, utm_content, status, created_by, created_at, updated_by, updated_at, approved_by, approved_at";

export function draftOf(r: DraftRow): SavedDraft {
  return {
    id: r.id,
    generationId: r.generation_id,
    platform: r.platform,
    topic: r.topic,
    angle: r.angle,
    body: r.body,
    pillars: r.pillars ?? [],
    linkUrl: r.link_url,
    campaign: r.utm_campaign,
    utmContent: r.utm_content,
    status: r.status,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
  };
}

export async function listDrafts(ownerId: string, clientId: string): Promise<SavedDraft[]> {
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .select(DRAFT_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("updated_at", { ascending: false })
    .limit(MAX_DRAFTS_PER_CLIENT);
  check(error);
  return ((data ?? []) as DraftRow[]).map(draftOf);
}

export async function getDraft(ownerId: string, clientId: string, id: string): Promise<SavedDraft | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .select(DRAFT_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  return data ? draftOf(data as DraftRow) : null;
}

export async function draftByUtmContent(ownerId: string, clientId: string, utmContent: string): Promise<SavedDraft | null> {
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .select(DRAFT_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("utm_content", utmContent)
    .maybeSingle();
  check(error);
  return data ? draftOf(data as DraftRow) : null;
}

export async function countDrafts(ownerId: string, clientId: string): Promise<number> {
  const { count, error } = await createAdminClient()
    .from("content_drafts")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId);
  check(error);
  return count ?? 0;
}

export type NewDraft = {
  generation_id: string | null;
  platform: Platform;
  topic: string;
  angle: string;
  body: string;
  pillars: string[];
  link_url: string | null;
  utm_campaign: string | null;
  utm_content: string;
};

export async function insertDraft(ownerId: string, clientId: string, d: NewDraft, by: string | null): Promise<SavedDraft> {
  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .insert({ ...d, owner_id: ownerId, client_id: clientId, status: "draft", created_by: by, created_at: now, updated_by: by, updated_at: now })
    .select(DRAFT_COLUMNS)
    .single();
  check(error);
  return draftOf(data as DraftRow);
}

export type DraftPatch = Partial<{
  platform: Platform;
  topic: string;
  body: string;
  link_url: string | null;
  utm_campaign: string | null;
  status: DraftStatus;
  approved_by: string | null;
  approved_at: string | null;
}>;

// Changes a draft, only while it is still as last read (`expectedUpdatedAt`,
// when given). Null: gone, or someone changed it since.
export async function updateDraft(
  ownerId: string,
  clientId: string,
  id: string,
  patch: DraftPatch,
  by: string | null,
  expectedUpdatedAt: string | null
): Promise<SavedDraft | null> {
  if (!isUuid(id)) return null;
  let q = createAdminClient()
    .from("content_drafts")
    .update({ ...patch, updated_by: by, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id);
  if (expectedUpdatedAt) q = q.eq("updated_at", expectedUpdatedAt);
  const { data, error } = await q.select(DRAFT_COLUMNS).maybeSingle();
  check(error);
  return data ? draftOf(data as DraftRow) : null;
}

export async function deleteDraft(ownerId: string, clientId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .delete()
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .select("id");
  check(error);
  return Boolean(data?.length);
}
