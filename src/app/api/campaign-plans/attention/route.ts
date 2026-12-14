import { NextResponse } from "next/server";
import { listClients } from "@/lib/clients";
import { atLeast } from "@/lib/roles";
import { getAppUser } from "@/lib/team";
import { planAttentionKind, planAttentionTotal, type PlanAttention } from "@/lib/campaign-plan-review";
import { CampaignPlansSetupError, sentPlans } from "@/lib/campaign-plan-store";
import { openCommentCounts } from "@/lib/campaign-plan-review-store";

export const maxDuration = 60;

type ClientPlanAttention = PlanAttention & { slug: string; name: string };

// What needs the signed-in person in Campaign Plans, across the clients they
// can see: the plans they sent that the client asked changes to or approved
// (to set up and mark Live), and the comment threads on them the client wrote
// last. Analysts and admins, who send plans. For the count on Campaign Plans
// in the sidebar and the plans page's Needs you bar. Never on shared links.
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.has("share")) {
    return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  }
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const headers = { "cache-control": "no-store" };
  const none = { total: 0, clients: [] as ClientPlanAttention[] };
  if (!atLeast(me.role, "analyst")) return NextResponse.json(none, { headers });
  try {
    const clients = await listClients(me.id);
    const visible = new Set(clients.map((c) => c.id));
    const plans = (await sentPlans(me.id, me.sessionUserId)).filter((p) => visible.has(p.clientId));
    const comments = await openCommentCounts(
      me.id,
      plans.map((p) => p.id)
    );
    const perClient = new Map<string, PlanAttention>();
    for (const p of plans) {
      const a = perClient.get(p.clientId) ?? { changes: 0, approved: 0, comments: 0 };
      const kind = planAttentionKind(p);
      if (kind) a[kind] += 1;
      a.comments += comments.get(p.id)?.needsTeam ?? 0;
      perClient.set(p.clientId, a);
    }
    const list: ClientPlanAttention[] = [];
    for (const c of clients) {
      const a = perClient.get(c.id);
      if (a && planAttentionTotal(a) > 0) list.push({ slug: c.slug, name: c.name, ...a });
    }
    return NextResponse.json({ total: list.reduce((s, c) => s + planAttentionTotal(c), 0), clients: list }, { headers });
  } catch (err) {
    // Campaign plans (or their review) aren't set up yet: nothing is waiting.
    if (err instanceof CampaignPlansSetupError) return NextResponse.json(none, { headers });
    console.error("Campaign plans: couldn't count what needs attention:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load." }, { status: 500 });
  }
}
