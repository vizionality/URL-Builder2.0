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
  isPlatform,
  randomTag,
  utmContentFor,
} from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import {
  DraftTakenError,
  countDrafts,
  deleteDraft,
  draftByUtmContent,
  getDraft,
  getGeneration,
  insertDraft,
  updateDraft,
  type DraftPatch,
} from "@/lib/content-store";

// Saved drafts: save one (POST), edit or approve it (PATCH), delete it
// (DELETE). Analysts and admins, JSON requests only.
export const maxDuration = 60;

// The app's own utm_content format (li_b2b_video_k3x9q).
const UTM_CONTENT_RE = /^[a-z0-9_]{1,100}$/;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

function postText(v: unknown): { ok: true; body: string } | { ok: false; error: string } {
  const body = cleanText(v, MAX_BODY * 2);
  if (!body) return { ok: false, error: "The post can't be empty." };
  if (body.length > MAX_BODY) return { ok: false, error: `Keep the post under ${MAX_BODY.toLocaleString("en-US")} characters.` };
  return { ok: true, body };
}

// Saves a draft: one Claude wrote, with its utm_content (so a link copied
// before saving still counts for it), or a new one. Saving the same draft
// again returns the one already saved.
export async function POST(req: Request) {
  const ctx = await contentContext(req, true);
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (!isPlatform(body.platform)) return bad("Pick LinkedIn or Facebook.");
  const text = postText(body.body);
  if (!text.ok) return bad(text.error);
  const topic = cleanLine(body.topic, MAX_TOPIC);
  const link = checkLink(body.linkUrl);
  if (!link.ok) return bad(link.error);
  const campaign = cleanCampaign(body.campaign) || (link.url ? defaultCampaign(topic || text.body, new Date()) : null);
  const given = typeof body.utmContent === "string" ? body.utmContent : "";
  if (given && !UTM_CONTENT_RE.test(given)) return bad("Invalid draft.");
  const utmContent = given || utmContentFor(body.platform, topic || text.body, randomTag(randomBytes(5)));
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
      me.email || null
    );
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

// Edits a draft (text, platform, topic, link, campaign) and/or approves it or
// takes the approval back. A change to what gets posted takes an approval
// back, unless the same request approves it. With expectedUpdatedAt, a draft
// someone else changed since is left as it is (409, with their version).
export async function PATCH(req: Request) {
  const ctx = await contentContext(req, true);
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const id = typeof body.id === "string" ? body.id : "";
  const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : null;
  try {
    const current = await getDraft(me.id, client.id, id);
    if (!current) return bad("That draft is gone. Someone may have deleted it.", 404);
    const patch: DraftPatch = {};
    if ("platform" in body) {
      if (!isPlatform(body.platform)) return bad("Pick LinkedIn or Facebook.");
      patch.platform = body.platform;
    }
    if ("body" in body) {
      const text = postText(body.body);
      if (!text.ok) return bad(text.error);
      patch.body = text.body;
    }
    if ("topic" in body) patch.topic = cleanLine(body.topic, MAX_TOPIC);
    let linkUrl = current.linkUrl;
    if ("linkUrl" in body) {
      const link = checkLink(body.linkUrl);
      if (!link.ok) return bad(link.error);
      linkUrl = link.url;
      patch.link_url = link.url;
    }
    if ("campaign" in body || "linkUrl" in body) {
      const typed = "campaign" in body ? cleanCampaign(body.campaign) : (current.campaign ?? "");
      patch.utm_campaign = typed || (linkUrl ? defaultCampaign((patch.topic ?? current.topic) || (patch.body ?? current.body), new Date()) : null);
    }

    const contentChanged =
      (patch.platform !== undefined && patch.platform !== current.platform) ||
      (patch.body !== undefined && patch.body !== current.body) ||
      (patch.link_url !== undefined && patch.link_url !== current.linkUrl) ||
      (patch.utm_campaign !== undefined && patch.utm_campaign !== current.campaign);
    const status = body.status === "approved" || body.status === "draft" ? body.status : null;
    if (status === "approved") {
      if (current.status !== "approved" || contentChanged) {
        patch.status = "approved";
        patch.approved_by = me.email || null;
        patch.approved_at = new Date().toISOString();
      }
    } else if (current.status === "approved" && (status === "draft" || contentChanged)) {
      patch.status = "draft";
      patch.approved_by = null;
      patch.approved_at = null;
    }
    if (!Object.keys(patch).length) return NextResponse.json({ draft: current });

    const draft = await updateDraft(me.id, client.id, id, patch, me.email || null, expected);
    if (draft) return NextResponse.json({ draft });
    const latest = await getDraft(me.id, client.id, id);
    if (!latest) return bad("That draft is gone. Someone may have deleted it.", 404);
    return NextResponse.json(
      { error: "Someone changed this draft since you opened it. Their version is shown now. Make your change again.", code: "conflict", draft: latest },
      { status: 409 }
    );
  } catch (err) {
    return contentFailure(err, "save the draft");
  }
}

export async function DELETE(req: Request) {
  const ctx = await contentContext(req, true);
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  try {
    const gone = await deleteDraft(me.id, client.id, typeof body.id === "string" ? body.id : "");
    if (!gone) return bad("That draft is already gone.", 404);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return contentFailure(err, "delete the draft");
  }
}
