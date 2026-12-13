import { NextResponse } from "next/server";
import { cleanVoice } from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import { saveVoice } from "@/lib/content-store";
import { recordActivity } from "@/lib/activity-store";

export const maxDuration = 60;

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
