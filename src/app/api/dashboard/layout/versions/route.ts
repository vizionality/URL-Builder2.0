import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { listVersions } from "@/lib/dashboard-layout-store";
import { sanitizeLayout } from "@/lib/dashboard-widgets";
import { layoutKey, parseLayoutPage } from "@/lib/dashboard-pages";

// The saved layout versions of the client in the URL, newest first.
// Restoring is done by saving a version's widgets through
// PUT /api/dashboard/layout with restore: true.
export async function GET(req: NextRequest) {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  // Same page and key as the layout (?page=ai, ?page=p:<id>).
  const page = parseLayoutPage(req.nextUrl.searchParams.get("page"));
  if (!page) return NextResponse.json({ error: "Unknown dashboard page." }, { status: 400 });
  const slug = clientParam(req);
  const client = slug ? await getClientBySlug(user.id, slug).catch(() => null) : null;
  if (!client?.property_id) return NextResponse.json({ error: "No GA4 property selected." }, { status: 400 });

  try {
    const versions = await listVersions(user.id, layoutKey(client.slug, page));
    return NextResponse.json({
      versions: versions.map((v) => ({
        id: v.id,
        widgets: sanitizeLayout(v.widgets),
        createdAt: v.created_at,
        updatedAt: v.updated_at,
        editedBy: v.edited_by ?? null,
      })),
    });
  } catch (err) {
    // Most likely the version-history migration hasn't been run yet.
    console.error("dashboard layout versions: list failed:", err);
    return NextResponse.json({ versions: [], unavailable: true });
  }
}
