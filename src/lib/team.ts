// Who is acting, and on whose account. A team member works in the owner's
// account: `id` is the owner's user id (every table is keyed by it), with the
// member's role and allowed clients. Server-only.
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { atLeast, type Role } from "@/lib/roles";

export type AppUser = {
  id: string; // the account (owner) whose data is used
  sessionUserId: string; // who is signed in
  email: string;
  role: Role;
  clients: string[] | null; // allowed client slugs; null = all
  ownerEmail: string | null; // set for team members
  // Approves Content drafts: the owner and admins always, anyone else when an
  // admin turned on "Can approve content" for them on the Team page.
  canApproveContent: boolean;
  // Their name from their profile (Google, or the Account page), when set:
  // a client sees it on the team's replies to their comments.
  name?: string | null;
};

// One lookup per request. Route handlers run outside React rendering, where
// cache() remembers nothing, so the request's headers object (one per request)
// keys the memo: the route and the client checks inside it see the same
// answer, and a failed lookup fails all of them.
const perRequest = new WeakMap<object, Promise<AppUser | null>>();

export async function getAppUser(): Promise<AppUser | null> {
  const key = await headers();
  let found = perRequest.get(key);
  if (!found) {
    found = loadAppUser();
    perRequest.set(key, found);
  }
  return found;
}

// Postgres / PostgREST "no such table": the team migration hasn't been run.
const missingTable = (code: string | undefined) => code === "42P01" || code === "PGRST205";

async function loadAppUser(): Promise<AppUser | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const email = user.email ?? "";
  const fullName = user.user_metadata?.full_name;
  const name = typeof fullName === "string" && fullName.trim() ? fullName.trim().slice(0, 100) : null;
  // "*" rather than a column list: can_approve_content arrives with a later
  // migration, and naming a missing column would fail the whole read.
  const { data, error } = await createAdminClient()
    .from("team_members")
    .select("*")
    .eq("member_user_id", user.id)
    .maybeSingle();
  // A failed read must never turn a team member into the owner of an account
  // of their own (and drop their client limits): the request fails instead.
  // Only a missing table means nobody is on a team yet.
  if (error && !missingTable(error.code)) throw new Error(`Couldn't read team membership: ${error.message}`);
  if (data) {
    const { data: owner } = await createAdminClient().auth.admin.getUserById(data.owner_id as string);
    const role = data.role as Role;
    return {
      id: data.owner_id as string,
      sessionUserId: user.id,
      email,
      role,
      clients: (data.client_slugs as string[] | null) ?? null,
      ownerEmail: owner?.user?.email ?? null,
      canApproveContent: role === "admin" || data.can_approve_content === true,
      name,
    };
  }
  return {
    id: user.id,
    sessionUserId: user.id,
    email,
    role: "owner",
    clients: null,
    ownerEmail: null,
    canApproveContent: true,
    name,
  };
}

// 403 unless the signed-in person has at least `min`.
export function forbidUnless(user: AppUser, min: Role): NextResponse | null {
  if (atLeast(user.role, min)) return null;
  return NextResponse.json(
    { error: min === "analyst" ? "Your role is view-only." : "Only an admin can do that.", code: "forbidden" },
    { status: 403 }
  );
}
