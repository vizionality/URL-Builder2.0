import { NextResponse } from "next/server";
import { attentionCounts, attentionTotal, type Attention } from "@/lib/content";
import { rightsOf } from "@/lib/content-api";
import { ContentSetupError, attentionRows } from "@/lib/content-store";
import { listClients } from "@/lib/clients";
import { getAppUser } from "@/lib/team";

export const maxDuration = 60;

type ClientAttention = Attention & { slug: string; name: string };

// What needs the signed-in person in Content, across the clients they can
// see: drafts waiting for their approval (approvers), and their own drafts
// sent back with changes requested or approved and ready to post. For the
// count on Content in the sidebar. Never on shared links.
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.has("share")) {
    return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  }
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const headers = { "cache-control": "no-store" };
  const none = { total: 0, clients: [] as ClientAttention[] };
  const rights = rightsOf(me);
  if (!rights.canEdit && !rights.canApprove) return NextResponse.json(none, { headers });
  try {
    const clients = await listClients(me.id);
    const counts = attentionCounts(
      await attentionRows(
        me.id,
        clients.map((c) => c.id)
      ),
      { userId: me.sessionUserId, ...rights }
    );
    const list: ClientAttention[] = [];
    for (const c of clients) {
      const a = counts.get(c.id);
      if (a && attentionTotal(a) > 0) list.push({ slug: c.slug, name: c.name, ...a });
    }
    return NextResponse.json({ total: list.reduce((s, c) => s + attentionTotal(c), 0), clients: list }, { headers });
  } catch (err) {
    // Content (or its approval update) isn't set up yet: nothing is waiting.
    if (err instanceof ContentSetupError) return NextResponse.json(none, { headers });
    console.error("Content: couldn't count what needs attention:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load." }, { status: 500 });
  }
}
