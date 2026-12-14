import { NextResponse } from "next/server";
import { capChars } from "@/lib/campaign-plans";
import { QUOTE_CHARS, cleanBody, cleanName, cleanSuggestion, commentFits, contextOf, locateTarget, publicComment } from "@/lib/campaign-plan-review";
import { CampaignPlansSetupError } from "@/lib/campaign-plan-store";
import { commentStats, getComment, getVersion, insertCommentWithin, updateComment, type NewComment } from "@/lib/campaign-plan-review-store";
import { reviewRequest } from "@/lib/plan-review-access";

const noStore = { headers: { "cache-control": "no-store" } };

// When the plan's comments are as many, or as long, as a plan holds.
const full = () =>
  NextResponse.json({ error: "This plan has as many comments as it can hold. Ask the team to tidy them up." }, { status: 400 });

// The client comments on a campaign plan from its review page (public, by the
// link's token `t`, JSON only): on a part or line of the latest version sent
// (`version`, `target`) with a comment (`body`) and/or new wording for the
// line (`suggestion`), or a reply in a thread (`parentId`), which opens it
// again for the team. Under their name (`name`).
export async function POST(req: Request) {
  try {
    const ctx = await reviewRequest(req, "review-comment", 30);
    if ("error" in ctx) return ctx.error;
    const { review, body } = ctx;
    const owner = review.link.ownerId;
    const plan = review.plan;
    const version = plan.sentVersion as number;
    const name = cleanName(body.name);
    if (!name) return NextResponse.json({ error: "Add your name so the team knows who wrote this." }, { status: 400 });
    const text = cleanBody(body.body);

    if (typeof body.parentId === "string") {
      if (!text) return NextResponse.json({ error: "Write a reply first." }, { status: 400 });
      const root = await getComment(owner, plan.id, body.parentId);
      if (!root || root.parentId) return NextResponse.json({ error: "This comment isn't there any more." }, { status: 404 });
      const reply: NewComment = {
        parentId: root.id,
        version,
        target: root.target,
        context: root.context,
        quote: "",
        body: text,
        suggestion: null,
        authorKind: "client",
        authorName: name,
        authorId: null,
        needsTeam: false,
      };
      if (!commentFits(await commentStats(owner, plan.id), reply)) return full();
      const saved = await insertCommentWithin(owner, plan.id, reply);
      if (!saved) return full();
      const updated = (await updateComment(owner, plan.id, root.id, { needs_team: true, resolved_at: null, resolved_by: null })) ?? root;
      return NextResponse.json({ comment: publicComment(saved), root: publicComment(updated) }, noStore);
    }

    if (body.version !== version) {
      return NextResponse.json({ error: "A newer version of this plan was sent. Reload the page to see it.", code: "stale" }, { status: 409 });
    }
    const target = typeof body.target === "string" ? body.target : "";
    const current = await getVersion(owner, plan.id, version);
    const where = current ? locateTarget(current.plan, target) : null;
    if (!where) return NextResponse.json({ error: "That part of the plan isn't in this version." }, { status: 400 });
    const suggestion = body.suggestion == null ? null : cleanSuggestion(body.suggestion) || null;
    if (suggestion !== null && !where.suggest) return NextResponse.json({ error: "This part takes comments, not new wording." }, { status: 400 });
    if (suggestion !== null && suggestion === where.quote) return NextResponse.json({ error: "The new wording is the same as the plan's." }, { status: 400 });
    if (!text && suggestion === null) return NextResponse.json({ error: "Write a comment first." }, { status: 400 });
    const comment: NewComment = {
      parentId: null,
      version,
      target,
      context: contextOf(where),
      // Cut by characters, so an emoji is never split in two.
      quote: capChars(where.quote, QUOTE_CHARS),
      body: text,
      suggestion,
      authorKind: "client",
      authorName: name,
      authorId: null,
      needsTeam: true,
    };
    if (!commentFits(await commentStats(owner, plan.id), comment)) return full();
    const saved = await insertCommentWithin(owner, plan.id, comment);
    if (!saved) return full();
    return NextResponse.json({ comment: publicComment(saved) }, noStore);
  } catch (err) {
    if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: "This link isn't active." }, { status: 404 });
    console.error("Plan review: couldn't save a comment:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't save your comment. Try again." }, { status: 500 });
  }
}
