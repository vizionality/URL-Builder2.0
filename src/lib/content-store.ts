// Content (migrations 20261011_content.sql, 20261012_content_approval.sql and
// 20261021_client_facts.sql): each client's brand voice and the facts about
// its business (Campaign Plans use them too), every time Claude wrote drafts (with what it
// cost), the drafts the team saved with their approval state, and each
// draft's history. Server-only: every read and write goes through the service
// role, always filtered by owner and client. updated_at has no trigger:
// writes here set it.
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows, chunked, paged } from "@/lib/db-paging";
import {
  MAX_DRAFTS_PER_CLIENT,
  type AttentionDraft,
  type AttentionRow,
  type DraftEvent,
  type DraftEventKind,
  type DraftLinkInput,
  type DraftStatus,
  type GeneratedDraft,
  type Generation,
  type Platform,
  type ReviewFields,
  type SavedDraft,
  type Voice,
} from "@/lib/content";

export const CONTENT_MIGRATION = "20261011_content.sql";
// Approval states, history and who may approve (content_drafts columns,
// content_draft_events, team_members.can_approve_content).
export const CONTENT_APPROVAL_MIGRATION = "20261012_content_approval.sql";
// The facts about the business (content_voices.facts).
export const FACTS_MIGRATION = "20261021_client_facts.sql";

// A migration hasn't been run: the tables, or the approval columns, are missing.
export class ContentSetupError extends Error {
  constructor(migration: string = CONTENT_MIGRATION) {
    super(
      migration === CONTENT_MIGRATION
        ? `Content isn't set up yet. Run supabase/migrations/${CONTENT_MIGRATION} in Supabase.`
        : migration === FACTS_MIGRATION
          ? `Facts about the business need a database update. Run supabase/migrations/${FACTS_MIGRATION} in Supabase.`
          : `Content needs a database update for approvals. Run supabase/migrations/${migration} in Supabase.`
    );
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

// A missing table is the first migration; a missing column (or the history
// table) is the approval one, which adds them.
function check(error: { code?: string } | null, missingTable: string = CONTENT_MIGRATION): void {
  if (!error) return;
  const code = error.code ?? "";
  if (code === "42P01" || code === "PGRST205") throw new ContentSetupError(missingTable);
  if (code === "42703" || code === "PGRST204") throw new ContentSetupError(CONTENT_APPROVAL_MIGRATION);
  if (code === "23505") throw new DraftTakenError();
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
  // Missing until 20261021_client_facts.sql runs.
  facts?: string;
  updated_by: string | null;
  updated_at: string;
};

export type StoredVoice = Voice & { updatedBy: string | null; updatedAt: string | null };

const VOICE_COLUMNS_BEFORE_FACTS = "client_id, owner_id, pillars, tone, avoid, hashtags, sample_post, author_name, author_headline, updated_by, updated_at";
const VOICE_COLUMNS = `${VOICE_COLUMNS_BEFORE_FACTS}, facts`;

// The facts column isn't there yet (its migration hasn't run).
const missingFacts = (error: { code?: string; message?: string } | null) =>
  Boolean(error && (error.code === "42703" || error.code === "PGRST204") && /facts/.test(error.message ?? ""));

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
    facts: r.facts ?? "",
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  };
}

export async function getVoice(ownerId: string, clientId: string): Promise<StoredVoice | null> {
  const read = (columns: string) =>
    createAdminClient().from("content_voices").select(columns).eq("owner_id", ownerId).eq("client_id", clientId).maybeSingle();
  let { data, error } = await read(VOICE_COLUMNS);
  // Before the facts migration the voice still reads, without facts.
  if (missingFacts(error)) ({ data, error } = await read(VOICE_COLUMNS_BEFORE_FACTS));
  check(error);
  return voiceOf(data as unknown as VoiceRow | null);
}

// The version a save read: the voice's updated_at then, null when the client
// had none yet, or undefined from a page loaded before saves sent it (which
// saves as it used to).
export type VoiceVersion = string | null | undefined;

type VoiceWrite = { data: unknown; error: { code?: string; message?: string } | null };

// Writes `fields` only while the voice is still the version read. No data and
// no error: someone saved since.
async function writeVoice(ownerId: string, clientId: string, fields: Record<string, unknown>, expected: VoiceVersion, columns: string): Promise<VoiceWrite> {
  const table = createAdminClient().from("content_voices");
  const row = { client_id: clientId, owner_id: ownerId, ...fields };
  if (expected === undefined) return await table.upsert(row, { onConflict: "client_id" }).select(columns).single();
  if (expected === null) return await table.insert(row).select(columns).single();
  return await table.update(fields).eq("owner_id", ownerId).eq("client_id", clientId).eq("updated_at", expected).select(columns).maybeSingle();
}

// A voice was made since the save read none.
const madeSince = (error: { code?: string } | null) => error?.code === "23505";

// Saves the voice, only while it's still the version read (null when someone
// saved since). The facts only with `withFacts`: the editor sends them only
// when they changed, so a save never puts back facts saved meanwhile from
// Campaign Plans. Before the facts migration it saves without them, unless
// there are facts to save.
export async function saveVoice(
  ownerId: string,
  clientId: string,
  v: Voice,
  by: string | null,
  opts: { expected: VoiceVersion; withFacts: boolean }
): Promise<StoredVoice | null> {
  const fields = {
    pillars: v.pillars,
    tone: v.tone,
    avoid: v.avoid,
    hashtags: v.hashtags,
    sample_post: v.samplePost,
    author_name: v.authorName,
    author_headline: v.authorHeadline,
    updated_by: by,
    updated_at: new Date().toISOString(),
  };
  let { data, error } = await writeVoice(ownerId, clientId, opts.withFacts ? { ...fields, facts: v.facts } : fields, opts.expected, VOICE_COLUMNS);
  if (missingFacts(error)) {
    if (opts.withFacts && v.facts) throw new ContentSetupError(FACTS_MIGRATION);
    ({ data, error } = await writeVoice(ownerId, clientId, fields, opts.expected, VOICE_COLUMNS_BEFORE_FACTS));
  }
  if (madeSince(error)) return null;
  check(error);
  return voiceOf(data as VoiceRow | null);
}

// Saves only the facts, only while the voice is still the version read (null
// when someone saved since). A client without a voice yet gets one with
// nothing else set.
export async function saveFacts(ownerId: string, clientId: string, facts: string, by: string | null, expected: VoiceVersion): Promise<StoredVoice | null> {
  const { data, error } = await writeVoice(ownerId, clientId, { facts, updated_by: by, updated_at: new Date().toISOString() }, expected, VOICE_COLUMNS);
  if (missingFacts(error)) throw new ContentSetupError(FACTS_MIGRATION);
  if (madeSince(error)) return null;
  check(error);
  return voiceOf(data as VoiceRow | null);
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
  submitted_by: string | null;
  submitted_by_id: string | null;
  submitted_at: string | null;
  submit_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  approved_by: string | null;
  approved_at: string | null;
  posted_by: string | null;
  posted_at: string | null;
  post_url: string | null;
};

const DRAFT_COLUMNS =
  "id, owner_id, client_id, generation_id, platform, topic, angle, body, pillars, link_url, utm_campaign, utm_content, status, created_by, created_at, updated_by, updated_at, submitted_by, submitted_by_id, submitted_at, submit_note, reviewed_by, reviewed_at, review_note, approved_by, approved_at, posted_by, posted_at, post_url";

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
    submittedBy: r.submitted_by,
    submittedById: r.submitted_by_id,
    submittedAt: r.submitted_at,
    submitNote: r.submit_note,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    reviewNote: r.review_note,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
    postedBy: r.posted_by,
    postedAt: r.posted_at,
    postUrl: r.post_url,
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

// Saves a new draft, sent for approval or approved at once when `review` says so.
export async function insertDraft(
  ownerId: string,
  clientId: string,
  d: NewDraft,
  by: string | null,
  review: ReviewFields | null = null
): Promise<SavedDraft> {
  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .insert({
      ...d,
      owner_id: ownerId,
      client_id: clientId,
      status: "draft",
      ...(review ? reviewColumns(review) : {}),
      created_by: by,
      created_at: now,
      updated_by: by,
      updated_at: now,
    })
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
  submitted_by: string | null;
  submitted_by_id: string | null;
  submitted_at: string | null;
  submit_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  approved_by: string | null;
  approved_at: string | null;
  posted_by: string | null;
  posted_at: string | null;
  post_url: string | null;
}>;

// A step's fields as columns (only the ones it sets).
export function reviewColumns(f: ReviewFields): DraftPatch {
  const out: DraftPatch = { status: f.status };
  if (f.submittedBy !== undefined) out.submitted_by = f.submittedBy;
  if (f.submittedById !== undefined) out.submitted_by_id = f.submittedById;
  if (f.submittedAt !== undefined) out.submitted_at = f.submittedAt;
  if (f.submitNote !== undefined) out.submit_note = f.submitNote;
  if (f.reviewedBy !== undefined) out.reviewed_by = f.reviewedBy;
  if (f.reviewedAt !== undefined) out.reviewed_at = f.reviewedAt;
  if (f.reviewNote !== undefined) out.review_note = f.reviewNote;
  if (f.approvedBy !== undefined) out.approved_by = f.approvedBy;
  if (f.approvedAt !== undefined) out.approved_at = f.approvedAt;
  if (f.postedBy !== undefined) out.posted_by = f.postedBy;
  if (f.postedAt !== undefined) out.posted_at = f.postedAt;
  if (f.postUrl !== undefined) out.post_url = f.postUrl;
  return out;
}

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

// Deletes a draft unless it's marked as posted (its tagged link is in the Bulk
// Builder's Social posts and its results in GA4: Undo posted first). False:
// nothing deleted, because it's gone or posted.
export async function deleteDraft(ownerId: string, clientId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .delete()
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .neq("status", "posted")
    .select("id");
  check(error);
  return Boolean(data?.length);
}

type LinkRow = {
  id: string;
  platform: Platform;
  topic: string;
  link_url: string | null;
  utm_campaign: string | null;
  utm_content: string;
  status: DraftStatus;
  posted_at: string | null;
  post_url: string | null;
};

const LINK_COLUMNS = "id, platform, topic, link_url, utm_campaign, utm_content, status, posted_at, post_url";

const linkOf = (r: LinkRow): DraftLinkInput => ({
  id: r.id,
  platform: r.platform,
  topic: r.topic,
  linkUrl: r.link_url,
  campaign: r.utm_campaign,
  utmContent: r.utm_content,
  status: r.status,
  postedAt: r.posted_at,
  postUrl: r.post_url,
});

// Every draft of the client with what its tagged link needs (contentLinks).
export async function draftLinks(ownerId: string, clientId: string): Promise<DraftLinkInput[]> {
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .select(LINK_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("updated_at", { ascending: false })
    .limit(MAX_DRAFTS_PER_CLIENT);
  check(error);
  return ((data ?? []) as LinkRow[]).map(linkOf);
}

// The client's posted drafts with a link, posted from `fromIso` up to (not
// including) `toIso`, newest first (Ask AI's posts around a period).
export async function postedLinks(ownerId: string, clientId: string, fromIso: string, toIso: string, limit: number): Promise<DraftLinkInput[]> {
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .select(LINK_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("status", "posted")
    .not("link_url", "is", null)
    .gte("posted_at", fromIso)
    .lt("posted_at", toIso)
    .order("posted_at", { ascending: false })
    .limit(limit);
  check(error);
  return ((data ?? []) as LinkRow[]).map(linkOf);
}

// The client's posted drafts, with or without a link, posted from `fromIso`
// up to (not including) `toIso`, newest first (the Dashboard's Social Media tab).
export async function postedInRange(ownerId: string, clientId: string, fromIso: string, toIso: string, limit: number): Promise<DraftLinkInput[]> {
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .select(LINK_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("status", "posted")
    .gte("posted_at", fromIso)
    .lt("posted_at", toIso)
    .order("posted_at", { ascending: false })
    .limit(limit);
  check(error);
  return ((data ?? []) as LinkRow[]).map(linkOf);
}

// Drafts that need someone (waiting, sent back, ready to post) in these
// clients, for the "needs you" counts: every one, as the daily email counts
// them (attentionDrafts).
export async function attentionRows(ownerId: string, clientIds: string[]): Promise<AttentionRow[]> {
  type Row = { id: string; client_id: string; status: DraftStatus; submitted_by_id: string | null };
  const db = createAdminClient();
  const out: AttentionRow[] = [];
  for (const ids of chunked(clientIds)) {
    const rows = await allRows<Row>(
      (after) =>
        paged(
          db
            .from("content_drafts")
            .select("id, client_id, status, submitted_by_id")
            .eq("owner_id", ownerId)
            .in("client_id", ids)
            .in("status", ["in_review", "changes_requested", "approved"]),
          after
        ),
      check
    );
    for (const r of rows) out.push({ clientId: r.client_id, status: r.status, submittedById: r.submitted_by_id });
  }
  return out;
}

// The same drafts with their topic, platform and who sent, reviewed or
// approved them, oldest first (for the daily email).
export async function attentionDrafts(ownerId: string, clientIds: string[]): Promise<AttentionDraft[]> {
  type Row = {
    id: string;
    client_id: string;
    status: DraftStatus;
    platform: Platform;
    topic: string;
    submitted_by: string | null;
    submitted_by_id: string | null;
    submitted_at: string | null;
    reviewed_by: string | null;
    review_note: string | null;
    approved_by: string | null;
    updated_at: string;
  };
  const db = createAdminClient();
  const rows: Row[] = [];
  // Every one, 100 clients a request and a page at a time, then the longest
  // waiting first.
  for (const ids of chunked(clientIds)) {
    const part = await allRows<Row>(
      (after) =>
        paged(
          db
            .from("content_drafts")
            .select(
              "id, client_id, status, platform, topic, submitted_by, submitted_by_id, submitted_at, reviewed_by, review_note, approved_by, updated_at"
            )
            .eq("owner_id", ownerId)
            .in("client_id", ids)
            .in("status", ["in_review", "changes_requested", "approved"]),
          after
        ),
      check
    );
    for (const r of part) rows.push(r);
  }
  rows.sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    status: r.status,
    platform: r.platform,
    topic: r.topic,
    submittedBy: r.submitted_by,
    submittedById: r.submitted_by_id,
    submittedAt: r.submitted_at,
    reviewedBy: r.reviewed_by,
    reviewNote: r.review_note,
    approvedBy: r.approved_by,
  }));
}

// The client's posted drafts since a time, newest first (for GA4 results).
export async function postedDrafts(
  ownerId: string,
  clientId: string,
  sinceIso: string,
  limit: number
): Promise<{ id: string; utmContent: string; postedAt: string }[]> {
  const { data, error } = await createAdminClient()
    .from("content_drafts")
    .select("id, utm_content, posted_at")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("status", "posted")
    .gte("posted_at", sinceIso)
    .order("posted_at", { ascending: false })
    .limit(limit);
  check(error);
  return ((data ?? []) as { id: string; utm_content: string; posted_at: string }[]).map((r) => ({
    id: r.id,
    utmContent: r.utm_content,
    postedAt: r.posted_at,
  }));
}

// ---------------------------------------------------------------------------
// History

export type NewDraftEvent = { kind: DraftEventKind; note?: string | null };

// Adds steps to a draft's history. The step itself has already happened, so
// a failure here is logged and doesn't undo it.
export async function addDraftEvents(
  ownerId: string,
  clientId: string,
  draftId: string,
  events: NewDraftEvent[],
  by: { email: string | null; id: string | null }
): Promise<void> {
  if (!events.length) return;
  const at = Date.now();
  const { error } = await createAdminClient()
    .from("content_draft_events")
    .insert(
      events.map((e, i) => ({
        owner_id: ownerId,
        client_id: clientId,
        draft_id: draftId,
        kind: e.kind,
        note: e.note || null,
        by_email: by.email,
        by_id: by.id,
        // Steps from one request keep their order.
        created_at: new Date(at + i).toISOString(),
      }))
    );
  if (error) console.error("Content: couldn't save the draft's history:", error.code ?? "unknown");
}

export async function listDraftEvents(ownerId: string, clientId: string, draftId: string): Promise<DraftEvent[]> {
  if (!isUuid(draftId)) return [];
  const { data, error } = await createAdminClient()
    .from("content_draft_events")
    .select("id, kind, note, by_email, created_at")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("draft_id", draftId)
    .order("created_at", { ascending: true })
    .limit(500);
  check(error, CONTENT_APPROVAL_MIGRATION);
  return ((data ?? []) as { id: string; kind: DraftEventKind; note: string | null; by_email: string | null; created_at: string }[]).map((r) => ({
    id: r.id,
    kind: r.kind,
    note: r.note,
    by: r.by_email,
    at: r.created_at,
  }));
}
