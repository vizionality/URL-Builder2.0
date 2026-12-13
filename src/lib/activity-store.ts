// The activity log's table (migration 20261017_activity_log.sql). Server-only:
// every query goes through the service role, scoped by owner. Recording never
// fails or slows the change it describes: the row is written after the
// response (after()), and a failure is only logged.
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  activityCutoff,
  cleanDetails,
  containsPattern,
  type ActivityAction,
  type ActivityDetails,
  type ActivityQuery,
  type ActivityRow,
} from "@/lib/activity";

export const ACTIVITY_MIGRATION = "20261017_activity_log.sql";

const MISSING = ["42P01", "PGRST205", "PGRST204", "42703"];

// The table doesn't exist yet: the migration hasn't been run.
export class ActivitySetupError extends Error {
  constructor() {
    super(`The activity log needs its table. Run supabase/migrations/${ACTIVITY_MIGRATION} in Supabase.`);
    this.name = "ActivitySetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (MISSING.includes(error.code ?? "")) throw new ActivitySetupError();
  throw error;
}

// Who made the change: the account it was made in (`id`, the owner for team
// members), and the person signed in.
export type Actor = { id: string; sessionUserId: string | null; email: string | null };
// The client it was about, or its slug alone (its name is then looked up).
export type ActivityClient = { slug: string; name: string } | string | null;

type NewRow = {
  owner_id: string;
  actor_id: string | null;
  actor_email: string | null;
  client_slug: string | null;
  client_name: string | null;
  action: ActivityAction;
  details: Record<string, unknown>;
};

async function insertRow(row: NewRow, slugOnly: boolean): Promise<void> {
  try {
    const admin = createAdminClient();
    if (slugOnly && row.client_slug) {
      const { data } = await admin.from("clients").select("name").eq("user_id", row.owner_id).eq("slug", row.client_slug).maybeSingle();
      row.client_name = typeof data?.name === "string" ? data.name.slice(0, 200) : null;
    }
    const { error } = await admin.from("activity_log").insert(row);
    if (error) {
      const hint = MISSING.includes(error.code ?? "") ? ` Run supabase/migrations/${ACTIVITY_MIGRATION} in Supabase.` : "";
      console.warn(`activity: couldn't record ${row.action} (${error.code ?? "error"}).${hint}`);
    }
  } catch (err) {
    console.warn(`activity: couldn't record ${row.action}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  }
}

// Records a change once the response has gone out. Call it after the change
// went through, never for one that failed.
export function recordActivity<A extends ActivityAction>(actor: Actor, action: A, details: ActivityDetails[A], client: ActivityClient = null): void {
  const slug = typeof client === "string" ? client : (client?.slug ?? null);
  const row: NewRow = {
    owner_id: actor.id,
    actor_id: actor.sessionUserId || null,
    actor_email: actor.email ? actor.email.slice(0, 320) : null,
    client_slug: slug,
    client_name: typeof client === "object" && client ? client.name.slice(0, 200) : null,
    action,
    details: cleanDetails(details),
  };
  const write = () => insertRow(row, typeof client === "string");
  try {
    after(write);
  } catch {
    // Outside a request (a script): write it now.
    void write();
  }
}

const COLUMNS = "id, created_at, actor_id, actor_email, client_slug, client_name, action, details";

type Scope = {
  // The clients the reader can see; null is every client. Entries about the
  // account itself (the team, Google logins) show to every admin.
  visible: string[] | null;
};

// The reader's entries that pass the page's filters, newest first.
async function selectRows<T>(
  ownerId: string,
  scope: Scope,
  filters: Partial<ActivityQuery>,
  columns: string,
  limit: number,
  withActor = false
): Promise<T[]> {
  let q = createAdminClient().from("activity_log").select(columns).eq("owner_id", ownerId);
  if (scope.visible !== null) {
    q = scope.visible.length ? q.or(`client_slug.is.null,client_slug.in.(${scope.visible.join(",")})`) : q.is("client_slug", null);
  }
  if (filters.account) q = q.is("client_slug", null);
  else if (filters.client) q = q.eq("client_slug", filters.client);
  if (filters.group) q = q.like("action", `${filters.group}.%`);
  if (filters.person) q = q.eq("actor_id", filters.person);
  if (filters.q) q = q.ilike("search", containsPattern(filters.q));
  if (filters.before != null) q = q.lt("id", filters.before);
  if (withActor) q = q.not("actor_id", "is", null);
  const { data, error } = await q.order("id", { ascending: false }).limit(limit);
  check(error);
  return (data ?? []) as T[];
}

// A page of entries, newest first, and where the next page starts.
export async function listActivity(
  ownerId: string,
  scope: Scope,
  query: ActivityQuery
): Promise<{ rows: ActivityRow[]; nextBefore: number | null }> {
  const rows = await selectRows<ActivityRow>(ownerId, scope, query, COLUMNS, query.limit + 1);
  const more = rows.length > query.limit;
  const page = more ? rows.slice(0, query.limit) : rows;
  return { rows: page, nextBefore: more ? Number(page[page.length - 1].id) : null };
}

// The people in the reader's recent entries (for the page's Person filter),
// with the email each last used.
export async function activityPeople(ownerId: string, scope: Scope): Promise<{ id: string; email: string }[]> {
  const rows = await selectRows<{ actor_id: string | null; actor_email: string | null }>(
    ownerId,
    scope,
    {},
    "actor_id, actor_email",
    2000,
    true
  );
  const people = new Map<string, string>();
  for (const r of rows) if (r.actor_id && !people.has(r.actor_id)) people.set(r.actor_id, r.actor_email || "Someone");
  return [...people].map(([id, email]) => ({ id, email })).sort((a, b) => a.email.localeCompare(b.email));
}

// Nightly: entries older than 2 years go.
export async function pruneActivity(now = Date.now()): Promise<number> {
  const { count, error } = await createAdminClient().from("activity_log").delete({ count: "exact" }).lt("created_at", activityCutoff(now));
  check(error);
  return count ?? 0;
}
