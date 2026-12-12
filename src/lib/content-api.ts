// Shared by the Content routes: who is asking, for which client, and how a
// failure reads. Server-only.
import { NextResponse } from "next/server";
import { clientParam, getClientBySlug, type ClientRecord } from "@/lib/clients";
import { ContentSetupError } from "@/lib/content-store";
import type { ReviewRights } from "@/lib/content";
import { atLeast } from "@/lib/roles";
import { forbidUnless, getAppUser, type AppUser } from "@/lib/team";

export type ContentContext = { me: AppUser; client: ClientRecord; body: Record<string, unknown> };

// read: any team member who can see the client. write: analysts and admins.
// review: anyone who can see the client, for routes that check each step's
// rights themselves (approvers can be viewers). write and review take a JSON
// body only: a form or plain request from another site can't send that type
// without the browser asking first, which these routes never allow. Never on
// shared links.
export type ContentAccess = "read" | "write" | "review";

export async function contentContext(req: Request, access: ContentAccess): Promise<ContentContext | { error: NextResponse }> {
  const json = access !== "read";
  if (json && !/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) {
    return { error: NextResponse.json({ error: "Invalid request." }, { status: 415 }) };
  }
  if (new URL(req.url).searchParams.has("share")) {
    return { error: NextResponse.json({ error: "Not available on shared links." }, { status: 403 }) };
  }
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  if (access === "write") {
    const denied = forbidUnless(me, "analyst");
    if (denied) return { error: denied };
  }
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  if (!json) return { me, client, body: {} };
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: NextResponse.json({ error: "Invalid request." }, { status: 400 }) };
  }
  return { me, client, body: body as Record<string, unknown> };
}

// Edit: analysts and admins. Approve: the owner, admins, and anyone an admin
// turned "Can approve content" on for.
export function rightsOf(me: AppUser): ReviewRights {
  return { canEdit: atLeast(me.role, "analyst"), canApprove: me.canApproveContent };
}

export function contentFailure(err: unknown, what: string): NextResponse {
  if (err instanceof ContentSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Content: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}
