import { NextResponse } from "next/server";
import { contentLinks } from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import { ContentSetupError, draftLinks } from "@/lib/content-store";

// The client's posts marked as posted in Content, with the tagged links that
// went out (the Bulk Builder's Social posts project, Campaign Performance), and
// every draft's utm_content with its link (the Bulk Builder warns when a row
// reuses one). Any team member who can see the client, never shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const headers = { "cache-control": "no-store" };
  try {
    return NextResponse.json({ state: "ok", ...contentLinks(await draftLinks(me.id, client.id)) }, { headers });
  } catch (err) {
    // Content isn't set up yet: no posts.
    if (err instanceof ContentSetupError) return NextResponse.json({ state: "setup", posts: [], contents: [] }, { headers });
    return contentFailure(err, "load the posts from Content");
  }
}
