// Campaign plans' client review (migration 20261022_campaign_plan_review.sql):
// the versions sent to the client, the review links and the comments.
// Server-only: every read and write goes through the service role, always
// filtered by owner and plan; the public review routes find the link by its
// token first. The plan's own review columns are written by
// lib/campaign-plan-store.ts.
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows, chunked, paged } from "@/lib/db-paging";
import { CampaignPlansSetupError, REVIEW_MIGRATION } from "@/lib/campaign-plan-store";
import { capChars, cleanPlan, type Plan } from "@/lib/campaign-plans";
import {
  MAX_COMMENTS,
  commentBytes,
  commentsWithin,
  isVersionKind,
  type AuthorKind,
  type CommentStats,
  type ReviewComment,
  type VersionKind,
} from "@/lib/campaign-plan-review";

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new CampaignPlansSetupError(REVIEW_MIGRATION);
  throw error;
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
export const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

// ---------- Links ----------

export type ReviewLink = {
  id: string;
  planId: string;
  token: string;
  hasPassword: boolean;
  createdBy: string | null;
  createdAt: string;
  lastOpenedAt: string | null;
};

export type ReviewLinkRow = ReviewLink & { ownerId: string; passwordHash: string | null };

type LinkRow = {
  id: string;
  plan_id: string;
  owner_id: string;
  token: string;
  password_hash: string | null;
  created_by: string | null;
  created_at: string;
  last_opened_at: string | null;
};

const LINK_COLUMNS = "id, plan_id, owner_id, token, password_hash, created_by, created_at, last_opened_at";

function linkOf(r: LinkRow): ReviewLinkRow {
  return {
    id: r.id,
    planId: r.plan_id,
    ownerId: r.owner_id,
    token: r.token,
    hasPassword: Boolean(r.password_hash),
    passwordHash: r.password_hash,
    createdBy: r.created_by,
    createdAt: r.created_at,
    lastOpenedAt: r.last_opened_at,
  };
}

// What the team's pages get: never the password's hash.
export function publicLink(l: ReviewLinkRow): ReviewLink {
  return { id: l.id, planId: l.planId, token: l.token, hasPassword: l.hasPassword, createdBy: l.createdBy, createdAt: l.createdAt, lastOpenedAt: l.lastOpenedAt };
}

// The plan's link in use, if any.
export async function activeLink(ownerId: string, planId: string): Promise<ReviewLinkRow | null> {
  if (!isUuid(planId)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_links")
    .select(LINK_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .is("revoked_at", null)
    .maybeSingle();
  check(error);
  return data ? linkOf(data as LinkRow) : null;
}

// A link in use, by its token (the review page).
export async function linkByToken(token: string): Promise<ReviewLinkRow | null> {
  if (!TOKEN_RE.test(token)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_links")
    .select(LINK_COLUMNS)
    .eq("token", token)
    .is("revoked_at", null)
    .maybeSingle();
  check(error);
  return data ? linkOf(data as LinkRow) : null;
}

// Turns off the plan's link. The number turned off.
export async function revokeLinks(ownerId: string, planId: string): Promise<number> {
  if (!isUuid(planId)) return 0;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .is("revoked_at", null)
    .select("id");
  check(error);
  return data?.length ?? 0;
}

// The password hash of the plan's newest link, in use or turned off: a new
// link made after one was turned off asks for the same password.
export async function lastLinkPasswordHash(ownerId: string, planId: string): Promise<string | null> {
  if (!isUuid(planId)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_links")
    .select("password_hash")
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  check(error);
  return (data as { password_hash: string | null } | null)?.password_hash ?? null;
}

// A new link for the plan, turning off `replacing` (the link in use as the
// caller read it) first. Only that one: a link someone made in the meantime
// stays, and this returns it (`made` false) instead of a second one.
export async function createLink(
  ownerId: string,
  planId: string,
  replacing: string | null,
  link: { token: string; passwordHash: string | null; by: string | null; byId: string | null }
): Promise<{ link: ReviewLinkRow; made: boolean }> {
  if (replacing) {
    const { error } = await createAdminClient()
      .from("campaign_plan_links")
      .update({ revoked_at: new Date().toISOString() })
      .eq("owner_id", ownerId)
      .eq("plan_id", planId)
      .eq("id", replacing)
      .is("revoked_at", null);
    check(error);
  }
  const { data, error } = await createAdminClient()
    .from("campaign_plan_links")
    .insert({
      plan_id: planId,
      owner_id: ownerId,
      token: link.token,
      password_hash: link.passwordHash,
      created_by: link.by,
      created_by_id: link.byId,
    })
    .select(LINK_COLUMNS)
    .single();
  // Someone made one at the same moment: use theirs.
  if (error?.code === "23505") {
    const theirs = await activeLink(ownerId, planId);
    if (theirs) return { link: theirs, made: false };
  }
  check(error);
  return { link: linkOf(data as LinkRow), made: true };
}

// Sets or removes the password of the plan's link in use. Anyone who opened
// it with the old one has to enter the new one.
export async function setLinkPassword(ownerId: string, planId: string, passwordHash: string | null): Promise<ReviewLinkRow | null> {
  if (!isUuid(planId)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_links")
    .update({ password_hash: passwordHash })
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .is("revoked_at", null)
    .select(LINK_COLUMNS)
    .maybeSingle();
  check(error);
  return data ? linkOf(data as LinkRow) : null;
}

// When the review page last loaded the plan, moved at most once an hour (a
// link pasted into a chat app is often fetched for its preview, which
// shouldn't read as the client opening it every time).
export async function touchLink(linkId: string): Promise<void> {
  const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  const { error } = await createAdminClient()
    .from("campaign_plan_links")
    .update({ last_opened_at: new Date().toISOString() })
    .eq("id", linkId)
    .or(`last_opened_at.is.null,last_opened_at.lt.${hourAgo}`);
  check(error);
}

// ---------- Versions ----------

export type VersionInfo = {
  version: number;
  kind: VersionKind;
  title: string;
  note: string | null;
  sentBy: string | null;
  createdAt: string;
};

type VersionRow = { version: number; kind: string; title: string; note: string | null; sent_by: string | null; created_at: string };

const versionOf = (r: VersionRow): VersionInfo => ({
  version: r.version,
  kind: isVersionKind(r.kind) ? r.kind : "review",
  title: r.title,
  note: r.note,
  sentBy: r.sent_by,
  createdAt: r.created_at,
});

// The plan's versions, newest first, without their content.
export async function listVersions(ownerId: string, planId: string): Promise<VersionInfo[]> {
  if (!isUuid(planId)) return [];
  const { data, error } = await createAdminClient()
    .from("campaign_plan_versions")
    .select("version, kind, title, note, sent_by, created_at")
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("version", { ascending: false })
    .limit(1000);
  check(error);
  return ((data ?? []) as VersionRow[]).map(versionOf);
}

// One version with the plan as the client saw it.
export async function getVersion(ownerId: string, planId: string, version: number): Promise<(VersionInfo & { plan: Plan }) | null> {
  if (!isUuid(planId) || !Number.isInteger(version) || version < 1) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_versions")
    .select("version, kind, title, note, sent_by, created_at, content")
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("version", version)
    .maybeSingle();
  check(error);
  if (!data) return null;
  const row = data as VersionRow & { content: unknown };
  return { ...versionOf(row), plan: cleanPlan(row.content) };
}

// The newest version's number (0: none yet).
export async function latestVersionNumber(ownerId: string, planId: string): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("campaign_plan_versions")
    .select("version")
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  check(error);
  return (data as { version: number } | null)?.version ?? 0;
}

// Saves a version. Null: that number was taken at the same moment.
export async function insertVersion(
  ownerId: string,
  planId: string,
  v: { version: number; kind: VersionKind; plan: Plan; note: string | null; by: string | null; byId: string | null }
): Promise<VersionInfo | null> {
  const { data, error } = await createAdminClient()
    .from("campaign_plan_versions")
    .insert({
      plan_id: planId,
      owner_id: ownerId,
      version: v.version,
      kind: v.kind,
      title: capChars(v.plan.title, 200) || "Untitled plan",
      content: v.plan,
      note: v.note,
      sent_by: v.by,
      sent_by_id: v.byId,
    })
    .select("version, kind, title, note, sent_by, created_at")
    .single();
  if (error?.code === "23505") return null;
  check(error);
  return versionOf(data as VersionRow);
}

// Takes back a version saved for a send that didn't go through.
export async function deleteVersion(ownerId: string, planId: string, version: number): Promise<void> {
  const { error } = await createAdminClient()
    .from("campaign_plan_versions")
    .delete()
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("version", version);
  check(error);
}

// ---------- Comments ----------

type CommentRow = {
  id: string;
  parent_id: string | null;
  version: number;
  target: string;
  context: string;
  quote: string;
  body: string;
  suggestion: string | null;
  author_kind: string;
  author_name: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  applied_at: string | null;
  applied_by: string | null;
  needs_team: boolean;
};

const COMMENT_COLUMNS =
  "id, parent_id, version, target, context, quote, body, suggestion, author_kind, author_name, created_at, resolved_at, resolved_by, applied_at, applied_by, needs_team";

const commentOf = (r: CommentRow): ReviewComment => ({
  id: r.id,
  parentId: r.parent_id,
  version: r.version,
  target: r.target,
  context: r.context,
  quote: r.quote,
  body: r.body,
  suggestion: r.suggestion,
  authorKind: r.author_kind === "team" ? "team" : "client",
  authorName: r.author_name,
  createdAt: r.created_at,
  resolvedAt: r.resolved_at,
  resolvedBy: r.resolved_by,
  appliedAt: r.applied_at,
  appliedBy: r.applied_by,
  needsTeam: r.needs_team,
});

// Every comment on the plan, oldest first.
export async function listComments(ownerId: string, planId: string): Promise<ReviewComment[]> {
  if (!isUuid(planId)) return [];
  const { data, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .select(COMMENT_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("created_at", { ascending: true })
    .limit(2000);
  check(error);
  return ((data ?? []) as CommentRow[]).map(commentOf);
}

export async function getComment(ownerId: string, planId: string, id: string): Promise<ReviewComment | null> {
  if (!isUuid(planId) || !isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .select(COMMENT_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  return data ? commentOf(data as CommentRow) : null;
}

// How many comments the plan has and the bytes their text takes, read before
// each new one (commentFits). The count is exact even past the rows read.
export async function commentStats(ownerId: string, planId: string): Promise<CommentStats> {
  if (!isUuid(planId)) return { count: 0, bytes: 0 };
  const { data, count, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .select("context, quote, body, suggestion, author_name", { count: "exact" })
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .limit(MAX_COMMENTS);
  check(error);
  const rows = (data ?? []) as Pick<CommentRow, "context" | "quote" | "body" | "suggestion" | "author_name">[];
  const bytes = rows.reduce(
    (n, r) => n + commentBytes({ context: r.context, quote: r.quote, body: r.body, suggestion: r.suggestion, authorName: r.author_name }),
    0
  );
  return { count: count ?? rows.length, bytes };
}

// A thread's replies, oldest first.
export async function listReplies(ownerId: string, planId: string, rootId: string): Promise<ReviewComment[]> {
  if (!isUuid(planId) || !isUuid(rootId)) return [];
  const { data, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .select(COMMENT_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("parent_id", rootId)
    .order("created_at", { ascending: true })
    .limit(MAX_COMMENTS);
  check(error);
  return ((data ?? []) as CommentRow[]).map(commentOf);
}

// Deletes a comment and, for a thread's first comment, its replies. Returns
// the ids deleted (none when it was already gone).
export async function deleteComment(ownerId: string, planId: string, id: string): Promise<string[]> {
  if (!isUuid(planId) || !isUuid(id)) return [];
  const { data, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .delete()
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .or(`id.eq.${id},parent_id.eq.${id}`)
    .select("id");
  check(error);
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

export type NewComment = {
  parentId: string | null;
  version: number;
  target: string;
  context: string;
  quote: string;
  body: string;
  suggestion: string | null;
  authorKind: AuthorKind;
  authorName: string;
  authorId: string | null;
  needsTeam: boolean;
};

// Saves a comment only while the plan's comments stay within their limits,
// counted once it's saved: comments saved at once can't pass them together.
// Null (and nothing saved) when it would take the plan over, which can
// refuse both of two saved at the very limit.
export async function insertCommentWithin(ownerId: string, planId: string, c: NewComment): Promise<ReviewComment | null> {
  const saved = await insertComment(ownerId, planId, c);
  if (commentsWithin(await commentStats(ownerId, planId))) return saved;
  await deleteComment(ownerId, planId, saved.id);
  return null;
}

async function insertComment(ownerId: string, planId: string, c: NewComment): Promise<ReviewComment> {
  const { data, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .insert({
      plan_id: planId,
      owner_id: ownerId,
      parent_id: c.parentId,
      version: c.version,
      target: c.target,
      context: c.context,
      quote: c.quote,
      body: c.body,
      suggestion: c.suggestion,
      author_kind: c.authorKind,
      author_name: c.authorName,
      author_id: c.authorId,
      needs_team: c.needsTeam,
    })
    .select(COMMENT_COLUMNS)
    .single();
  check(error);
  return commentOf(data as CommentRow);
}

export type CommentPatch = {
  needs_team?: boolean;
  resolved_at?: string | null;
  resolved_by?: string | null;
  applied_at?: string | null;
  applied_by?: string | null;
};

export async function updateComment(ownerId: string, planId: string, id: string, patch: CommentPatch): Promise<ReviewComment | null> {
  if (!isUuid(planId) || !isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .update(patch)
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("id", id)
    .select(COMMENT_COLUMNS)
    .maybeSingle();
  check(error);
  return data ? commentOf(data as CommentRow) : null;
}

export type CommentCounts = { open: number; needsTeam: number };

// Open comment threads per plan, and those waiting for the team.
export async function openCommentCounts(ownerId: string, planIds: string[]): Promise<Map<string, CommentCounts>> {
  const counts = new Map<string, CommentCounts>();
  const db = createAdminClient();
  for (const ids of chunked(planIds.filter(isUuid))) {
    const rows = await allRows<{ id: string; plan_id: string; needs_team: boolean }>(
      (after) =>
        paged(
          db
            .from("campaign_plan_comments")
            .select("id, plan_id, needs_team")
            .eq("owner_id", ownerId)
            .in("plan_id", ids)
            .is("parent_id", null)
            .is("resolved_at", null),
          after
        ),
      check
    );
    for (const r of rows) {
      const c = counts.get(r.plan_id) ?? { open: 0, needsTeam: 0 };
      c.open += 1;
      if (r.needs_team) c.needsTeam += 1;
      counts.set(r.plan_id, c);
    }
  }
  return counts;
}

// The client's comments on a version that the team hasn't resolved (asking
// for changes without a note needs some).
export async function openClientComments(ownerId: string, planId: string, version: number): Promise<number> {
  const { count, error } = await createAdminClient()
    .from("campaign_plan_comments")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("version", version)
    .eq("author_kind", "client")
    .is("parent_id", null)
    .is("resolved_at", null);
  check(error);
  return count ?? 0;
}
