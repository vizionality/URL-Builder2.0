import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { todayUtc } from "@/lib/dates";
import { GOAL_METRICS, goalsFor, isMonth, monthInRange, monthOf, parseGoalInput, valuesOf } from "@/lib/goals";
import { recordActivity } from "@/lib/activity-store";
import { donationsCurrencyFor, goalsEdit, goalsView, saveCurrencyFor } from "@/lib/goals-progress";
import { isNonprofit, profileOf } from "@/lib/onboarding";
import { GoalsSetupError, goalRows, saveGoalRow } from "@/lib/goals-store";

export const maxDuration = 60;

const noStore = { headers: { "cache-control": "no-store" } };

// A month's goals and how they're pacing (`month`, default the current one in
// the client's time zone), or with `edit=1` only the goals in effect for the
// editor. Any team member who can see the client; not on shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const params = new URL(req.url).searchParams;
  const month = params.get("month");
  const current = monthOf(todayUtc());
  if (month != null && (!isMonth(month) || !monthInRange(month, current, 1))) {
    return NextResponse.json({ error: "Invalid month." }, { status: 400 });
  }
  try {
    const rows = await goalRows(me.id, client.id);
    if (params.get("edit") === "1") return NextResponse.json(await goalsEdit(me.id, client, rows, month ?? current), noStore);
    return NextResponse.json(await goalsView({ ownerId: me.id, client, rows, month, signal: req.signal }), noStore);
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    return failure(err, "load the goals");
  }
}

// Saves a month's goals (analysts and admins, JSON only). They carry over to
// later months until changed; empty goals end the ones before. The save sends
// the version of that month it read (`expectedUpdatedAt`, null when it had
// none): if someone saved since, 409 with what's there now.
export async function PUT(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const input = parseGoalInput(body, monthOf(todayUtc()));
  if ("error" in input) return NextResponse.json({ error: input.error }, { status: 400 });
  const nonprofit = isNonprofit(profileOf(client));
  const v = input.values;
  if (!nonprofit && (v.raised != null || v.newDonors != null || v.formSubmissions != null || v.newSupporters != null)) {
    return NextResponse.json({ error: "Donation and form goals are for nonprofit clients." }, { status: 400 });
  }
  const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : null;
  try {
    const rows = await goalRows(me.id, client.id);
    const own = rows.find((r) => r.month === input.month) ?? null;
    const changedSince = async () =>
      NextResponse.json(
        {
          error: "Someone changed these goals since you opened them. Check them and save again.",
          edit: await goalsEdit(me.id, client, await goalRows(me.id, client.id), input.month),
        },
        { status: 409 }
      );
    if ((own?.updatedAt ?? null) !== expected) return await changedSince();
    const inEffect = valuesOf(goalsFor(rows, input.month));
    const currency = await saveCurrencyFor(me.id, client.id, goalsFor(rows, input.month));
    const donationsCurrency = nonprofit ? await donationsCurrencyFor(me.id, client.id, goalsFor(rows, input.month)) : null;
    // The write itself checks the version too, so two saves at once can't both
    // go through.
    if (!(await saveGoalRow(me.id, client.id, input.month, input.values, currency, me.email || null, expected, donationsCurrency))) {
      return await changedSince();
    }
    if (GOAL_METRICS.some((m) => (inEffect[m] ?? null) !== (input.values[m] ?? null))) {
      recordActivity(me, "reports.goals_saved", { month: input.month, goals: input.values, currency, donationsCurrency }, client);
    }
    return NextResponse.json({ edit: await goalsEdit(me.id, client, await goalRows(me.id, client.id), input.month, currency) }, noStore);
  } catch (err) {
    return failure(err, "save the goals");
  }
}

function failure(err: unknown, what: string): NextResponse {
  if (err instanceof GoalsSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Goals: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}
