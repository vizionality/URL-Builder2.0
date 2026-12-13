import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  MAX_BODY,
  MAX_DRAFTS_PER_CLIENT,
  MAX_TOPIC,
  VOICE_LIMITS,
  checkLink,
  cleanCampaign,
  cleanLine,
  cleanList,
  cleanText,
  defaultCampaign,
  draftLink,
  isDraftAction,
  isPlatform,
  planChange,
  randomTag,
  taggedLink,
  utmContentFor,
  type DraftAction,
  type DraftEventKind,
  type ReviewFields,
  type SavedDraft,
} from "@/lib/content";
import { contentContext, contentFailure, rightsOf } from "@/lib/content-api";
import {
  DraftTakenError,
  addDraftEvents,
  countDrafts,
  deleteDraft,
  draftByUtmContent,
  getDraft,
  getGeneration,
  insertDraft,
  reviewColumns,
  updateDraft,
  type DraftPatch,
} from "@/lib/content-store";
import { UTM_CONTENT_RE } from "@/lib/utm";

// Saved drafts: save one (POST, optionally sending it for approval or
// approving it at once), edit it and/or take a step (PATCH: send for
// approval, take back, approve, ask for changes, mark as posted, undo
// posted), delete it (DELETE, not while it's posted). Each step is checked
// against the person's rights (lib/content.ts planChange) and recorded in the
// draft's history.
// JSON requests only.
export const maxDuration = 60;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

// Someone changed the draft since it was read: their version comes back.
const conflict = (latest: SavedDraft, error = "Someone changed this draft since you opened it. Their version is shown now.") =>
  NextResponse.json({ error, code: "conflict", draft: latest }, { status: 409 });

function postText(v: unknown): { ok: true; body: string } | { ok: false; error: string } {
  const body = cleanText(v, MAX_BODY * 2);
  if (!body) return { ok: false, error: "The post can't be empty." };
  if (body.length > MAX_BODY) return { ok: false, error: `Keep the post under ${MAX_BODY.toLocaleString("en-US")} characters.` };
  return { ok: true, body };
}

// An action from the request: none, one of the steps, or invalid (undefined).
function actionOf(v: unknown): DraftAction | null | undefined {
  if (v === undefined || v === null || v === "") return null;
  return isDraftAction(v) ? v : undefined;
}

// Saves a draft: one Claude wrote, with its utm_content (so a link copied
// before saving still counts for it), or a new one. Saving the same draft
// again returns the one already saved. `action: "submit"` sends it for
// approval at once, `"approve"` approves it (approvers only).
export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (!isPlatform(body.platform)) return bad("Pick LinkedIn or Facebook.");
  const action = actionOf(body.action);
  if (action === undefined || (action !== null && action !== "submit" && action !== "approve")) return bad("Invalid request.");
  const text = postText(body.body);
  if (!text.ok) return bad(text.error);
  const topic = cleanLine(body.topic, MAX_TOPIC);
  const link = checkLink(body.linkUrl);
  if (!link.ok) return bad(link.error);
  const campaign = cleanCampaign(body.campaign) || (link.url ? defaultCampaign(topic || text.body, new Date()) : null);
  const given = typeof body.utmContent === "string" ? body.utmContent : "";
  if (given && !UTM_CONTENT_RE.test(given)) return bad("Invalid draft.");
  const utmContent = given || utmContentFor(body.platform, topic || text.body, randomTag(randomBytes(5)));
  const by = { email: me.email || null, id: me.sessionUserId };

  const events: { kind: DraftEventKind; note: string | null }[] = [{ kind: "saved", note: null }];
  let review: ReviewFields | null = null;
  if (action) {
    const plan = planChange({
      current: { status: "draft", submittedById: null },
      rights: rightsOf(me),
      edited: false,
      contentChanged: false,
      next: { body: text.body, platform: body.platform, link: taggedLink({ linkUrl: link.url, platform: body.platform, campaign, utmContent }) },
      action,
      note: body.note,
      by,
      now: new Date(),
    });
    if (!plan.ok) return bad(plan.error, plan.status);
    review = plan.fields;
    events.push(...plan.events);
  }

  try {
    if (given) {
      const existing = await draftByUtmContent(me.id, client.id, given);
      if (existing) return NextResponse.json({ draft: existing, existing: true });
    }
    if ((await countDrafts(me.id, client.id)) >= MAX_DRAFTS_PER_CLIENT) {
      return bad(`A client can have up to ${MAX_DRAFTS_PER_CLIENT} saved drafts. Delete some first.`);
    }
    const generation = typeof body.generationId === "string" ? await getGeneration(me.id, client.id, body.generationId) : null;
    const draft = await insertDraft(
      me.id,
      client.id,
      {
        generation_id: generation?.id ?? null,
        platform: body.platform,
        topic,
        angle: cleanLine(body.angle, 80),
        body: text.body,
        pillars: cleanList(body.pillars, VOICE_LIMITS.pillars, VOICE_LIMITS.pillarChars),
        link_url: link.url,
        utm_campaign: campaign,
        utm_content: utmContent,
      },
      by.email,
      review
    );
    await addDraftEvents(me.id, client.id, draft.id, events, by);
    return NextResponse.json({ draft });
  } catch (err) {
    // Saved at the same moment from another tab.
    if (err instanceof DraftTakenError && given) {
      const existing = await draftByUtmContent(me.id, client.id, given).catch(() => null);
      if (existing) return NextResponse.json({ draft: existing, existing: true });
    }
    return contentFailure(err, "save the draft");
  }
}

// Edits a draft (text, platform, topic, link, campaign; analysts and admins)
// and/or takes one step (`action`, with `note`, or `postUrl` and `postedAt`
// to mark it as posted). A change to what gets posted takes an approval back.
// Steps need expectedUpdatedAt: a draft someone changed since it was read is
// left as it is (409, with their version), so an approval is always of the
// version the approver saw.
export async function PATCH(req: Request) {
  const ctx = await contentContext(req, "review");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const id = typeof body.id === "string" ? body.id : "";
  const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : null;
  const action = actionOf(body.action);
  if (action === undefined || (action && !expected)) return bad("Invalid request.");
  try {
    const current = await getDraft(me.id, client.id, id);
    if (!current) return bad("That draft is gone. Someone may have deleted it.", 404);
    if (expected && expected !== current.updatedAt) return conflict(current);

    const patch: DraftPatch = {};
    if ("platform" in body) {
      if (!isPlatform(body.platform)) return bad("Pick LinkedIn or Facebook.");
      if (body.platform !== current.platform) patch.platform = body.platform;
    }
    if ("body" in body) {
      const text = postText(body.body);
      if (!text.ok) return bad(text.error);
      if (text.body !== current.body) patch.body = text.body;
    }
    if ("topic" in body) {
      const topic = cleanLine(body.topic, MAX_TOPIC);
      if (topic !== current.topic) patch.topic = topic;
    }
    let linkUrl = current.linkUrl;
    if ("linkUrl" in body) {
      const link = checkLink(body.linkUrl);
      if (!link.ok) return bad(link.error);
      linkUrl = link.url;
      if (link.url !== current.linkUrl) patch.link_url = link.url;
    }
    if ("campaign" in body || "linkUrl" in body) {
      const typed = "campaign" in body ? cleanCampaign(body.campaign) : (current.campaign ?? "");
      const campaign = typed || (linkUrl ? defaultCampaign((patch.topic ?? current.topic) || (patch.body ?? current.body), new Date()) : null);
      if (campaign !== current.campaign) patch.utm_campaign = campaign;
    }
    const contentChanged = ["platform", "body", "link_url", "utm_campaign"].some((k) => k in patch);
    const platform = patch.platform ?? current.platform;
    const plan = planChange({
      current,
      rights: rightsOf(me),
      edited: Object.keys(patch).length > 0,
      contentChanged,
      next: {
        body: patch.body ?? current.body,
        platform,
        link: draftLink({ linkUrl, platform, campaign: "utm_campaign" in patch ? (patch.utm_campaign ?? null) : current.campaign, utmContent: current.utmContent }),
      },
      action,
      note: body.note,
      postUrl: body.postUrl,
      postedAt: body.postedAt,
      by: { email: me.email || null, id: me.sessionUserId },
      now: new Date(),
    });
    if (!plan.ok) return plan.status === 409 ? conflict(current, plan.error) : bad(plan.error, plan.status);

    const full: DraftPatch = { ...patch, ...(plan.fields ? reviewColumns(plan.fields) : {}) };
    if (!Object.keys(full).length) return NextResponse.json({ draft: current });
    // Only onto the version this was checked against.
    const draft = await updateDraft(me.id, client.id, id, full, me.email || null, current.updatedAt);
    if (!draft) {
      const latest = await getDraft(me.id, client.id, id);
      if (!latest) return bad("That draft is gone. Someone may have deleted it.", 404);
      return conflict(latest);
    }
    await addDraftEvents(me.id, client.id, draft.id, plan.events, { email: me.email || null, id: me.sessionUserId });
    return NextResponse.json({ draft });
  } catch (err) {
    return contentFailure(err, "save the draft");
  }
}

// Deletes a draft. A posted one stays until someone undoes posted: its tagged
// link is in the Bulk Builder's Social posts and its results come from GA4
// (409, with the draft as it is now).
export async function DELETE(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const id = typeof body.id === "string" ? body.id : "";
  try {
    if (await deleteDraft(me.id, client.id, id)) return NextResponse.json({ ok: true });
    const current = await getDraft(me.id, client.id, id);
    if (!current) return bad("That draft is already gone.", 404);
    // Posted when the delete ran (someone may have undone it since).
    const posted = current.status === "posted";
    return NextResponse.json(
      {
        error: posted ? "It's marked as posted. Undo posted to delete it." : "It changed just now. Try again.",
        code: posted ? "posted" : "changed",
        draft: current,
      },
      { status: 409 }
    );
  } catch (err) {
    return contentFailure(err, "delete the draft");
  }
}
