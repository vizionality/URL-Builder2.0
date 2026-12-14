import { NextResponse } from "next/server";
import { recordActivity } from "@/lib/activity-store";
import { contentContext } from "@/lib/content-api";
import { MAX_PLAN_BYTES, planBytes } from "@/lib/campaign-plans";
import { cleanBody, commentFits, locateTarget, parseTarget, setLineText, waitingAfterDelete } from "@/lib/campaign-plan-review";
import { CampaignPlansSetupError, getPlan, savePlanContent } from "@/lib/campaign-plan-store";
import {
  commentStats,
  deleteComment,
  getComment,
  insertCommentWithin,
  listReplies,
  updateComment,
  type NewComment,
} from "@/lib/campaign-plan-review-store";

export const maxDuration = 60;

const noStore = { headers: { "cache-control": "no-store" } };

// The team's side of a plan's comments (analysts and admins, JSON only), on a
// comment by its id (`commentId`). `action`:
// - reply: `body`, which the client sees on the review page.
// - resolve / reopen.
// - apply: puts the comment's new wording into the plan's line and resolves
//   it. When the line changed since the client commented, 409 "changed" with
//   what it says now, unless `confirm`; when it's gone, 409 "gone".
// - delete: removes the comment from both sides, a thread's first comment with
//   its replies (`deleted`: the ids gone, none when it already was). A deleted
//   reply that was the thread's latest message settles whether the thread
//   still waits for the team (`comment`: the thread's first comment then).
// Every action but delete takes a thread's first comment, never a reply.
export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.id !== "string" || typeof body.commentId !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const by = me.email || null;
  try {
    const rec = await getPlan(me.id, client.id, body.id);
    if (!rec) return NextResponse.json({ error: "This plan was deleted.", code: "deleted" }, { status: 404 });
    const found = await getComment(me.id, rec.id, body.commentId);

    if (body.action === "delete") {
      if (!found) return NextResponse.json({ deleted: [] }, noStore);
      const deleted = await deleteComment(me.id, rec.id, found.id);
      if (deleted.length === 0) return NextResponse.json({ deleted }, noStore);
      let comment = null;
      if (found.parentId) {
        const root = await getComment(me.id, rec.id, found.parentId);
        const waiting = root ? waitingAfterDelete(root, await listReplies(me.id, rec.id, root.id), found) : null;
        comment = root && waiting !== null ? ((await updateComment(me.id, rec.id, root.id, { needs_team: waiting })) ?? root) : root;
      }
      recordActivity(
        me,
        "plans.comment_deleted",
        { title: rec.title, author: found.authorName, by: found.authorKind, reply: found.parentId !== null, replies: deleted.length - 1 },
        client
      );
      return NextResponse.json({ deleted, comment }, noStore);
    }

    const root = found && !found.parentId ? found : null;
    if (!root) return NextResponse.json({ error: "This comment isn't there any more." }, { status: 404 });
    const now = new Date().toISOString();

    if (body.action === "reply") {
      const text = cleanBody(body.body);
      if (!text) return NextResponse.json({ error: "Write a reply first." }, { status: 400 });
      const reply: NewComment = {
        parentId: root.id,
        version: rec.sentVersion ?? root.version,
        target: root.target,
        context: root.context,
        quote: "",
        body: text,
        suggestion: null,
        authorKind: "team",
        authorName: me.name || me.email || "The team",
        authorId: me.sessionUserId,
        needsTeam: false,
      };
      const full = () =>
        NextResponse.json({ error: "This plan has as many comments as it can hold. Delete the ones you no longer need, then reply." }, { status: 400 });
      if (!commentFits(await commentStats(me.id, rec.id), reply)) return full();
      const saved = await insertCommentWithin(me.id, rec.id, reply);
      if (!saved) return full();
      const updated = (await updateComment(me.id, rec.id, root.id, { needs_team: false })) ?? root;
      return NextResponse.json({ comment: updated, reply: saved }, noStore);
    }

    if (body.action === "resolve" || body.action === "reopen") {
      const patch = body.action === "resolve" ? { resolved_at: now, resolved_by: by, needs_team: false } : { resolved_at: null, resolved_by: null };
      const updated = await updateComment(me.id, rec.id, root.id, patch);
      if (!updated) return NextResponse.json({ error: "This comment isn't there any more." }, { status: 404 });
      return NextResponse.json({ comment: updated }, noStore);
    }

    if (body.action === "apply") {
      const target = parseTarget(root.target);
      if (!root.suggestion || target?.kind !== "line") return NextResponse.json({ error: "This comment has no new wording to apply." }, { status: 400 });
      if (root.appliedAt) return NextResponse.json({ error: "This wording is already in the plan." }, { status: 409 });
      // Saves only go through while the plan is as read.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const plan = attempt === 0 ? rec : await getPlan(me.id, client.id, rec.id);
        if (!plan) return NextResponse.json({ error: "This plan was deleted.", code: "deleted" }, { status: 404 });
        const where = locateTarget(plan.plan, root.target);
        if (!where) {
          return NextResponse.json(
            { error: "That line was changed or removed since the client commented. Copy their wording and edit the plan.", code: "gone", plan },
            { status: 409 }
          );
        }
        if (where.quote !== root.quote && body.confirm !== true) {
          return NextResponse.json({ error: "That line changed since the client commented.", code: "changed", current: where.quote, plan }, { status: 409 });
        }
        const result = setLineText(plan.plan, target.id, root.suggestion);
        if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
        if (planBytes(result.plan) > MAX_PLAN_BYTES) {
          return NextResponse.json({ error: "This plan is too big to save. Move some campaigns into a second plan." }, { status: 413 });
        }
        const saved = await savePlanContent(me.id, client.id, plan.id, result.plan, by, plan.updatedAt);
        if (!saved) continue;
        const updated = await updateComment(me.id, rec.id, root.id, { applied_at: now, applied_by: by, resolved_at: now, resolved_by: by, needs_team: false });
        return NextResponse.json({ plan: saved, comment: updated ?? root }, noStore);
      }
      return NextResponse.json({ error: "Others are saving this plan right now. Try again in a moment.", code: "busy" }, { status: 409 });
    }

    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  } catch (err) {
    if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
    console.error("Campaign plans: couldn't update a comment:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  }
}
