import Anthropic from "@anthropic-ai/sdk";
import { after, NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { atLeast } from "@/lib/roles";
import { rateLimit } from "@/lib/rate-limit";
import { todayUtc } from "@/lib/dates";
import { aiMonthUsage } from "@/lib/ai-budget";
import { AiUsageSetupError, recordAiUsage } from "@/lib/ai-usage-store";
import { usageCost } from "@/lib/explain";
import {
  REPORT_SYSTEM_PROMPT,
  cleanSummary,
  isReportMonth,
  parseSummaryText,
  reportDataText,
  summaryPrompt,
  type MonthlyReport,
} from "@/lib/client-report";
import { loadReport } from "@/lib/client-report-data";
import { ReportsSetupError, deleteSummary, getSummary, saveSummary } from "@/lib/client-report-store";
import { recordActivity } from "@/lib/activity-store";

// The month's numbers plus one Claude call.
export const maxDuration = 60;
// Claude is stopped this long before Vercel's limit, so what the call cost is
// always recorded; and isn't asked at all with less time than this left.
const SAVE_MARGIN_MS = 8_000;
const MIN_ANSWER_MS = 10_000;

const MODEL = "claude-opus-5-5";
// Thinking counts toward this; low effort keeps both short.
const MAX_TOKENS = 4096;
// Summaries per person per minute.
const RATE_LIMIT = 5;

const NDJSON = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" };
const noStore = { headers: { "cache-control": "no-store" } };

const CONFLICT = "Someone changed this summary since you opened it. Check theirs and try again.";

function failure(err: unknown, what: string): NextResponse {
  if (err instanceof ReportsSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Report summary: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}

function anthropicFailure(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "Claude is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("Report summary: Anthropic rejected the API key:", err.status);
    return "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.APIError) console.error("Report summary: Anthropic error:", err.status, err.message.slice(0, 200));
  else console.error("Report summary: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return "Claude couldn't write the summary right now. Try again shortly.";
}

const monthOf = (v: unknown): string | null => (isReportMonth(v, todayUtc()) ? v : null);
const expectedOf = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const hasNumbers = (r: MonthlyReport) => r.ga4.state === "ok" || r.gsc.state === "ok" || r.ads.state === "ok" || r.posts.posts.length > 0;

// The month's saved summary (null: none yet), whether Claude is set up, and
// for admins this month's AI spend. Any team member who can see the client.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const month = monthOf(new URL(req.url).searchParams.get("month"));
  if (!month) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  try {
    const summary = await getSummary(me.id, client.id, month);
    const usage = atLeast(me.role, "admin") ? await aiMonthUsage(me.id).catch(() => null) : null;
    return NextResponse.json({ configured: Boolean(process.env.ANTHROPIC_API_KEY), summary, usage }, noStore);
  } catch (err) {
    return failure(err, "load the summary");
  }
}

// Has Claude write the month's summary from the report's numbers (analysts
// and admins, JSON only), as a stream of JSON lines: "text" pieces as Claude
// writes, then "done" with the saved summary, or "error". It replaces the
// month's summary only while it is as the person last read it
// (`expectedUpdatedAt`, null when there was none). Counts against the
// account's monthly AI budget, refused or cut short too.
export async function POST(req: Request) {
  const deadline = Date.now() + maxDuration * 1000 - SAVE_MARGIN_MS;
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const month = monthOf(body.month);
  if (!month) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  const expected = expectedOf(body.expectedUpdatedAt);

  const limit = rateLimit(`report-summary:${me.sessionUserId}`, RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many summaries in a minute. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "AI summaries aren't set up on the server yet." }, { status: 501 });

  let report: MonthlyReport;
  let data: string;
  try {
    const saved = await getSummary(me.id, client.id, month);
    if ((saved?.updatedAt ?? null) !== expected) return NextResponse.json({ error: CONFLICT, summary: saved }, { status: 409 });
    const before = await aiMonthUsage(me.id);
    if (before.spent >= before.cap) {
      return NextResponse.json(
        { error: `This account has used its AI budget for the month ($${before.cap.toFixed(2)}). It resets on the 1st.`, code: "budget" },
        { status: 429 }
      );
    }
    // The app gathers and compares the numbers; Claude only reads the summary of them.
    const loaded = await loadReport({ ownerId: me.id, client, month, ai: true, signal: req.signal });
    if (!loaded) {
      return NextResponse.json({ error: "This month's report starts after its first full day.", code: "not_started" }, { status: 400 });
    }
    if (!hasNumbers(loaded.report)) {
      return NextResponse.json(
        { error: "There are no numbers to summarize yet. Connect GA4, Search Console or Google Ads for this client first." },
        { status: 400 }
      );
    }
    report = loaded.report;
    data = reportDataText(loaded.report, loaded.extras);
  } catch (err) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    return failure(err, "write the summary");
  }
  const isAdmin = atLeast(me.role, "admin");

  // From here the summary streams. It isn't tied to the browser: if the page
  // closes, Claude still finishes, and the summary is saved and its cost counted.
  const enc = new TextEncoder();
  let ctl: ReadableStreamDefaultController<Uint8Array> | null = null;
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      ctl = c;
    },
    cancel() {
      open = false;
    },
  });
  const send = (o: Record<string, unknown>) => {
    if (!open || !ctl) return;
    try {
      ctl.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
    } catch {
      open = false;
    }
  };
  const record = async (m: { status: "ok" | "refused" | "cut"; model: string; usage: Parameters<typeof usageCost>[0] }) => {
    const cost = usageCost(m.usage, MODEL);
    try {
      await recordAiUsage({
        owner_id: me.id,
        user_id: me.sessionUserId,
        feature: "report_summary",
        status: m.status,
        model: m.model,
        input_tokens: cost.inputTokens,
        output_tokens: cost.outputTokens,
        cost_usd: cost.costUsd,
      });
    } catch (err) {
      // The summary still goes back; the budget just misses this call.
      if (err instanceof AiUsageSetupError) console.warn(err.message);
      else console.error("Report summary: couldn't record the cost:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    }
  };

  const work = (async () => {
    if (deadline - Date.now() < MIN_ANSWER_MS) {
      send({ type: "error", error: "Gathering the numbers took too long to leave Claude time to write. Try again." });
      return;
    }
    const anthropic = new Anthropic({ apiKey, maxRetries: 1, timeout: 45_000 });
    let streamed = "";
    const s = anthropic.beta.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      // If Claude declines on safety grounds, Anthropic retries on a fallback
      // model by itself, on the same stream (both attempts are in usage.iterations).
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: REPORT_SYSTEM_PROMPT,
      messages: [{ role: "user", content: summaryPrompt(data) }],
    });
    s.on("text", (delta) => {
      streamed += delta;
      send({ type: "text", text: delta });
    });
    let outOfTime = false;
    const timer = setTimeout(() => {
      outOfTime = true;
      s.abort();
    }, Math.max(0, deadline - Date.now()));
    let message: Anthropic.Beta.Messages.BetaMessage;
    try {
      message = await s.finalMessage();
    } catch (err) {
      // Cut off part way: count what it used so far against the budget.
      const partial = s.currentMessage;
      if (partial) {
        const used = partial.usage;
        const output = Math.max(used.output_tokens ?? 0, Math.ceil(streamed.length / 4));
        await record({ status: "cut", model: partial.model || MODEL, usage: { ...used, output_tokens: output, iterations: null } });
      }
      send({ type: "error", error: outOfTime ? "Claude took too long to write the summary. Try again." : anthropicFailure(err) });
      return;
    } finally {
      clearTimeout(timer);
    }

    // With a fallback part way through, the text continues in a new block.
    const text = cleanSummary(
      message.content
        .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("")
    );
    const status = message.stop_reason === "refusal" ? "refused" : text ? "ok" : "cut";
    await record({ status, model: message.model || MODEL, usage: message.usage });
    if (status === "refused") return send({ type: "error", error: "Claude declined to write this summary. Try again, or write your own." });
    if (status === "cut") return send({ type: "error", error: "Claude ran out of room before writing the summary. Try again." });
    const finalText = message.stop_reason === "max_tokens" ? `${text} (cut short)` : text;
    let saved;
    try {
      saved = await saveSummary(
        me.id,
        client.id,
        month,
        { kind: "generated", summary: finalText, dataThrough: report.periods.current.end, by: me.email || null },
        expected
      );
    } catch (err) {
      console.error("Report summary: couldn't save:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      return send({ type: "error", error: "Claude wrote the summary but it couldn't be saved. Try again." });
    }
    if (!saved) {
      return send({ type: "error", error: "Someone saved a summary while Claude was writing, so theirs is kept.", code: "conflict" });
    }
    recordActivity(me, "reports.summary_written", { month }, client);
    const usage = isAdmin ? await aiMonthUsage(me.id).catch(() => null) : null;
    send({ type: "done", summary: saved, usage });
  })()
    .catch((err) => send({ type: "error", error: anthropicFailure(err) }))
    .finally(() => {
      if (!open || !ctl) return;
      open = false;
      try {
        ctl.close();
      } catch {
        // Already closed by the browser.
      }
    });
  after(work);
  return new Response(stream, { headers: NDJSON });
}

// Saves a summary someone wrote or edited (analysts and admins, JSON only),
// while it is as they last read it (`expectedUpdatedAt`, null when there was
// none): if someone saved since, 409 with theirs.
export async function PATCH(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const month = monthOf(body.month);
  if (!month) return NextResponse.json({ error: "Pick a month." }, { status: 400 });
  const text = parseSummaryText(body.summary);
  if (typeof text !== "string") return NextResponse.json({ error: text.error }, { status: 400 });
  try {
    const expected = expectedOf(body.expectedUpdatedAt);
    const saved = await saveSummary(me.id, client.id, month, { kind: "edited", summary: text, by: me.email || null }, expected);
    if (!saved) return NextResponse.json({ error: CONFLICT, summary: await getSummary(me.id, client.id, month) }, { status: 409 });
    recordActivity(me, "reports.summary_edited", { month, first: expected === null }, client);
    return NextResponse.json({ summary: saved }, noStore);
  } catch (err) {
    return failure(err, "save the summary");
  }
}

// Removes the month's summary (analysts and admins, JSON only), while it is
// as the person last read it.
export async function DELETE(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const month = monthOf(body.month);
  const expected = expectedOf(body.expectedUpdatedAt);
  if (!month || !expected) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  try {
    if (!(await deleteSummary(me.id, client.id, month, expected))) {
      return NextResponse.json({ error: CONFLICT, summary: await getSummary(me.id, client.id, month) }, { status: 409 });
    }
    recordActivity(me, "reports.summary_removed", { month }, client);
    return NextResponse.json({ summary: null }, noStore);
  } catch (err) {
    return failure(err, "remove the summary");
  }
}
