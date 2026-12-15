import { isNonprofit, profileOf } from "@/lib/onboarding";
import type { ClientRecord } from "@/lib/clients";
import type { PlanOrg } from "@/lib/campaign-plan-checks";
import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { recordActivity } from "@/lib/activity-store";
import {
  MAX_PLANS_PER_CLIENT,
  MAX_PLAN_BYTES,
  TITLE_CHARS,
  applyPlanOp,
  cleanLine,
  cleanPlan,
  emptyPlan,
  isPlanStatus,
  parsePlanOp,
  planBytes,
  shiftPlanYears,
  type Plan,
} from "@/lib/campaign-plans";
import {
  CampaignPlansSetupError,
  addPlanEvent,
  countPlans,
  deletePlan,
  getPlan,
  insertPlanWithin,
  listPlans,
  planEvents,
  savePlanContent,
  setPlanStatus,
} from "@/lib/campaign-plan-store";
import { openCommentCounts } from "@/lib/campaign-plan-review-store";
import { dueByPlan } from "@/lib/campaign-plan-launch-store";
import { reminderToday } from "@/lib/campaign-plan-launch";
import { todayUtc } from "@/lib/dates";

export const maxDuration = 60;

const noStore = { headers: { "cache-control": "no-store" } };

// A client's plans (newest change first), with the launch reminders due by
// `today` (the browser's date), or one plan with its steps (`id`). Any team
// member who can see the client; not on shared links. Plans read no Google
// data: their campaigns are typed here.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const params = new URL(req.url).searchParams;
  try {
    const id = params.get("id");
    if (id) {
      const rec = await getPlan(me.id, client.id, id, me.sessionUserId);
      if (!rec) return NextResponse.json({ error: "This plan was deleted, or it isn't this client's." }, { status: 404 });
      return NextResponse.json({ plan: rec, events: await planEvents(me.id, rec.id), client: { name: client.name, slug: client.slug, org: planOrg(client) } }, noStore);
    }
    const plans = await listPlans(me.id, client.id, MAX_PLANS_PER_CLIENT, me.sessionUserId);
    // Open comment threads, and those the client wrote last, per plan sent;
    // the approved and live plans' reminders due.
    const [counts, due] = await Promise.all([
      openCommentCounts(
        me.id,
        plans.filter((p) => p.sentVersion !== null).map((p) => p.id)
      ),
      dueByPlan(me.id, [client.id], reminderToday(params.get("today"), todayUtc())),
    ]);
    const dueOf = new Map(due.map((d) => [d.plan.id, d.due]));
    for (const p of plans) {
      const c = counts.get(p.id);
      if (c) {
        p.openComments = c.open;
        p.newComments = c.needsTeam;
      }
      p.due = dueOf.get(p.id) ?? [];
    }
    return NextResponse.json({ plans, max: MAX_PLANS_PER_CLIENT }, noStore);
  } catch (err) {
    return failure(err, "load the campaign plans");
  }
}

// A new plan (analysts and admins, JSON only): blank with a title and dates,
// or a copy of one of the client's plans (`from`), its dates moved a year
// later with `nextYear`.
export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const title = cleanLine(body.title, TITLE_CHARS);
  if (!title) return NextResponse.json({ error: "Give the plan a title." }, { status: 400 });
  const full = () =>
    NextResponse.json({ error: `This client has ${MAX_PLANS_PER_CLIENT} plans, the most it can have. Delete old ones first.` }, { status: 400 });
  try {
    if ((await countPlans(me.id, client.id)) >= MAX_PLANS_PER_CLIENT) return full();
    let plan: Plan;
    let copiedFrom: string | null = null;
    const nextYear = body.nextYear === true;
    if (typeof body.from === "string") {
      const source = await getPlan(me.id, client.id, body.from);
      if (!source) return NextResponse.json({ error: "The plan to copy was deleted." }, { status: 404 });
      copiedFrom = source.title;
      plan = cleanPlan({ ...(nextYear ? shiftPlanYears(source.plan, 1) : source.plan), title });
    } else {
      plan = emptyPlan({
        title,
        subtitle: typeof body.subtitle === "string" ? body.subtitle : "",
        startDate: typeof body.startDate === "string" ? body.startDate : null,
        endDate: typeof body.endDate === "string" ? body.endDate : null,
        // The browser sends the currency of the client's latest plan; USD otherwise.
        currency: typeof body.currency === "string" ? body.currency : undefined,
      });
    }
    const rec = await insertPlanWithin(me.id, client.id, plan, me.email || null);
    if (!rec) return full();
    const note = copiedFrom ? `Copied from "${copiedFrom}"${nextYear ? ", dates moved a year later" : ""}.` : null;
    await addPlanEvent(me.id, rec.id, { kind: "created", note }, { id: me.sessionUserId, email: me.email || null });
    recordActivity(me, "plans.created", { title: rec.title, copiedFrom, datesMoved: Boolean(copiedFrom) && nextYear }, client);
    return NextResponse.json({ plan: rec }, noStore);
  } catch (err) {
    return failure(err, "create the plan");
  }
}

// One change to a plan (analysts and admins, JSON only): `op`, an edit to one
// section that carries the section as it was read (409 with the plan as it is
// now when someone changed that section since), or `status` with the status
// it was read in (`expectedStatus`).
export async function PATCH(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.id !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const id = body.id;
  const by = me.email || null;
  try {
    if (body.status !== undefined) {
      if (!isPlanStatus(body.status) || !isPlanStatus(body.expectedStatus)) return NextResponse.json({ error: "Invalid status." }, { status: 400 });
      const rec = await getPlan(me.id, client.id, id);
      if (!rec) return gone();
      if (rec.status !== body.expectedStatus) {
        return NextResponse.json({ error: "Someone changed this plan's status since you opened it.", code: "conflict", plan: rec }, { status: 409 });
      }
      if (rec.status === body.status) return NextResponse.json({ plan: rec }, noStore);
      const saved = await setPlanStatus(me.id, client.id, id, rec.status, body.status, by, rec.sentVersion);
      if (!saved) return NextResponse.json({ error: "Someone changed this plan's status since you opened it.", code: "conflict" }, { status: 409 });
      await addPlanEvent(me.id, id, { kind: "status", fromStatus: rec.status, toStatus: saved.status }, { id: me.sessionUserId, email: by });
      recordActivity(me, "plans.status", { title: saved.title, from: rec.status, to: saved.status }, client);
      return NextResponse.json({ plan: saved }, noStore);
    }

    const op = parsePlanOp(body.op);
    if (!op) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    // Saves only go through while the plan is as read: another save in between
    // means reading it again and checking this edit against that.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const rec = await getPlan(me.id, client.id, id);
      if (!rec) return gone();
      const result = applyPlanOp(rec.plan, op);
      if (!result.ok) {
        const status = result.code === "conflict" || result.code === "gone" ? 409 : 400;
        return NextResponse.json({ error: result.error, code: result.code, plan: rec }, { status });
      }
      if (planBytes(result.plan) > MAX_PLAN_BYTES) {
        return NextResponse.json({ error: "This plan is too big to save. Move some campaigns into a second plan." }, { status: 413 });
      }
      const saved = await savePlanContent(me.id, client.id, id, result.plan, by, rec.updatedAt);
      if (saved) return NextResponse.json({ plan: saved }, noStore);
    }
    return NextResponse.json({ error: "Others are saving this plan right now. Try again in a moment.", code: "busy" }, { status: 409 });
  } catch (err) {
    return failure(err, "save the plan");
  }
}

// Deletes a plan and its steps (analysts and admins, JSON only).
export async function DELETE(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.id !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  try {
    const rec = await getPlan(me.id, client.id, body.id);
    if (!rec || !(await deletePlan(me.id, client.id, rec.id))) return gone();
    recordActivity(me, "plans.deleted", { title: rec.title, status: rec.status }, client);
    return NextResponse.json({ ok: true }, noStore);
  } catch (err) {
    return failure(err, "delete the plan");
  }
}

function gone(): NextResponse {
  return NextResponse.json({ error: "This plan was deleted.", code: "deleted" }, { status: 404 });
}

function failure(err: unknown, what: string): NextResponse {
  if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Campaign plans: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}

// What the plan's sector warnings read about the client (Onboarding page).
function planOrg(client: ClientRecord): PlanOrg {
  const p = profileOf(client);
  return { sector: p.sector, nonprofit: isNonprofit(p) };
}
