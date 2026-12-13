import { forbidUnless, getAppUser } from "@/lib/team";
import { NextRequest, NextResponse } from "next/server";
import { createSharedProject } from "@/lib/shared-projects";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { recordActivity } from "@/lib/activity-store";
import type { BulkRow } from "@/lib/types";

const MAX_ROWS = 500;

export async function POST(req: NextRequest) {
  // Team roles: needs at least analyst.
  const me = await getAppUser();
  const denied = me ? forbidUnless(me, "analyst") : null;
  if (denied) return denied;
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { name, rows } = body ?? {};
  if (!name || typeof name !== "string" || !Array.isArray(rows)) {
    return NextResponse.json(
      { error: "name and rows are required." },
      { status: 400 }
    );
  }
  const user = await getAppUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  // Only persist the expected fields: never trust the client's shape.
  const clean: BulkRow[] = rows.slice(0, MAX_ROWS).map((r) => ({
    id: String(r?.id ?? crypto.randomUUID()),
    baseUrl: String(r?.baseUrl ?? ""),
    source: String(r?.source ?? ""),
    medium: String(r?.medium ?? ""),
    campaign: String(r?.campaign ?? ""),
    // Rows from before UTM Content have none; the shared view reads it back
    // from their link (rowContent).
    ...(typeof r?.content === "string" ? { content: r.content } : {}),
    generatedUrl: String(r?.generatedUrl ?? ""),
  }));

  try {
    const id = await createSharedProject(user.id, name.slice(0, 120), clean);
    // The client whose Bulk Builder it came from (none if the person can't see it).
    const client = await getClientBySlug(user.id, clientParam(req)).catch(() => null);
    recordActivity(user, "sharing.project_shared", { project: name.slice(0, 120), links: clean.length }, client);
    return NextResponse.json({ id });
  } catch (err) {
    console.error("Failed to create shared project:", err);
    return NextResponse.json(
      { error: "Failed to create share link." },
      { status: 500 }
    );
  }
}
