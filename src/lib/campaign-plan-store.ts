// Campaign plans (migrations 20261020_campaign_plans.sql,
// 20261022_campaign_plan_review.sql and 20261023_campaign_plan_launch.sql):
// each client's plans and their steps. Server-only: every read and write goes
// through the service role, always filtered by owner and client. updated_at
// has no trigger: writes here set it, and a plan's content only changes while
// it is as last read. The review (versions, links, comments) is in
// lib/campaign-plan-review-store.ts, the launch steps' ticks in
// lib/campaign-plan-launch-store.ts.
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows, chunked, paged } from "@/lib/db-paging";
import { isPlatform } from "@/lib/campaign-plan-specs";
import { MAX_PLANS_PER_CLIENT, capChars, cleanPlan, isPlanStatus, planSummary, type Plan, type PlanChannel, type PlanStatus } from "@/lib/campaign-plans";
import { LAUNCH_STATUSES, cleanReminders, planReminders, type DueReminder, type ReminderEntry } from "@/lib/campaign-plan-launch";
import type { Decision, VersionKind } from "@/lib/campaign-plan-review";

export const PLANS_MIGRATION = "20261020_campaign_plans.sql";
export const REVIEW_MIGRATION = "20261022_campaign_plan_review.sql";
export const LAUNCH_MIGRATION = "20261023_campaign_plan_launch.sql";
export const GOOGLE_ADS_MIGRATION = "20270111_campaign_plan_google_ads.sql";

const NEEDS: Record<string, string> = {
  [PLANS_MIGRATION]: "their tables",
  [REVIEW_MIGRATION]: "the client review's tables",
  [LAUNCH_MIGRATION]: "the launch steps' table",
  [GOOGLE_ADS_MIGRATION]: "the table for campaigns created in Google Ads",
};

// Thrown while the tables or the review's columns don't exist (a migration
// hasn't been run); the routes answer 503 with code "setup" and the pages say
// what to run.
export class CampaignPlansSetupError extends Error {
  readonly migration: string;
  constructor(migration = PLANS_MIGRATION) {
    super(`Campaign plans need ${NEEDS[migration] ?? "a migration"}. Run supabase/migrations/${migration} in Supabase.`);
    this.name = "CampaignPlansSetupError";
    this.migration = migration;
  }
}

// What the launch migration adds: its table, and the plans' reminders column.
const isLaunchPart = (error: { message?: string }) => /campaign_plan_steps|launch_reminders/.test(error.message ?? "");

// A missing table: the plans migration. A missing column: the review's. The
// launch steps' table or the reminders column: the launch migration's.
export function checkPlans(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  const code = error.code ?? "";
  const missing = code === "42P01" || code === "PGRST205" || code === "PGRST204" || code === "42703";
  if (missing && isLaunchPart(error)) throw new CampaignPlansSetupError(LAUNCH_MIGRATION);
  if (code === "42P01" || code === "PGRST205") throw new CampaignPlansSetupError();
  if (code === "PGRST204" || code === "42703") throw new CampaignPlansSetupError(REVIEW_MIGRATION);
  throw error;
}

const check = checkPlans;

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export type PlanListItem = {
  id: string;
  title: string;
  status: PlanStatus;
  startDate: string | null;
  endDate: string | null;
  channels: PlanChannel[];
  campaignCount: number;
  budgetMonthly: number | null;
  budgetFlight: number | null;
  currency: string;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  // The client review: the latest version sent (and who sent it, when), the
  // latest version the client approved, and the client's latest decision.
  sentVersion: number | null;
  sentAt: string | null;
  sentBy: string | null;
  sentByMe: boolean;
  approvedVersion: number | null;
  decision: Decision | null;
  decidedVersion: number | null;
  decidedBy: string | null;
  decidedAt: string | null;
  // Comment threads not resolved yet, and those waiting for the team (the
  // list only; 0 elsewhere).
  openComments: number;
  newComments: number;
  // Launch reminders due that nobody ticked (approved and live plans; the
  // list only, [] elsewhere).
  due: DueReminder[];
};

export type PlanRecord = PlanListItem & { plan: Plan };

// created and status (PR 1); sent (a version for the client to review), final
// (the final version), client (the client approved or asked for changes) and
// link (the review link made, changed or turned off).
export type PlanEventKind = "created" | "status" | "sent" | "final" | "client" | "link";
const EVENT_KINDS: PlanEventKind[] = ["created", "status", "sent", "final", "client", "link"];

export type PlanEvent = {
  id: string;
  kind: PlanEventKind;
  fromStatus: PlanStatus | null;
  toStatus: PlanStatus | null;
  note: string | null;
  version: number | null;
  // The client's name, for their decisions.
  actorName: string | null;
  actorEmail: string | null;
  createdAt: string;
};

const LIST_COLUMNS =
  "id, title, status, start_date, end_date, channels, campaign_count, budget_monthly, budget_flight, currency, created_by, updated_by, created_at, updated_at, sent_version, sent_at, sent_by, sent_by_id, approved_version, decision, decided_version, decided_by, decided_at";

type ListRow = {
  id: string;
  title: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  channels: unknown;
  campaign_count: number | null;
  budget_monthly: number | string | null;
  budget_flight: number | string | null;
  currency: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  sent_version: number | null;
  sent_at: string | null;
  sent_by: string | null;
  sent_by_id: string | null;
  approved_version: number | null;
  decision: string | null;
  decided_version: number | null;
  decided_by: string | null;
  decided_at: string | null;
};

// numeric columns may arrive as strings.
const money = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function channelsOf(v: unknown): PlanChannel[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) => {
    const o = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
    return isPlatform(o.platform) && typeof o.count === "number" ? [{ platform: o.platform, count: o.count }] : [];
  });
}

const isDecision = (v: unknown): v is Decision => v === "approved" || v === "changes_requested";

function listItem(r: ListRow, viewerId: string | null = null): PlanListItem {
  return {
    id: r.id,
    title: r.title,
    status: isPlanStatus(r.status) ? r.status : "draft",
    startDate: r.start_date,
    endDate: r.end_date,
    channels: channelsOf(r.channels),
    campaignCount: r.campaign_count ?? 0,
    budgetMonthly: money(r.budget_monthly),
    budgetFlight: money(r.budget_flight),
    currency: r.currency ?? "USD",
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    sentVersion: r.sent_version ?? null,
    sentAt: r.sent_at ?? null,
    sentBy: r.sent_by ?? null,
    sentByMe: Boolean(viewerId && r.sent_by_id === viewerId),
    approvedVersion: r.approved_version ?? null,
    decision: isDecision(r.decision) ? r.decision : null,
    decidedVersion: r.decided_version ?? null,
    decidedBy: r.decided_by ?? null,
    decidedAt: r.decided_at ?? null,
    openComments: 0,
    newComments: 0,
    due: [],
  };
}

function record(r: ListRow & { content: unknown }, viewerId: string | null = null): PlanRecord {
  return { ...listItem(r, viewerId), plan: cleanPlan(r.content) };
}

// The columns that summarize a plan, from its content.
function summaryColumns(plan: Plan): Record<string, unknown> {
  const s = planSummary(plan);
  return {
    title: s.title,
    start_date: s.startDate,
    end_date: s.endDate,
    channels: s.channels,
    campaign_count: s.campaignCount,
    budget_monthly: s.budgetMonthly,
    budget_flight: s.budgetFlight,
    currency: s.currency,
  };
}

// Until the launch migration runs, the plans have no launch_reminders column:
// writes go without it for a while (then try it again), and the reminders are
// worked out once it's there (launchPlans).
const LAUNCH_RETRY_MS = 10 * 60_000;
let launchColumnMissingUntil = 0;

type DbError = { code?: string; message?: string } | null;

// Writes a plan's summary columns, with its reminders when the column is there.
async function writeSummary<T extends { error: DbError }>(plan: Plan, write: (columns: Record<string, unknown>) => PromiseLike<T>): Promise<T> {
  const columns = summaryColumns(plan);
  if (Date.now() >= launchColumnMissingUntil) {
    const res = await write({ ...columns, launch_reminders: planReminders(plan) });
    const missing = res.error && (res.error.code === "PGRST204" || res.error.code === "42703") && isLaunchPart(res.error);
    if (!missing) return res;
    launchColumnMissingUntil = Date.now() + LAUNCH_RETRY_MS;
  }
  return write(columns);
}

// A client's plans, most recently changed first. `viewerId`: who is asking,
// for sentByMe.
export async function listPlans(ownerId: string, clientId: string, limit = 500, viewerId: string | null = null): Promise<PlanListItem[]> {
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .select(LIST_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("updated_at", { ascending: false })
    .limit(limit);
  check(error);
  return ((data ?? []) as ListRow[]).map((r) => listItem(r, viewerId));
}

export async function countPlans(ownerId: string, clientId: string): Promise<number> {
  const { count, error } = await createAdminClient()
    .from("campaign_plans")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId);
  check(error);
  return count ?? 0;
}

export async function getPlan(ownerId: string, clientId: string, id: string, viewerId: string | null = null): Promise<PlanRecord | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .select(`${LIST_COLUMNS}, content`)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  return data ? record(data as ListRow & { content: unknown }, viewerId) : null;
}

// A plan by its id alone (the review link knows the plan, not the client),
// with its client.
export async function getPlanForReview(ownerId: string, id: string): Promise<(PlanRecord & { clientId: string }) | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .select(`${LIST_COLUMNS}, client_id, content`)
    .eq("owner_id", ownerId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  if (!data) return null;
  const row = data as ListRow & { content: unknown; client_id: string };
  return { ...record(row), clientId: row.client_id };
}

// A new plan, only while the client stays within its plans: counted once it's
// saved, so plans made at once can't pass the limit together (both of two
// made at the very limit may be refused). Null, and nothing kept, when it
// would take the client over.
export async function insertPlanWithin(ownerId: string, clientId: string, plan: Plan, by: string | null): Promise<PlanRecord | null> {
  const rec = await insertPlan(ownerId, clientId, plan, by);
  if ((await countPlans(ownerId, clientId)) <= MAX_PLANS_PER_CLIENT) return rec;
  await deletePlan(ownerId, clientId, rec.id);
  return null;
}

async function insertPlan(ownerId: string, clientId: string, plan: Plan, by: string | null): Promise<PlanRecord> {
  const now = new Date().toISOString();
  const { data, error } = await writeSummary(plan, (columns) =>
    createAdminClient()
      .from("campaign_plans")
      .insert({
        owner_id: ownerId,
        client_id: clientId,
        ...columns,
        status: "draft",
        content: plan,
        created_by: by,
        updated_by: by,
        created_at: now,
        updated_at: now,
      })
      .select(`${LIST_COLUMNS}, content`)
      .single()
  );
  check(error);
  return record(data as ListRow & { content: unknown });
}

// Saves a plan's content, only while it is as last read (`expectedUpdatedAt`).
// Null: gone, or someone saved it since.
export async function savePlanContent(
  ownerId: string,
  clientId: string,
  id: string,
  plan: Plan,
  by: string | null,
  expectedUpdatedAt: string
): Promise<PlanRecord | null> {
  if (!isUuid(id)) return null;
  const now = new Date().toISOString();
  const { data, error } = await writeSummary(plan, (columns) =>
    createAdminClient()
      .from("campaign_plans")
      .update({ ...columns, content: plan, updated_by: by, updated_at: now })
      .eq("owner_id", ownerId)
      .eq("client_id", clientId)
      .eq("id", id)
      .eq("updated_at", expectedUpdatedAt)
      .select(`${LIST_COLUMNS}, content`)
      .maybeSingle()
  );
  check(error);
  return data ? record(data as ListRow & { content: unknown }) : null;
}

// Changes a plan's status, only while it is the one read. Null: gone, or
// someone changed it since. Moved to Approved by hand (the client said yes
// outside the app), the latest version sent counts as the approved one, so a
// final version can follow.
export async function setPlanStatus(
  ownerId: string,
  clientId: string,
  id: string,
  from: PlanStatus,
  to: PlanStatus,
  by: string | null,
  sentVersion: number | null = null
): Promise<PlanRecord | null> {
  if (!isUuid(id)) return null;
  const approved = to === "approved" && sentVersion !== null ? { approved_version: sentVersion } : {};
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .update({ status: to, ...approved, updated_by: by, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .eq("status", from)
    .select(`${LIST_COLUMNS}, content`)
    .maybeSingle();
  check(error);
  return data ? record(data as ListRow & { content: unknown }) : null;
}

// Records a version sent, only while the plan is as read: its content (so the
// version holds what the plan says now) and its status (the client's decision
// leaves updated_at alone, and a version to review must not clear one made in
// between). A version to review moves the plan to With client and clears the
// last decision; a final one leaves both. Null: gone, or someone changed it
// since.
export async function markPlanSent(
  ownerId: string,
  clientId: string,
  id: string,
  sent: { version: number; kind: VersionKind; status: PlanStatus; by: string | null; byId: string | null },
  expected: { updatedAt: string; status: PlanStatus }
): Promise<PlanRecord | null> {
  if (!isUuid(id)) return null;
  const now = new Date().toISOString();
  const review =
    sent.kind === "review"
      ? { approved_version: null, decision: null, decided_version: null, decided_by: null, decided_at: null }
      : {};
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .update({
      status: sent.status,
      sent_version: sent.version,
      sent_at: now,
      sent_by: sent.by,
      sent_by_id: sent.byId,
      ...review,
      updated_by: sent.by,
      updated_at: now,
    })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .eq("updated_at", expected.updatedAt)
    .eq("status", expected.status)
    .select(`${LIST_COLUMNS}, content`)
    .maybeSingle();
  check(error);
  return data ? record(data as ListRow & { content: unknown }, sent.byId) : null;
}

// The client approves or asks for changes, only while the plan is with them
// and the version is the latest sent. Leaves updated_at (the content's last
// edit) alone. Null: the plan moved on since.
export async function recordClientDecision(
  ownerId: string,
  id: string,
  d: { version: number; decision: Decision; name: string }
): Promise<PlanRecord | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .update({
      status: d.decision,
      decision: d.decision,
      decided_version: d.version,
      decided_by: d.name,
      decided_at: new Date().toISOString(),
      ...(d.decision === "approved" ? { approved_version: d.version } : {}),
    })
    .eq("owner_id", ownerId)
    .eq("id", id)
    .eq("status", "with_client")
    .eq("sent_version", d.version)
    .select(`${LIST_COLUMNS}, content`)
    .maybeSingle();
  check(error);
  return data ? record(data as ListRow & { content: unknown }) : null;
}

export type SentPlanRow = {
  id: string;
  clientId: string;
  title: string;
  status: PlanStatus;
  decision: Decision | null;
  decidedVersion: number | null;
  decidedBy: string | null;
  decidedAt: string | null;
  sentVersion: number | null;
  sentById: string;
};

// Newest change first, as the lists show them (the reads page by id).
const byNewest = (a: { id: string; updated_at: string }, b: { id: string; updated_at: string }) =>
  b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id);

// The account's plans sent to a client (by one person, or by anyone), for
// what needs each sender: the Needs you counts and the daily email. Every
// one, a page at a time.
export async function sentPlans(ownerId: string, senderId: string | null = null): Promise<SentPlanRow[]> {
  type Row = {
    id: string;
    client_id: string;
    title: string;
    status: string;
    decision: string | null;
    decided_version: number | null;
    decided_by: string | null;
    decided_at: string | null;
    sent_version: number | null;
    sent_by_id: string;
    updated_at: string;
  };
  const db = createAdminClient();
  const rows = await allRows<Row>((after) => {
    let q = db
      .from("campaign_plans")
      .select("id, client_id, title, status, decision, decided_version, decided_by, decided_at, sent_version, sent_by_id, updated_at")
      .eq("owner_id", ownerId)
      .not("sent_by_id", "is", null);
    if (senderId) q = q.eq("sent_by_id", senderId);
    return paged(q, after);
  }, check);
  return rows.sort(byNewest).map((r) => ({
    id: r.id,
    clientId: r.client_id,
    title: r.title,
    status: isPlanStatus(r.status) ? r.status : "draft",
    decision: isDecision(r.decision) ? r.decision : null,
    decidedVersion: r.decided_version,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    sentVersion: r.sent_version,
    sentById: r.sent_by_id,
  }));
}

export type LaunchPlan = { id: string; clientId: string; title: string; status: PlanStatus; reminders: ReminderEntry[] };

// Plans whose reminders are worked out here at a time (saved before the
// launch migration ran); the rest on the next read.
const FILL_AT_ONCE = 100;

// The account's approved and live plans (of some clients) with their dated
// reminders, for the sidebar's count, the plans list and the daily email:
// every one, 100 clients a request and a page at a time. A plan saved before
// the launch migration gets its reminders worked out here and saved, while
// it's as read (best effort).
export async function launchPlans(ownerId: string, clientIds: string[] | null = null): Promise<LaunchPlan[]> {
  if (clientIds && clientIds.length === 0) return [];
  const db = createAdminClient();
  type Row = { id: string; client_id: string; title: string; status: string; launch_reminders: unknown; updated_at: string };
  const read = (clients: string[] | null) =>
    allRows<Row>((after) => {
      let q = db
        .from("campaign_plans")
        .select("id, client_id, title, status, launch_reminders, updated_at")
        .eq("owner_id", ownerId)
        .in("status", [...LAUNCH_STATUSES]);
      if (clients) q = q.in("client_id", clients);
      return paged(q, after);
    }, check);
  const rows: Row[] = [];
  for (const part of clientIds ? chunked(clientIds) : [null]) for (const r of await read(part)) rows.push(r);
  rows.sort(byNewest);
  const missing = rows.filter((r) => cleanReminders(r.launch_reminders) === null).slice(0, FILL_AT_ONCE);
  const filled = new Map<string, ReminderEntry[]>();
  if (missing.length) {
    const { data: full, error: readError } = await db
      .from("campaign_plans")
      .select("id, content")
      .eq("owner_id", ownerId)
      .in(
        "id",
        missing.map((r) => r.id)
      );
    check(readError);
    for (const f of (full ?? []) as { id: string; content: unknown }[]) filled.set(f.id, planReminders(cleanPlan(f.content)));
    await Promise.all(
      missing.map(async (r) => {
        const reminders = filled.get(r.id);
        if (!reminders) return;
        const { error: saveError } = await db
          .from("campaign_plans")
          .update({ launch_reminders: reminders })
          .eq("owner_id", ownerId)
          .eq("id", r.id)
          .eq("updated_at", r.updated_at);
        if (saveError) console.error("Campaign plans: reminders not saved:", saveError.message?.slice(0, 200) ?? "unknown");
      })
    );
  }
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    title: r.title,
    status: isPlanStatus(r.status) ? r.status : "approved",
    reminders: cleanReminders(r.launch_reminders) ?? filled.get(r.id) ?? [],
  }));
}

// False: nothing deleted (it was gone).
export async function deletePlan(ownerId: string, clientId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .delete()
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .select("id");
  check(error);
  return Boolean(data?.length);
}

// A step in the plan's history, saved once the change it records went
// through. A step that can't be saved is logged and never fails that change
// (a plan made, a status set, a version sent or the client's decision stand).
export async function addPlanEvent(
  ownerId: string,
  planId: string,
  event: { kind: PlanEventKind; fromStatus?: PlanStatus | null; toStatus?: PlanStatus | null; note?: string | null; version?: number | null },
  actor: { id: string | null; email: string | null; name?: string | null }
): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .from("campaign_plan_events")
      .insert({
        plan_id: planId,
        owner_id: ownerId,
        kind: event.kind,
        from_status: event.fromStatus ?? null,
        to_status: event.toStatus ?? null,
        note: event.note ? capChars(event.note, 2000) : null,
        version: event.version ?? null,
        actor_name: actor.name ? capChars(actor.name, 100) : null,
        actor_id: actor.id,
        actor_email: actor.email,
      });
    check(error);
  } catch (err) {
    console.error("Campaign plans: couldn't save a step of a plan's history:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  }
}

type EventRow = {
  id: string;
  kind: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  version: number | null;
  actor_name: string | null;
  actor_email: string | null;
  created_at: string;
};

// A plan's steps, oldest first (the plan must be the owner's: checked by the
// caller with getPlan).
export async function planEvents(ownerId: string, planId: string): Promise<PlanEvent[]> {
  if (!isUuid(planId)) return [];
  const { data, error } = await createAdminClient()
    .from("campaign_plan_events")
    .select("id, kind, from_status, to_status, note, version, actor_name, actor_email, created_at")
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("created_at", { ascending: true })
    .limit(500);
  check(error);
  return ((data ?? []) as EventRow[]).map((r) => ({
    id: r.id,
    kind: (EVENT_KINDS as string[]).includes(r.kind) ? (r.kind as PlanEventKind) : "created",
    fromStatus: isPlanStatus(r.from_status) ? r.from_status : null,
    toStatus: isPlanStatus(r.to_status) ? r.to_status : null,
    note: r.note,
    version: r.version,
    actorName: r.actor_name,
    actorEmail: r.actor_email,
    createdAt: r.created_at,
  }));
}
