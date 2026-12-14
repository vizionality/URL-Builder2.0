import { forbidUnless, getAppUser } from "@/lib/team";
import { accountTag } from "@/lib/builder-account";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { MAX_SAVE_CHARS } from "@/lib/storage-merge";
import { atLeast } from "@/lib/roles";

// Builder data per client (saved URLs, bulk projects, UTM options, custom
// dashboard pages, saved Impact Tests), so it follows the user between
// devices. The browser keeps a local copy and syncs through here.
const KEYS = new Set(["utmOptions", "bulkProjects", "dashboardPages", "impactTests"]);

async function owner(req: NextRequest) {
  const user = await getAppUser();
  if (!user) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const slug = clientParam(req);
  const key = req.nextUrl.searchParams.get("key") ?? "";
  if (!KEYS.has(key)) return { error: NextResponse.json({ error: "Unknown key." }, { status: 400 }) };
  const client = await getClientBySlug(user.id, slug).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Unknown client." }, { status: 404 }) };
  return {
    userId: user.id,
    account: accountTag(user.sessionUserId),
    role: user.role,
    slug: client.slug,
    key,
    locked: Boolean(client.layout_locked),
  };
}

export async function GET(req: NextRequest) {
  const o = await owner(req);
  if ("error" in o) return o.error;
  const { data, error } = await createAdminClient()
    .from("client_data")
    .select("value, updated_at")
    .eq("user_id", o.userId)
    .eq("client_slug", o.slug)
    .eq("key", o.key)
    .maybeSingle();
  if (error) {
    console.error("client-data: read failed:", error);
    return NextResponse.json({ error: "Couldn't read saved data.", unavailable: true }, { status: 500 });
  }
  return NextResponse.json({ value: data?.value ?? null, updatedAt: data?.updated_at ?? null, account: o.account });
}

type Owner = { userId: string; slug: string; key: string };

// Someone saved since the browser read its copy: answer with theirs, so the
// browser can apply its changes to it and try again.
async function conflict(o: Owner) {
  const { data, error } = await createAdminClient()
    .from("client_data")
    .select("value, updated_at")
    .eq("user_id", o.userId)
    .eq("client_slug", o.slug)
    .eq("key", o.key)
    .maybeSingle();
  if (error) {
    console.error("client-data: read after a conflict failed:", error);
    return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
  }
  return NextResponse.json(
    { error: "This changed since it was read.", code: "conflict", value: data?.value ?? null, updatedAt: data?.updated_at ?? null },
    { status: 409 }
  );
}

// Saves the value. expectedUpdatedAt is the version the browser read (null when
// the account had none): the save only goes through if nobody saved since, so a
// tab left open can't replace changes made elsewhere. Pages loaded before this
// check existed send none and save as they used to.
export async function PUT(req: NextRequest) {
  // Team roles: needs at least analyst.
  const me = await getAppUser();
  const denied = me ? forbidUnless(me, "analyst") : null;
  if (denied) return denied;
  const o = await owner(req);
  if ("error" in o) return o.error;
  // The dashboard lock covers its custom pages: while it's on, only an admin
  // (or the owner) adds, renames or deletes them.
  if (o.key === "dashboardPages" && o.locked && !atLeast(o.role, "admin")) {
    return NextResponse.json({ error: "This dashboard is locked. Ask an admin to unlock it.", code: "locked" }, { status: 403 });
  }
  const text = await req.text();
  if (text.length > MAX_SAVE_CHARS) return NextResponse.json({ error: "Too much data to save." }, { status: 413 });
  let body: { value?: unknown; expectedUpdatedAt?: unknown; account?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }
  if (body.value === undefined) return NextResponse.json({ error: "value is required." }, { status: 400 });
  // The browser sends whose changes these are (the account its copy was read
  // for). Someone else signed in on that browser since, from another tab: their
  // account never gets the changes.
  if (typeof body.account === "string" && body.account !== o.account) {
    return NextResponse.json(
      { error: "Someone else signed in on this browser since.", code: "account", account: o.account },
      { status: 409 }
    );
  }
  const expected = body.expectedUpdatedAt;
  if (expected !== undefined && expected !== null && (typeof expected !== "string" || Number.isNaN(Date.parse(expected)))) {
    return NextResponse.json({ error: "expectedUpdatedAt must be a timestamp or null." }, { status: 400 });
  }
  const db = createAdminClient();
  const updatedAt = new Date().toISOString();

  if (expected === undefined) {
    const { error } = await db
      .from("client_data")
      .upsert(
        { user_id: o.userId, client_slug: o.slug, key: o.key, value: body.value, updated_at: updatedAt },
        { onConflict: "user_id,client_slug,key" }
      );
    if (error) {
      console.error("client-data: save failed:", error);
      return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
    }
    return NextResponse.json({ ok: true, updatedAt });
  }

  if (expected === null) {
    // The first copy: only if there still is none.
    const { data, error } = await db
      .from("client_data")
      .insert({ user_id: o.userId, client_slug: o.slug, key: o.key, value: body.value, updated_at: updatedAt })
      .select("updated_at")
      .single();
    if (error?.code === "23505") return conflict(o);
    if (error) {
      console.error("client-data: save failed:", error);
      return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
    }
    return NextResponse.json({ ok: true, updatedAt: data.updated_at });
  }

  const { data, error } = await db
    .from("client_data")
    .update({ value: body.value, updated_at: updatedAt })
    .eq("user_id", o.userId)
    .eq("client_slug", o.slug)
    .eq("key", o.key)
    .eq("updated_at", expected)
    .select("updated_at");
  if (error) {
    console.error("client-data: save failed:", error);
    return NextResponse.json({ error: "Couldn't save." }, { status: 500 });
  }
  if (!data?.length) return conflict(o);
  return NextResponse.json({ ok: true, updatedAt: data[0].updated_at });
}
