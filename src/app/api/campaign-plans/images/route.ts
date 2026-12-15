import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { CampaignPlansSetupError, getPlan } from "@/lib/campaign-plan-store";
import { pickRefs } from "@/lib/campaign-plan-images";
import { pickViews } from "@/lib/plan-image-files";

// The images picked for a plan's ad groups, to show them: by ref, an upload's
// thumbnail signed for an hour or a Google Ads image's URL. Any team member
// who can see the client; not on shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const noStore = { headers: { "cache-control": "no-store" } };
  try {
    const rec = await getPlan(me.id, client.id, new URL(req.url).searchParams.get("id") ?? "");
    if (!rec) return NextResponse.json({ error: "This plan was deleted, or it isn't this client's.", code: "deleted" }, { status: 404 });
    return NextResponse.json({ images: await pickViews(me.id, client.id, pickRefs(rec.plan)) }, noStore);
  } catch (err) {
    if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
    console.error("Campaign plans: couldn't read the picked images:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the picked images. Try again." }, { status: 500 });
  }
}
