import { NextResponse } from "next/server";
import { EMPTY_VOICE, VOICE_LIMITS, cleanText, cleanVoice } from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import { getVoice, saveFacts, saveVoice, type VoiceVersion } from "@/lib/content-store";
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

// The version a save read (`expectedUpdatedAt`): the voice's updatedAt, null
// when the client had none yet, or left out by a page loaded before saves
// sent it.
function versionOf(body: Record<string, unknown>): VoiceVersion | "invalid" {
  const v = body.expectedUpdatedAt;
  if (v === undefined || v === null) return v;
  return typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : "invalid";
}

// Someone saved since the version read: 409 with the voice as it is now.
async function changedSince(ownerId: string, clientId: string, what: string): Promise<NextResponse> {
  const voice = (await getVoice(ownerId, clientId)) ?? { ...EMPTY_VOICE, updatedBy: null, updatedAt: null };
  return NextResponse.json({ error: `Someone else saved ${what} since you opened it.`, code: "conflict", voice }, { status: 409 });
}

// Saves a client's brand voice (analysts and admins, JSON only): { voice,
// expectedUpdatedAt }. The facts only when the voice carries them (the editor
// sends them when they changed), so this never puts back facts saved
// meanwhile from Campaign Plans.
export async function PUT(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const expected = versionOf(body);
  if (expected === "invalid") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const raw = body.voice;
  const withFacts = Boolean(raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).facts === "string");
  try {
    const voice = await saveVoice(me.id, client.id, cleanVoice(raw), me.email || null, { expected, withFacts });
    if (!voice) return await changedSince(me.id, client.id, "the brand voice");
    recordActivity(me, "content.voice_saved", {}, client);
    return NextResponse.json({ voice });
  } catch (err) {
    return contentFailure(err, "save the brand voice");
  }
}

// Saves only the facts about the business, keeping the rest of the voice
// (analysts and admins, JSON only): { facts, expectedUpdatedAt }.
export async function PATCH(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const expected = versionOf(body);
  if (typeof body.facts !== "string" || expected === "invalid") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const facts = cleanText(body.facts, VOICE_LIMITS.facts + 1);
  if (facts.length > VOICE_LIMITS.facts) {
    return NextResponse.json({ error: `Keep the facts under ${VOICE_LIMITS.facts.toLocaleString("en-US")} characters.` }, { status: 400 });
  }
  try {
    const voice = await saveFacts(me.id, client.id, facts, me.email || null, expected);
    if (!voice) return await changedSince(me.id, client.id, "the facts about the business");
    recordActivity(me, "content.facts_saved", {}, client);
    return NextResponse.json({ voice });
  } catch (err) {
    return contentFailure(err, "save the facts");
  }
}
