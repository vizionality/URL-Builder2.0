import { forbidUnless, getAppUser } from "@/lib/team";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { hashPassword, listActiveShares, newToken } from "@/lib/portal";
import { recordActivity } from "@/lib/activity-store";

// A client's read-only portal links: list, create (optional password), revoke.
// Analysts and up only, listing too: a link shows the client's dashboards to
// anyone who has it, so a viewer could pass one on.
async function owner(req: NextRequest) {
  const user = await getAppUser();
  if (!user) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(user, "analyst");
  if (denied) return { error: denied };
  const client = await getClientBySlug(user.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Unknown client." }, { status: 404 }) };
  return { userId: user.id, slug: client.slug, user, client };
}

export async function GET(req: NextRequest) {
  const o = await owner(req);
  if ("error" in o) return o.error;
  try {
    return NextResponse.json({ shares: await listActiveShares(o.userId, o.slug) });
  } catch (error) {
    console.error("shares: list failed:", error);
    return NextResponse.json({ error: "Couldn't load links. Has the latest migration been run?" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const o = await owner(req);
  if ("error" in o) return o.error;
  const body = await req.json().catch(() => ({}));
  const password = typeof body.password === "string" ? body.password : "";
  if (password && password.length < 6) {
    return NextResponse.json({ error: "Use at least 6 characters for the password." }, { status: 400 });
  }
  const { data, error } = await createAdminClient()
    .from("client_shares")
    .insert({ user_id: o.userId, client_slug: o.slug, token: newToken(), password_hash: password ? hashPassword(password) : null })
    .select("id, token")
    .single();
  if (error) {
    console.error("shares: create failed:", error);
    return NextResponse.json({ error: "Couldn't create the link." }, { status: 500 });
  }
  recordActivity(o.user, "sharing.portal_link_created", { protected: Boolean(password) }, o.client);
  return NextResponse.json({ share: data });
}

export async function DELETE(req: NextRequest) {
  const o = await owner(req);
  if ("error" in o) return o.error;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  // Only a link that's still on: one revoked before keeps its time.
  const { data: revoked, error } = await createAdminClient()
    .from("client_shares")
    .update({ revoked_at: new Date().toISOString() })
    .eq("user_id", o.userId)
    .eq("client_slug", o.slug)
    .eq("id", id)
    .is("revoked_at", null)
    .select("created_at");
  if (error) return NextResponse.json({ error: "Couldn't revoke the link." }, { status: 500 });
  const link = (revoked ?? [])[0] as { created_at: string | null } | undefined;
  if (link) recordActivity(o.user, "sharing.portal_link_revoked", { createdAt: link.created_at ?? null }, o.client);
  return NextResponse.json({ ok: true });
}
