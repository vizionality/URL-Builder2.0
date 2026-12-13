import { NextResponse } from "next/server";
import { EMPTY_VOICE, VOICE_LIMITS, cleanText, cleanVoice } from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import { getVoice, saveFacts, saveVoice } from "@/lib/content-store";
import { recordActivity } from "@/lib/activity-store";

export const maxDuration = 60;

// A client's brand voice and the facts about its business (any team member
// who can see the client; Campaign Plans read it here).
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  try {
    const voice = await getVoice(me.id, client.id);
    return NextResponse.json({ voice: voice ?? { ...EMPTY_VOICE, updatedBy: null, updatedAt: null } });
  } catch (err) {
    return contentFailure(err, "load the brand voice");
  }
}

// Saves a client's brand voice (analysts and admins, JSON only).
export async function PUT(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  try {
    const voice = await saveVoice(me.id, client.id, cleanVoice(body.voice), me.email || null);
    recordActivity(me, "content.voice_saved", {}, client);
    return NextResponse.json({ voice });
  } catch (err) {
    return contentFailure(err, "save the brand voice");
  }
}

// Saves only the facts about the business, keeping the rest of the voice
// (analysts and admins, JSON only): { facts }.
export async function PATCH(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.facts !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const facts = cleanText(body.facts, VOICE_LIMITS.facts + 1);
  if (facts.length > VOICE_LIMITS.facts) {
    return NextResponse.json({ error: `Keep the facts under ${VOICE_LIMITS.facts.toLocaleString("en-US")} characters.` }, { status: 400 });
  }
  try {
    const voice = await saveFacts(me.id, client.id, facts, me.email || null);
    recordActivity(me, "content.facts_saved", {}, client);
    return NextResponse.json({ voice });
  } catch (err) {
    return contentFailure(err, "save the facts");
  }
}
