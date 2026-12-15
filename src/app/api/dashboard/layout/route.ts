import { mainResultOf } from "@/lib/main-result";
import { profileOf } from "@/lib/onboarding";
import { forbidUnless, getAppUser } from "@/lib/team";
import { requestUser } from "@/lib/portal";
import { NextRequest, NextResponse } from "next/server";
import { getClientBySlug } from "@/lib/clients";
import { atLeast } from "@/lib/roles";
import { deleteLayoutAndHistory, getLayout, recordVersion, resetLayout, saveLayout } from "@/lib/dashboard-layout-store";
import { sanitizeLayout } from "@/lib/dashboard-widgets";
import {
  defaultLayoutFor,
  findPage,
  layoutKey,
  legacyLayoutKey,
  parseLayoutPage,
  type LayoutPage,
} from "@/lib/dashboard-pages";
import { readClientData } from "@/lib/client-data-store";

// The account and the layout's key, per client ("client:<slug>"; the client
// must be one the person can see). "?page=ai" (AI Overview) keeps its own
// (":ai"), and so does each custom page ("?page=p:<id>", ":p:<id>").
// `legacyKey` is the per-property key from before clients, read when a client
// has no layout yet.
async function owner(req: NextRequest) {
  // GET also serves read-only client portal links; saving needs a session.
  const { user, clientSlug, viaShare } = await requestUser(req, { allowShare: req.method === "GET" });
  if (!user) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const page = parseLayoutPage(req.nextUrl.searchParams.get("page"));
  // Share links show only the Google Analytics page.
  if (!page || (viaShare && page.kind !== "main")) {
    return { error: NextResponse.json({ error: "Unknown dashboard page." }, { status: 400 }) };
  }
  const client = clientSlug ? await getClientBySlug(user.id, clientSlug).catch(() => null) : null;
  if (!client?.property_id) {
    return { error: NextResponse.json({ error: "No GA4 property selected." }, { status: 400 }) };
  }
  const propertyId = layoutKey(client.slug, page);
  return {
    userId: user.id,
    slug: client.slug,
    page,
    propertyId,
    legacyKey: legacyLayoutKey(client.property_id, page) ?? propertyId,
    // The client's main result (Onboarding page) picks the default.
    defaultLayout: defaultLayoutFor(page, mainResultOf(profileOf(client), client.donation_event).kind),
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

// A custom page as the client's saved page list has it (null: not there).
async function savedPage(o: { userId: string; slug: string; page: LayoutPage }) {
  if (o.page.kind !== "custom") return null;
  return findPage(await readClientData(o.userId, o.slug, "dashboardPages"), o.page.id);
}

export async function GET(req: NextRequest) {
  const o = await owner(req);
  if ("error" in o) return o.error;
  // A custom page's name as saved, so a browser that hasn't got the page list
  // yet can still show it (null: the page isn't in the list). Left out when
  // the list couldn't be read.
  let page: { name: string } | null | undefined;
  if (o.page.kind === "custom") {
    try {
      const p = await savedPage(o);
      page = p ? { name: p.name } : null;
    } catch (err) {
      console.error("dashboard layout: page list read failed:", err);
    }
  }
  try {
    const saved =
      (await getLayout(o.userId, o.propertyId)) ??
      (o.legacyKey !== o.propertyId ? await getLayout(o.userId, o.legacyKey) : null);
    const widgets = saved ? sanitizeLayout(saved) : o.defaultLayout;
    return NextResponse.json({
      widgets,
      customized: saved != null,
      locked: o.locked,
      defaultLayout: o.defaultLayout,
      ...(page !== undefined && { page }),
    });
  } catch (err) {
    // No table yet (migration not run): nothing is saved, so the default is
    // the layout. Any other failure is an error, so the page doesn't take the
    // default for the saved layout and save over it.
    if (isMissingTable(err)) {
      return NextResponse.json({
        widgets: o.defaultLayout,
        customized: false,
        saveUnavailable: true,
        defaultLayout: o.defaultLayout,
        ...(page !== undefined && { page }),
      });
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
    // A custom page's layout saves only while the page is in the client's
    // list, so a deleted page doesn't come back as a stray layout.
    if (o.page.kind === "custom" && !(await savedPage(o))) {
      return NextResponse.json({ error: "This page isn't saved yet, or it was deleted.", code: "no_page" }, { status: 404 });
    }
    const previous =
      (await getLayout(o.userId, o.propertyId)) ??
      (o.legacyKey !== o.propertyId ? await getLayout(o.userId, o.legacyKey) : null) ??
      o.defaultLayout;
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

// Back to the default layout. For a custom page (called when it's deleted)
// its version history goes too.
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
    if (o.page.kind === "custom") await deleteLayoutAndHistory(o.userId, o.propertyId);
    else await resetLayout(o.userId, o.propertyId);
    return NextResponse.json({ widgets: o.defaultLayout, customized: false });
  } catch (err) {
    console.error("dashboard layout: reset failed:", err);
    return NextResponse.json({ error: "Couldn't reset your layout." }, { status: 500 });
  }
}
