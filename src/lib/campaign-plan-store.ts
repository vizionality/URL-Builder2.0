// Campaign plans (migration 20261020_campaign_plans.sql): each client's plans
// and their steps. Server-only: every read and write goes through the service
// role, always filtered by owner and client. updated_at has no trigger: writes
// here set it, and a plan's content only changes while it is as last read.
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatform } from "@/lib/campaign-plan-specs";
import { cleanPlan, isPlanStatus, planSummary, type Plan, type PlanChannel, type PlanStatus } from "@/lib/campaign-plans";

export const PLANS_MIGRATION = "20261020_campaign_plans.sql";

// Thrown while the tables don't exist (the migration hasn't been run); the
// routes answer 503 with code "setup" and the pages say what to run.
export class CampaignPlansSetupError extends Error {
  constructor() {
    super(`Campaign plans need their tables. Run supabase/migrations/${PLANS_MIGRATION} in Supabase.`);
    this.name = "CampaignPlansSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new CampaignPlansSetupError();
  throw error;
}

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
};

export type PlanRecord = PlanListItem & { plan: Plan };

export type PlanEventKind = "created" | "status";

export type PlanEvent = {
  id: string;
  kind: PlanEventKind;
  fromStatus: PlanStatus | null;
  toStatus: PlanStatus | null;
  note: string | null;
  actorEmail: string | null;
  createdAt: string;
};

const LIST_COLUMNS =
  "id, title, status, start_date, end_date, channels, campaign_count, budget_monthly, budget_flight, currency, created_by, updated_by, created_at, updated_at";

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

function listItem(r: ListRow): PlanListItem {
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
  };
}

function record(r: ListRow & { content: unknown }): PlanRecord {
  return { ...listItem(r), plan: cleanPlan(r.content) };
}

// The columns that summarize a plan, from its content.
function summaryColumns(plan: Plan) {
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

// A client's plans, most recently changed first.
export async function listPlans(ownerId: string, clientId: string, limit = 500): Promise<PlanListItem[]> {
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .select(LIST_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("updated_at", { ascending: false })
    .limit(limit);
  check(error);
  return ((data ?? []) as ListRow[]).map(listItem);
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

export async function getPlan(ownerId: string, clientId: string, id: string): Promise<PlanRecord | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .select(`${LIST_COLUMNS}, content`)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  return data ? record(data as ListRow & { content: unknown }) : null;
}

export async function insertPlan(ownerId: string, clientId: string, plan: Plan, by: string | null): Promise<PlanRecord> {
  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .insert({
      owner_id: ownerId,
      client_id: clientId,
      ...summaryColumns(plan),
      status: "draft",
      content: plan,
      created_by: by,
      updated_by: by,
      created_at: now,
      updated_at: now,
    })
    .select(`${LIST_COLUMNS}, content`)
    .single();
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
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .update({ ...summaryColumns(plan), content: plan, updated_by: by, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .eq("updated_at", expectedUpdatedAt)
    .select(`${LIST_COLUMNS}, content`)
    .maybeSingle();
  check(error);
  return data ? record(data as ListRow & { content: unknown }) : null;
}

// Changes a plan's status, only while it is the one read. Null: gone, or
// someone changed it since.
export async function setPlanStatus(
  ownerId: string,
  clientId: string,
  id: string,
  from: PlanStatus,
  to: PlanStatus,
  by: string | null
): Promise<PlanRecord | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await createAdminClient()
    .from("campaign_plans")
    .update({ status: to, updated_by: by, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .eq("status", from)
    .select(`${LIST_COLUMNS}, content`)
    .maybeSingle();
  check(error);
  return data ? record(data as ListRow & { content: unknown }) : null;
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

export async function addPlanEvent(
  ownerId: string,
  planId: string,
  event: { kind: PlanEventKind; fromStatus?: PlanStatus | null; toStatus?: PlanStatus | null; note?: string | null },
  actor: { id: string | null; email: string | null }
): Promise<void> {
  const { error } = await createAdminClient()
    .from("campaign_plan_events")
    .insert({
      plan_id: planId,
      owner_id: ownerId,
      kind: event.kind,
      from_status: event.fromStatus ?? null,
      to_status: event.toStatus ?? null,
      note: event.note ? event.note.slice(0, 2000) : null,
      actor_id: actor.id,
      actor_email: actor.email,
    });
  check(error);
}

type EventRow = {
  id: string;
  kind: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  actor_email: string | null;
  created_at: string;
};

// A plan's steps, oldest first (the plan must be the owner's: checked by the
// caller with getPlan).
export async function planEvents(ownerId: string, planId: string): Promise<PlanEvent[]> {
  if (!isUuid(planId)) return [];
  const { data, error } = await createAdminClient()
    .from("campaign_plan_events")
    .select("id, kind, from_status, to_status, note, actor_email, created_at")
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("created_at", { ascending: true })
    .limit(500);
  check(error);
  return ((data ?? []) as EventRow[]).map((r) => ({
    id: r.id,
    kind: r.kind === "status" ? "status" : "created",
    fromStatus: isPlanStatus(r.from_status) ? r.from_status : null,
    toStatus: isPlanStatus(r.to_status) ? r.to_status : null,
    note: r.note,
    actorEmail: r.actor_email,
    createdAt: r.created_at,
  }));
}
