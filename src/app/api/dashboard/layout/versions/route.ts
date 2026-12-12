import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { listVersions } from "@/lib/dashboard-layout-store";
import { sanitizeLayout } from "@/lib/dashboard-widgets";

// The saved layout versions of the client in the URL, newest first.
// Restoring is done by saving a version's widgets through
// PUT /api/dashboard/layout with restore: true.
export async function GET(req: NextRequest) {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const slug = clientParam(req);
  const client = slug ? await getClientBySlug(user.id, slug).catch(() => null) : null;
  if (!client?.property_id) return NextResponse.json({ error: "No GA4 property selected." }, { status: 400 });

  try {
    // Same key as the layout.
    const suffix = req.nextUrl.searchParams.get("page") === "ai" ? ":ai" : "";
    const versions = await listVersions(user.id, `client:${client.slug}${suffix}`);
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
