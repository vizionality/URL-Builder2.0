// What's saved for campaign plans' launch steps (migration
// 20261023_campaign_plan_launch.sql, campaign_plan_steps): each tick (who,
// when) and note, and the team's own steps with their title and day.
// Server-only: every read and write goes through the service role, filtered
// by owner and plan; the routes check the plan is the client's first
// (getPlan). updated_at has no trigger: writes here set it.
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays } from "@/lib/dates";
import { allRows, chunked, paged } from "@/lib/db-paging";
import { CampaignPlansSetupError, checkPlans, launchPlans, type LaunchPlan } from "@/lib/campaign-plan-store";
import {
  MAX_OWN_STEPS,
  REMINDER_LATE_DAYS,
  isOwnKey,
  isStepKey,
  planDue,
  type DueReminder,
  type ReminderEntry,
  type StepRecord,
} from "@/lib/campaign-plan-launch";

const check = checkPlans;

const COLUMNS = "key, title, due_date, note, done_at, done_by, created_by, created_at, updated_at";

type Row = {
  key: string;
  title: string | null;
  due_date: string | null;
  note: string | null;
  done_at: string | null;
  done_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

function stepRecord(r: Row): StepRecord {
  return {
    key: r.key,
    text: r.title,
    date: r.due_date,
    note: r.note ?? "",
    doneAt: r.done_at,
    doneBy: r.done_by,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type Actor = { id: string | null; email: string | null };

// A plan's saved steps.
export async function stepRecords(ownerId: string, planId: string): Promise<StepRecord[]> {
  const { data, error } = await createAdminClient()
    .from("campaign_plan_steps")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("created_at", { ascending: true })
    .limit(1000);
  check(error);
  return ((data ?? []) as Row[]).map(stepRecord);
}

// Saves part of a step (a tick, a note): one of the app's steps gets its row
// now if it has none; one of the team's own must still be there. Null: the
// team's step was removed.
async function saveStep(ownerId: string, planId: string, key: string, fields: Record<string, unknown>): Promise<StepRecord | null> {
  if (!isStepKey(key)) return null;
  const db = createAdminClient();
  const now = new Date().toISOString();
  if (isOwnKey(key)) {
    const { data, error } = await db
      .from("campaign_plan_steps")
      .update({ ...fields, updated_at: now })
      .eq("owner_id", ownerId)
      .eq("plan_id", planId)
      .eq("key", key)
      .select(COLUMNS)
      .maybeSingle();
    check(error);
    return data ? stepRecord(data as Row) : null;
  }
  const { data, error } = await db
    .from("campaign_plan_steps")
    .upsert({ plan_id: planId, owner_id: ownerId, key, ...fields, updated_at: now }, { onConflict: "plan_id,key" })
    .select(COLUMNS)
    .single();
  check(error);
  return stepRecord(data as Row);
}

// Ticks a step (who, when), or takes the tick back.
export function tickStep(ownerId: string, planId: string, key: string, done: boolean, by: Actor): Promise<StepRecord | null> {
  const fields = done
    ? { done_at: new Date().toISOString(), done_by: by.email, done_by_id: by.id }
    : { done_at: null, done_by: null, done_by_id: null };
  return saveStep(ownerId, planId, key, fields);
}

export function noteStep(ownerId: string, planId: string, key: string, note: string): Promise<StepRecord | null> {
  return saveStep(ownerId, planId, key, { note });
}

export class TooManyStepsError extends Error {
  constructor() {
    super(`A plan takes up to ${MAX_OWN_STEPS} steps of the team's own.`);
    this.name = "TooManyStepsError";
  }
}

// Adds one of the team's own steps (a dated one is a reminder). Counted before
// and again once it's saved: steps added at once can't pass the limit
// together (both of two added at the very limit may be refused).
export async function addOwnStep(
  ownerId: string,
  planId: string,
  step: { key: string; title: string; date: string | null; note: string },
  by: Actor
): Promise<StepRecord> {
  const db = createAdminClient();
  const ownSteps = async () => {
    const { count, error } = await db
      .from("campaign_plan_steps")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("plan_id", planId)
      .like("key", "own:%");
    check(error);
    return count ?? 0;
  };
  if ((await ownSteps()) >= MAX_OWN_STEPS) throw new TooManyStepsError();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("campaign_plan_steps")
    .insert({
      plan_id: planId,
      owner_id: ownerId,
      key: step.key,
      title: step.title,
      due_date: step.date,
      note: step.note,
      created_by: by.email,
      created_at: now,
      updated_at: now,
    })
    .select(COLUMNS)
    .single();
  check(error);
  if ((await ownSteps()) > MAX_OWN_STEPS) {
    await removeOwnStep(ownerId, planId, step.key);
    throw new TooManyStepsError();
  }
  return stepRecord(data as Row);
}

// Changes one of the team's own steps. Null: it was removed.
export function editOwnStep(ownerId: string, planId: string, key: string, step: { title: string; date: string | null }): Promise<StepRecord | null> {
  if (!isOwnKey(key)) return Promise.resolve(null);
  return saveStep(ownerId, planId, key, { title: step.title, due_date: step.date });
}

// Removes one of the team's own steps. False: it was gone.
export async function removeOwnStep(ownerId: string, planId: string, key: string): Promise<boolean> {
  if (!isOwnKey(key) || !isStepKey(key)) return false;
  const { data, error } = await createAdminClient()
    .from("campaign_plan_steps")
    .delete()
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("key", key)
    .select("id");
  check(error);
  return Boolean(data?.length);
}

export type PlanLaunchState = { done: Set<string>; own: ReminderEntry[] };

type TickRow = { id: string; plan_id: string; key: string };
type OwnRow = { id: string; plan_id: string; key: string; title: string | null; due_date: string | null; done_at: string | null };

// What the reminders due by `today` (up to a week late) need of these plans'
// saved steps, for the sidebar's count, the plans list and the daily email:
// the ticked steps of each plan with one of the app's reminders in those days,
// and the team's own steps dated in them. Only those rows, 100 plans a
// request and a page at a time.
export async function launchStates(
  ownerId: string,
  plans: Pick<LaunchPlan, "id" | "reminders">[],
  today: string
): Promise<Map<string, PlanLaunchState>> {
  const out = new Map<string, PlanLaunchState>();
  const stateOf = (id: string): PlanLaunchState => {
    let s = out.get(id);
    if (!s) {
      s = { done: new Set<string>(), own: [] };
      out.set(id, s);
    }
    return s;
  };
  const from = addDays(today, -REMINDER_LATE_DAYS);
  const db = createAdminClient();
  const withDue = plans.filter((p) => p.reminders.some((r) => r.date >= from && r.date <= today)).map((p) => p.id);
  for (const ids of chunked(withDue)) {
    const rows = await allRows<TickRow>(
      (after) =>
        paged(
          db.from("campaign_plan_steps").select("id, plan_id, key").eq("owner_id", ownerId).in("plan_id", ids).not("done_at", "is", null),
          after
        ),
      check
    );
    for (const r of rows) stateOf(r.plan_id).done.add(r.key);
  }
  for (const ids of chunked(plans.map((p) => p.id))) {
    const rows = await allRows<OwnRow>(
      (after) =>
        paged(
          db
            .from("campaign_plan_steps")
            .select("id, plan_id, key, title, due_date, done_at")
            .eq("owner_id", ownerId)
            .in("plan_id", ids)
            .like("key", "own:%")
            .gte("due_date", from)
            .lte("due_date", today),
          after
        ),
      check
    );
    for (const r of rows) {
      const s = stateOf(r.plan_id);
      if (r.done_at) s.done.add(r.key);
      if (r.title && r.due_date && isOwnKey(r.key)) s.own.push({ key: r.key, date: r.due_date, text: r.title });
    }
  }
  return out;
}

// The launch reminders due by `today` (up to a week late) that nobody ticked,
// per approved or live plan of these clients that has any; none before the
// launch steps are set up. For the sidebar's count, the plans list and the
// daily email.
export async function dueByPlan(ownerId: string, clientIds: string[], today: string): Promise<{ plan: LaunchPlan; due: DueReminder[] }[]> {
  try {
    const plans = await launchPlans(ownerId, clientIds);
    const states = await launchStates(ownerId, plans, today);
    return plans.flatMap((plan) => {
      const due = planDue(plan.reminders, states.get(plan.id), today);
      return due.length ? [{ plan, due }] : [];
    });
  } catch (err) {
    if (err instanceof CampaignPlansSetupError) return [];
    throw err;
  }
}
