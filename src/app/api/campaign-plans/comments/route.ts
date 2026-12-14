import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { MAX_PLAN_BYTES, planBytes } from "@/lib/campaign-plans";
import { MAX_COMMENTS, cleanBody, locateTarget, parseTarget, setLineText } from "@/lib/campaign-plan-review";
import { CampaignPlansSetupError, getPlan, savePlanContent } from "@/lib/campaign-plan-store";
import { countComments, getComment, insertComment, updateComment } from "@/lib/campaign-plan-review-store";

export const maxDuration = 60;

const noStore = { headers: { "cache-control": "no-store" } };

// The team's side of a plan's comments (analysts and admins, JSON only), on a
// comment by its id (`commentId`, never a reply). `action`:
// - reply: `body`, which the client sees on the review page.
// - resolve / reopen.
// - apply: puts the comment's new wording into the plan's line and resolves
//   it. When the line changed since the client commented, 409 "changed" with
//   what it says now, unless `confirm`; when it's gone, 409 "gone".
export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.id !== "string" || typeof body.commentId !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const by = me.email || null;
  try {
    const rec = await getPlan(me.id, client.id, body.id);
    if (!rec) return NextResponse.json({ error: "This plan was deleted.", code: "deleted" }, { status: 404 });
    const root = await getComment(me.id, rec.id, body.commentId);
    if (!root || root.parentId) return NextResponse.json({ error: "This comment isn't there any more." }, { status: 404 });
    const now = new Date().toISOString();

    if (body.action === "reply") {
      const text = cleanBody(body.body);
      if (!text) return NextResponse.json({ error: "Write a reply first." }, { status: 400 });
      if ((await countComments(me.id, rec.id)) >= MAX_COMMENTS) {
        return NextResponse.json({ error: `A plan holds up to ${MAX_COMMENTS.toLocaleString("en-US")} comments.` }, { status: 400 });
      }
      const reply = await insertComment(me.id, rec.id, {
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
      });
      const updated = (await updateComment(me.id, rec.id, root.id, { needs_team: false })) ?? root;
      return NextResponse.json({ comment: updated, reply }, noStore);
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
