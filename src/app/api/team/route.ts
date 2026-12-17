import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { forbidUnless, getAppUser } from "@/lib/team";
import { getPlan } from "@/lib/google-accounts";
import { canHaveTeam } from "@/lib/plans";
import { listClients } from "@/lib/clients";
import { coversClients, parseMemberRole, type MemberRole } from "@/lib/roles";
import { sameClients, type ActivityDetails } from "@/lib/activity";
import { recordActivity } from "@/lib/activity-store";

// Team members of the account (admins and the owner): list, invite, change
// role, clients or whether they can approve Content drafts, remove. Invites
// are links to copy (no email is sent).
async function admin() {
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(me, "admin");
  if (denied) return { error: denied };
  return { me };
}

// can_approve_content arrives with the Content approval migration.
const APPROVAL_MIGRATION_MISSING = "Run supabase/migrations/20261012_content_approval.sql in Supabase first, then try again.";
const missingColumn = (code: string | undefined) => code === "42703" || code === "PGRST204";

// Client slugs to store: null (all clients) or the account's own slugs (those
// the acting admin can see; listClients hides the rest).
async function cleanSlugs(ownerId: string, v: unknown): Promise<string[] | null> {
  if (!Array.isArray(v)) return null;
  const own = new Set((await listClients(ownerId)).map((c) => c.slug));
  return v.filter((s): s is string => typeof s === "string" && own.has(s));
}

// An admin limited to some clients gives, changes and removes access only
// within their own clients.
const NOT_YOUR_CLIENTS = "You can only give access to clients you can see. Pick them in the list.";
const WIDER_MEMBER = "This member can see clients you can't, so only an admin with access to every client can change or remove them.";
const forbidden = (error: string) => NextResponse.json({ error, code: "forbidden" }, { status: 403 });

export async function GET() {
  const a = await admin();
  if ("error" in a) return a.error;
  // "*" so a missing can_approve_content (migration not run yet) reads as off.
  const { data, error } = await createAdminClient()
    .from("team_members")
    .select("*")
    .eq("owner_id", a.me.id)
    .order("invited_at", { ascending: true });
  if (error) {
    console.error("team: list failed:", error);
    return NextResponse.json({ error: "Couldn't load the team. Has the team migration been run?" }, { status: 500 });
  }
  return NextResponse.json({
    canHaveTeam: canHaveTeam(await getPlan(a.me.id)),
    members: (data ?? []).map((m) => ({
      id: m.id,
      email: m.email,
      role: m.role,
      clients: m.client_slugs,
      status: m.accepted_at ? "active" : "invited",
      inviteToken: m.accepted_at ? null : m.invite_token,
      invitedAt: m.invited_at,
      canApproveContent: m.can_approve_content === true,
    })),
  });
}

export async function POST(req: NextRequest) {
  const a = await admin();
  if ("error" in a) return a.error;
  if (!canHaveTeam(await getPlan(a.me.id))) {
    return NextResponse.json({ error: "Team members are part of the Pro plan.", code: "plan_limit" }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = parseMemberRole(body.role);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Enter a valid email." }, { status: 400 });
  if (!role) return NextResponse.json({ error: "Pick a role." }, { status: 400 });
  if (email === a.me.email.toLowerCase() || email === a.me.ownerEmail?.toLowerCase()) {
    return NextResponse.json({ error: "That's already part of this account." }, { status: 400 });
  }
  const clientSlugs = await cleanSlugs(a.me.id, body.clients);
  if (!coversClients(a.me.clients, clientSlugs)) return forbidden(NOT_YOUR_CLIENTS);
  const { data, error } = await createAdminClient()
    .from("team_members")
    .insert({
      owner_id: a.me.id,
      email,
      role,
      client_slugs: clientSlugs,
      invite_token: randomBytes(24).toString("base64url"),
      // Only sent when on, so invites still work before the migration.
      ...(body.canApproveContent === true ? { can_approve_content: true } : {}),
    })
    .select("id, invite_token")
    .single();
  if (error) {
    if (missingColumn(error.code)) return NextResponse.json({ error: APPROVAL_MIGRATION_MISSING }, { status: 503 });
    const dup = error.code === "23505";
    return NextResponse.json({ error: dup ? "That email is already on the team." : "Couldn't invite." }, { status: dup ? 409 : 500 });
  }
  recordActivity(a.me, "team.invited", { member: email, role, clients: clientSlugs, canApprove: body.canApproveContent === true });
  return NextResponse.json({ member: { id: data.id, inviteToken: data.invite_token } });
}

export async function PATCH(req: NextRequest) {
  const a = await admin();
  if ("error" in a) return a.error;
  const body = await req.json().catch(() => ({}));
  const id = typeof body.id === "string" ? body.id : "";
  const patch: Record<string, unknown> = {};
  if (body.role !== undefined) {
    const role = parseMemberRole(body.role);
    if (!role) return NextResponse.json({ error: "Unknown role." }, { status: 400 });
    patch.role = role;
  }
  if (body.clients !== undefined) {
    const clientSlugs = await cleanSlugs(a.me.id, body.clients);
    if (!coversClients(a.me.clients, clientSlugs)) return forbidden(NOT_YOUR_CLIENTS);
    patch.client_slugs = clientSlugs;
  }
  if (body.canApproveContent !== undefined) patch.can_approve_content = body.canApproveContent === true;
  if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  // Nobody changes their own role or access. "*" so a missing
  // can_approve_content (migration not run yet) reads as off.
  const { data: target } = await createAdminClient()
    .from("team_members")
    .select("*")
    .eq("id", id)
    .eq("owner_id", a.me.id)
    .maybeSingle();
  if (!target) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (target.member_user_id === a.me.sessionUserId) return NextResponse.json({ error: "You can't change your own access." }, { status: 400 });
  if (!coversClients(a.me.clients, (target.client_slugs as string[] | null) ?? null)) return forbidden(WIDER_MEMBER);
  const { error } = await createAdminClient().from("team_members").update(patch).eq("id", id).eq("owner_id", a.me.id);
  if (error) {
    if (missingColumn(error.code)) return NextResponse.json({ error: APPROVAL_MIGRATION_MISSING }, { status: 503 });
    return NextResponse.json({ error: "Couldn't update." }, { status: 500 });
  }
  // What actually changed, for the activity log.
  const change: ActivityDetails["team.changed"] = { member: String(target.email) };
  if (patch.role !== undefined && patch.role !== target.role) change.role = { from: target.role as MemberRole, to: patch.role as MemberRole };
  const before = (target.client_slugs as string[] | null) ?? null;
  if (patch.client_slugs !== undefined && !sameClients(before, patch.client_slugs as string[] | null)) {
    change.clients = { from: before, to: patch.client_slugs as string[] | null };
  }
  const approved = target.can_approve_content === true;
  if (patch.can_approve_content !== undefined && patch.can_approve_content !== approved) change.canApprove = { from: approved, to: !approved };
  if (change.role || change.clients || change.canApprove) recordActivity(a.me, "team.changed", change);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const a = await admin();
  if ("error" in a) return a.error;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const { data: target } = await createAdminClient()
    .from("team_members")
    .select("email, role, client_slugs")
    .eq("id", id)
    .eq("owner_id", a.me.id)
    .maybeSingle();
  if (!target) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (!coversClients(a.me.clients, (target.client_slugs as string[] | null) ?? null)) return forbidden(WIDER_MEMBER);
  const { error } = await createAdminClient().from("team_members").delete().eq("id", id).eq("owner_id", a.me.id);
  if (error) return NextResponse.json({ error: "Couldn't remove." }, { status: 500 });
  recordActivity(a.me, "team.removed", {
    member: String(target.email),
    role: target.role as MemberRole,
    clients: (target.client_slugs as string[] | null) ?? null,
  });
  return NextResponse.json({ ok: true });
}
