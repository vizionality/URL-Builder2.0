import { NextResponse } from "next/server";
import { recordActivity } from "@/lib/activity-store";
import { cleanName, cleanNote, commentFits, decisionNeedsNote, decisionProblem, type Decision } from "@/lib/campaign-plan-review";
import { CampaignPlansSetupError, addPlanEvent, recordClientDecision } from "@/lib/campaign-plan-store";
import { commentStats, getVersion, insertCommentWithin, openClientComments, type NewComment } from "@/lib/campaign-plan-review-store";
import { reviewPage, reviewRequest } from "@/lib/plan-review-access";

const noStore = { headers: { "cache-control": "no-store" } };

// The client approves the latest version sent or asks for changes (public,
// by the link's token `t`, JSON only): `version`, `decision`, their `name`
// and a `note`, which asking for changes needs unless they commented on the
// version. The note also starts a comment on the whole plan, for the team to
// answer. Answers with the review page as it is now.
export async function POST(req: Request) {
  try {
    const ctx = await reviewRequest(req, "review-decision", 10);
    if ("error" in ctx) return ctx.error;
    const { review, body } = ctx;
    const owner = review.link.ownerId;
    const plan = review.plan;
    const name = cleanName(body.name);
    if (!name) return NextResponse.json({ error: "Add your name so the team knows who decided." }, { status: 400 });
    const decision: Decision | null = body.decision === "approved" || body.decision === "changes_requested" ? body.decision : null;
    if (!decision) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    const version = typeof body.version === "number" ? body.version : NaN;
    const latest = plan.sentVersion !== null ? await getVersion(owner, plan.id, plan.sentVersion) : null;
    const problem = decisionProblem({ status: plan.status, sentVersion: plan.sentVersion, latestKind: latest?.kind ?? null }, version);
    if (problem) return NextResponse.json({ error: problem, code: "stale" }, { status: 409 });
    const note = cleanNote(body.note);
    if (!note && decisionNeedsNote(decision, await openClientComments(owner, plan.id, version))) {
      return NextResponse.json({ error: "Say what to change, or comment on the parts to change first." }, { status: 400 });
    }
    const saved = await recordClientDecision(owner, plan.id, { version, decision, name });
    if (!saved) {
      return NextResponse.json({ error: "The team has taken this plan back to work on it. Reload the page to see where it stands.", code: "stale" }, { status: 409 });
    }
    // The decision is saved: the note's comment and the history step after it
    // never turn it into an error (the note stays in the history either way).
    if (note) {
      const comment: NewComment = {
        parentId: null,
        version,
        target: "plan",
        context: "The whole plan",
        quote: "",
        body: note,
        suggestion: null,
        authorKind: "client",
        authorName: name,
        authorId: null,
        needsTeam: true,
      };
      try {
        if (commentFits(await commentStats(owner, plan.id), comment)) await insertCommentWithin(owner, plan.id, comment);
      } catch (err) {
        console.error("Plan review: couldn't save a decision's note as a comment:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      }
    }
    await addPlanEvent(owner, plan.id, { kind: "client", fromStatus: plan.status, toStatus: saved.status, note: note || null, version }, { id: null, email: null, name });
    recordActivity({ id: owner, sessionUserId: null, email: null }, "plans.client_decision", { title: saved.title, version, decision, name }, review.client);
    const page = await reviewPage({ ...review, plan: { ...saved, clientId: plan.clientId } });
    return NextResponse.json({ page }, noStore);
  } catch (err) {
    if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: "This link isn't active." }, { status: 404 });
    console.error("Plan review: couldn't save a decision:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  }
}
