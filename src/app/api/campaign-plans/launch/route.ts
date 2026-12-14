import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { recordActivity } from "@/lib/activity-store";
import { cleanStepDate, cleanStepNote, cleanStepText, isOwnKey, isStepKey, ownKey, planSteps, type StepRecord } from "@/lib/campaign-plan-launch";
import { CampaignPlansSetupError, getPlan, type PlanRecord } from "@/lib/campaign-plan-store";
import { TooManyStepsError, addOwnStep, editOwnStep, noteStep, removeOwnStep, stepRecords, tickStep } from "@/lib/campaign-plan-launch-store";

export const maxDuration = 60;

const noStore = { headers: { "cache-control": "no-store" } };

// A plan's launch steps as saved: each tick (who, when), each note and the
// team's own steps. The Launch tab lists them with the steps the app works out
// from the plan (launchItems). Any team member who can see the client; not on
// shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  try {
    const rec = await getPlan(me.id, client.id, new URL(req.url).searchParams.get("id") ?? "");
    if (!rec) return gone();
    return NextResponse.json({ records: await stepRecords(me.id, rec.id) }, noStore);
  } catch (err) {
    return failure(err, "load the launch steps");
  }
}

// A change to a plan's launch steps (analysts and admins, JSON only), by `action`:
// - tick: `key`, `done` (true or false); who and when are saved with it.
// - note: `key`, `note` (empty removes it).
// - add: one of the team's own steps, `title` and an optional `date` (then
//   it's a reminder) and `note`.
// - edit: one of the team's own steps (`key`), its `title` and `date`.
// - remove: one of the team's own steps (`key`).
// The plan's own steps are the ones it lists now (planSteps); one it no longer
// has answers 409 "gone", as does one of the team's steps someone removed.
export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.id !== "string") return invalid();
  const by = { id: me.sessionUserId, email: me.email || null };
  const action = body.action;
  try {
    const rec = await getPlan(me.id, client.id, body.id);
    if (!rec) return gone();
    const record = (r: StepRecord) => NextResponse.json({ record: r }, noStore);
    const log = (step: string, change: "done" | "undone" | "added" | "edited" | "removed" | "note") =>
      recordActivity(me, "plans.launch_step", { title: rec.title, step, change }, client);

    if (action === "add") {
      const title = cleanStepText(body.title);
      if (!title) return NextResponse.json({ error: "Write what needs doing." }, { status: 400 });
      const date = body.date === null || body.date === undefined || body.date === "" ? null : cleanStepDate(body.date);
      if (body.date && !date) return NextResponse.json({ error: "Pick a valid day." }, { status: 400 });
      const added = await addOwnStep(me.id, rec.id, { key: ownKey(), title, date, note: cleanStepNote(body.note) }, by);
      log(title, "added");
      return record(added);
    }

    if (!isStepKey(body.key)) return invalid();
    const key = body.key;
    const saved = (await stepRecords(me.id, rec.id)).find((r) => r.key === key) ?? null;
    const text = stepText(rec, key, saved);
    if (text === null) {
      return NextResponse.json({ error: "That step isn't in the plan any more. Reload to see its steps now.", code: "gone" }, { status: 409 });
    }

    if (action === "tick") {
      if (typeof body.done !== "boolean") return invalid();
      // Already as asked: keep who ticked it and when.
      if (saved && Boolean(saved.doneAt) === body.done) return record(saved);
      if (!saved && !body.done) return NextResponse.json({ record: null }, noStore);
      const r = await tickStep(me.id, rec.id, key, body.done, by);
      if (!r) return stepGone();
      log(text, body.done ? "done" : "undone");
      return record(r);
    }

    if (action === "note") {
      const note = cleanStepNote(body.note);
      if ((saved?.note ?? "") === note) return NextResponse.json({ record: saved }, noStore);
      const r = await noteStep(me.id, rec.id, key, note);
      if (!r) return stepGone();
      log(text, "note");
      return record(r);
    }

    if (action === "edit" || action === "remove") {
      if (!isOwnKey(key) || !saved) return stepGone();
      if (action === "remove") {
        if (!(await removeOwnStep(me.id, rec.id, key))) return stepGone();
        log(text, "removed");
        return NextResponse.json({ ok: true }, noStore);
      }
      const title = cleanStepText(body.title);
      if (!title) return NextResponse.json({ error: "Write what needs doing." }, { status: 400 });
      const date = body.date === null || body.date === undefined || body.date === "" ? null : cleanStepDate(body.date);
      if (body.date && !date) return NextResponse.json({ error: "Pick a valid day." }, { status: 400 });
      if (saved.text === title && saved.date === date) return record(saved);
      const r = await editOwnStep(me.id, rec.id, key, { title, date });
      if (!r) return stepGone();
      log(title, "edited");
      return record(r);
    }

    return invalid();
  } catch (err) {
    if (err instanceof TooManyStepsError) return NextResponse.json({ error: err.message }, { status: 400 });
    return failure(err, "save the step");
  }
}

// A step's text: the plan's step with that key, or the team's own step as
// saved. Null: the plan no longer has it, or the team's step was removed.
function stepText(rec: PlanRecord, key: string, saved: StepRecord | null): string | null {
  if (isOwnKey(key)) return saved?.text ?? null;
  return planSteps(rec.plan).find((s) => s.key === key)?.text ?? null;
}

function invalid(): NextResponse {
  return NextResponse.json({ error: "Invalid request." }, { status: 400 });
}

function gone(): NextResponse {
  return NextResponse.json({ error: "This plan was deleted.", code: "deleted" }, { status: 404 });
}

function stepGone(): NextResponse {
  return NextResponse.json({ error: "Someone removed that step. Reload to see the steps now.", code: "gone" }, { status: 409 });
}

function failure(err: unknown, what: string): NextResponse {
  if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Campaign plans: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}
