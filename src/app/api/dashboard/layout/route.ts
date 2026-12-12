import { forbidUnless, getAppUser } from "@/lib/team";
import { requestUser } from "@/lib/portal";
import { NextRequest, NextResponse } from "next/server";
import { getClientBySlug } from "@/lib/clients";
import { atLeast } from "@/lib/roles";
import { getLayout, recordVersion, resetLayout, saveLayout } from "@/lib/dashboard-layout-store";
import { DEFAULT_LAYOUT, sanitizeLayout } from "@/lib/dashboard-widgets";

// The account and the layout's key, per client ("client:<slug>"; the client
// must be one the person can see). "?page=ai" (AI Overview) keeps its own
// (":ai"). `legacyKey` is the per-property key from before clients, read
// when a client has no layout yet.
async function owner(req: NextRequest) {
  // GET also serves read-only client portal links; saving needs a session.
  const { user, clientSlug } = await requestUser(req, { allowShare: req.method === "GET" });
  if (!user) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const client = clientSlug ? await getClientBySlug(user.id, clientSlug).catch(() => null) : null;
  if (!client?.property_id) {
    return { error: NextResponse.json({ error: "No GA4 property selected." }, { status: 400 }) };
  }
  const suffix = req.nextUrl.searchParams.get("page") === "ai" ? ":ai" : "";
  return {
    userId: user.id,
    propertyId: `client:${client.slug}${suffix}`,
    legacyKey: `${client.property_id}${suffix}`,
    locked: Boolean(client.layout_locked),
  };
}

// Locked client dashboards change only by an admin (or the owner).
async function lockedFor(o: { locked: boolean }): Promise<NextResponse | null> {
  if (!o.locked) return null;
  const me = await getAppUser();
  if (me && atLeast(me.role, "admin")) return null;
  return NextResponse.json({ error: "This dashboard is locked. Ask an admin to unlock it.", code: "locked" }, { status: 403 });
}

export async function GET(req: NextRequest) {
  const o = await owner(req);
  if ("error" in o) return o.error;
  try {
    const saved =
      (await getLayout(o.userId, o.propertyId)) ??
      (o.legacyKey !== o.propertyId ? await getLayout(o.userId, o.legacyKey) : null);
    const widgets = saved ? sanitizeLayout(saved) : DEFAULT_LAYOUT;
    return NextResponse.json({ widgets, customized: saved != null, locked: o.locked });
  } catch (err) {
    // No table yet (migration not run): nothing is saved, so the default is
    // the layout. Any other failure is an error, so the page doesn't take the
    // default for the saved layout and save over it.
    if (isMissingTable(err)) {
      return NextResponse.json({ widgets: DEFAULT_LAYOUT, customized: false, saveUnavailable: true });
    }
    console.error("dashboard layout: load failed:", err);
    return NextResponse.json({ error: "Couldn't load the saved layout." }, { status: 503 });
  }
}

function isMissingTable(err: unknown): boolean {
  const code = err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
  return code === "42P01" || code === "PGRST205";
}

export async function PUT(req: NextRequest) {
  // Team roles: needs at least analyst.
  const me = await getAppUser();
  const denied = me ? forbidUnless(me, "analyst") : null;
  if (denied) return denied;
  const o = await owner(req);
  if ("error" in o) return o.error;
  const isLocked = await lockedFor(o);
  if (isLocked) return isLocked;
  let body: { widgets?: unknown; restore?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }
  const widgets = sanitizeLayout(body.widgets);
  try {
    const previous =
      (await getLayout(o.userId, o.propertyId)) ??
      (o.legacyKey !== o.propertyId ? await getLayout(o.userId, o.legacyKey) : null) ??
      DEFAULT_LAYOUT;
    await saveLayout(o.userId, o.propertyId, widgets);
    // Version history is best-effort: a failure (e.g. its migration not run
    // yet) never blocks saving the layout itself.
    try {
      await recordVersion(o.userId, o.propertyId, widgets, sanitizeLayout(previous), {
        forceNew: body.restore === true,
        editedBy: me?.email || null,
      });
    } catch (err) {
      console.error("dashboard layout: version history failed:", err);
    }
    return NextResponse.json({ widgets, customized: true });
  } catch (err) {
    console.error("dashboard layout: save failed:", err);
    return NextResponse.json({ error: "Couldn't save your layout." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  // Team roles: needs at least analyst.
  const me = await getAppUser();
  const denied = me ? forbidUnless(me, "analyst") : null;
  if (denied) return denied;
  const o = await owner(req);
  if ("error" in o) return o.error;
  const isLocked = await lockedFor(o);
  if (isLocked) return isLocked;
  try {
    await resetLayout(o.userId, o.propertyId);
    return NextResponse.json({ widgets: DEFAULT_LAYOUT, customized: false });
  } catch (err) {
    console.error("dashboard layout: reset failed:", err);
    return NextResponse.json({ error: "Couldn't reset your layout." }, { status: 500 });
  }
}
