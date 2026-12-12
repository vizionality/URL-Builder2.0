import { NextResponse } from "next/server";
import { atLeast } from "@/lib/roles";
import { aiMonthUsage } from "@/lib/ai-budget";
import { EMPTY_VOICE } from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import { ContentSetupError, generationOf, getVoice, latestGeneration, listDrafts } from "@/lib/content-store";

export const maxDuration = 60;

// How long the person's last drafts from Claude stay on the page.
const LATEST_HOURS = 24;

// Everything the Content page shows for a client: its brand voice, the saved
// drafts with their approval state and the person's latest drafts from Claude
// (no AI call here), what the person may do (edit, approve), plus this
// month's AI spend for admins.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const canEdit = atLeast(me.role, "analyst");
  const isAdmin = atLeast(me.role, "admin");
  const base = {
    client: { name: client.name, domain: client.domain },
    canEdit,
    canApprove: me.canApproveContent,
    isAdmin,
    // Whose drafts come back to them (changes requested, ready to post).
    userId: me.sessionUserId,
  };
  try {
    const since = new Date(Date.now() - LATEST_HOURS * 3600_000).toISOString();
    const [voice, drafts, latest, usage] = await Promise.all([
      getVoice(me.id, client.id),
      listDrafts(me.id, client.id),
      canEdit ? latestGeneration(me.id, client.id, me.sessionUserId, since) : Promise.resolve(null),
      isAdmin ? aiMonthUsage(me.id).catch(() => null) : Promise.resolve(null),
    ]);
    return NextResponse.json(
      {
        state: "ok",
        ...base,
        voice: voice ?? { ...EMPTY_VOICE, updatedBy: null, updatedAt: null },
        drafts,
        latest: latest ? generationOf(latest) : null,
        configured: Boolean(process.env.ANTHROPIC_API_KEY),
        usage,
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof ContentSetupError) return NextResponse.json({ state: "setup", ...base, error: err.message });
    return contentFailure(err, "load Content");
  }
}
