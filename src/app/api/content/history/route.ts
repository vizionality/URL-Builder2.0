import { NextResponse } from "next/server";
import { contentContext, contentFailure } from "@/lib/content-api";
import { getDraft, listDraftEvents } from "@/lib/content-store";

export const maxDuration = 60;

// One draft's history: who saved, edited, sent, approved, sent back or posted
// it, when, and their notes. Any team member who can see the client.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  try {
    const draft = await getDraft(me.id, client.id, id);
    if (!draft) return NextResponse.json({ error: "That draft is gone. Someone may have deleted it." }, { status: 404 });
    const events = await listDraftEvents(me.id, client.id, draft.id);
    return NextResponse.json({ events }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return contentFailure(err, "load the draft's history");
  }
}
