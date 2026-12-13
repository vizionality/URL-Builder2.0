import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { listClients } from "@/lib/clients";
import { isSlug } from "@/lib/client-slug";
import { parseActivityQuery, toActivityEntry } from "@/lib/activity";
import { ActivitySetupError, activityPeople, listActivity } from "@/lib/activity-store";

const noStore = { headers: { "cache-control": "no-store" } };

// The account's activity log, newest first: `client` (or `account=1` for the
// team and Google logins), `group`, `person`, `q`, a page of `limit` before
// the entry id `before`; `people=1` adds the people and clients to filter by.
// Admins and the owner. An admin limited to some clients sees their entries
// and the account's own. Not on shared links.
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.has("share")) return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  const query = parseActivityQuery(req.nextUrl.searchParams);
  try {
    // Only the clients this person can see (none if the lookup fails).
    const clients = await listClients(me.id);
    if (query.client && !clients.some((c) => c.slug === query.client)) {
      return NextResponse.json({ error: "Unknown client." }, { status: 404 });
    }
    const scope = { visible: me.clients === null ? null : clients.map((c) => c.slug).filter(isSlug) };
    const withLists = req.nextUrl.searchParams.get("people") === "1";
    const [page, people] = await Promise.all([listActivity(me.id, scope, query), withLists ? activityPeople(me.id, scope) : null]);
    const names = new Map(clients.map((c) => [c.slug, c.name]));
    return NextResponse.json(
      {
        entries: page.rows.map((r) => toActivityEntry(r, names)),
        nextBefore: page.nextBefore,
        ...(people ? { people, clients: clients.map((c) => ({ slug: c.slug, name: c.name })) } : {}),
      },
      noStore
    );
  } catch (err) {
    if (err instanceof ActivitySetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
    console.error("activity: couldn't load:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the activity. Try again." }, { status: 500 });
  }
}
