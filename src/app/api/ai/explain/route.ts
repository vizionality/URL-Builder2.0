import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { clientParam } from "@/lib/clients";
import { rateLimit, sweepExpired } from "@/lib/rate-limit";
import {
  AiSetupError,
  getAnswer,
  latestAnswer,
  listCardAnswers,
  saveAnswer,
  type AiAnswerRow,
} from "@/lib/ai-answers-store";
import { aiMonthUsage } from "@/lib/ai-budget";
import {
  adsLine,
  aiDataText,
  answerCacheKey,
  clean,
  cleanAnswer,
  explainMetric,
  firstPrompt,
  formatPeriod,
  isExplainMetric,
  isFreshAnswer,
  isSettled,
  normalizeFilterQs,
  questionPrompt,
  SYSTEM_PROMPT,
  usageCost,
  type EarlierAnswer,
} from "@/lib/explain";
import {
  ExplainError,
  explainContext,
  explainFailure,
  explainFilters,
  loadExplain,
  parseAsk,
  parseFocus,
  resolveClient,
  todayUtc,
} from "@/lib/explain-ga4";

// GA4 reports plus one Claude call.
export const maxDuration = 60;
// Claude is stopped this long before Vercel's limit, so what the answer cost is
// always saved; and isn't asked at all with less time than this left.
const SAVE_MARGIN_MS = 8_000;
const MIN_ANSWER_MS = 10_000;

const MODEL = "claude-opus-5-5";
// Thinking counts toward this; low effort keeps both short.
const MAX_TOKENS = 4096;
// Questions per person per minute (saved answers count too).
const RATE_LIMIT = 10;
// Dashboard card ids ("monthly", "c.line.views", ...).
const WIDGET_ID = /^[\w.:|~@-]{1,100}$/;

const NDJSON = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" };

// stale: about days GA4 was still filling in, and old enough that asking
// again gives a fresh answer.
function publicAnswer(r: AiAnswerRow, isAdmin: boolean, o: { cached?: boolean; stale?: boolean } = {}) {
  return {
    id: r.id,
    parentId: r.parent_id,
    question: r.question,
    answer: r.answer,
    metric: r.metric,
    start: r.start_date,
    end: r.end_date,
    askedBy: r.asked_by,
    createdAt: r.created_at,
    cached: o.cached ?? false,
    stale: o.stale ?? false,
    ...(isAdmin ? { cost: Number(r.cost_usd) || 0 } : {}),
  };
}

// Shared with Content: one budget for the account's AI calls.
const monthUsage = (ownerId: string) => aiMonthUsage(ownerId);

function failure(err: unknown, signal: AbortSignal) {
  if (err instanceof AiSetupError) return NextResponse.json({ error: err.message, setup: true }, { status: 503 });
  const f = explainFailure(err, signal);
  return NextResponse.json({ error: f.error }, { status: f.status });
}

function anthropicFailure(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "Claude is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("Ask AI: Anthropic rejected the API key:", err.status);
    return "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.APIError) console.error("Ask AI: Anthropic error:", err.status, err.message.slice(0, 200));
  else console.error("Ask AI: answer failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return "Claude couldn't answer right now. Try again shortly.";
}

// One card's chat with the dashboard's filters (no GA4, no AI), oldest first,
// plus this month's AI spend for admins.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (url.searchParams.has("share")) return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  try {
    const client = await resolveClient(me.id, clientParam(request));
    const widgetId = url.searchParams.get("widget") ?? "";
    if (!WIDGET_ID.test(widgetId)) throw new ExplainError(400, "Unknown card.");
    const isAdmin = atLeast(me.role, "admin");
    const rows = await listCardAnswers(me.id, client.id, widgetId, normalizeFilterQs(url.searchParams.toString()));
    const now = new Date();
    return NextResponse.json({
      configured: Boolean(process.env.ANTHROPIC_API_KEY),
      answers: rows.reverse().map((r) => publicAnswer(r, isAdmin, { stale: !isFreshAnswer(r.created_at, r.end_date, now) })),
      usage: isAdmin ? await monthUsage(me.id) : null,
    });
  } catch (err) {
    return failure(err, request.signal);
  }
}

// Ask Claude about one card's metric and period, as a stream of JSON lines:
// "numbers" (the free GA4 comparison it reads), "text" pieces as Claude
// writes, then "done" with the saved answer, or "error". Two kinds of ask:
// explain (a suggested period: what caused this change) or a typed question,
// which follows on from the chat's previous answer (parentId). A saved answer
// to the same thing comes back at no cost.
export async function POST(request: Request) {
  const deadline = Date.now() + maxDuration * 1000 - SAVE_MARGIN_MS;
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (new URL(request.url).searchParams.has("share")) {
    return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  }

  sweepExpired();
  const limit = rateLimit(`ai-explain:${me.sessionUserId}`, RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many questions in a minute. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const explain = body.explain === true;
  const question = explain || typeof body.question !== "string" ? "" : body.question.trim();
  if (question.length > 500) return NextResponse.json({ error: "Keep the question under 500 characters." }, { status: 400 });
  if (!explain && !question) return NextResponse.json({ error: "Type a question." }, { status: 400 });
  // What the chat showed for a suggested period, kept to show it again.
  const label = explain && typeof body.label === "string" ? clean(body.label, 200) || null : null;
  const parentId = !explain && typeof body.parentId === "string" && body.parentId ? body.parentId : null;
  const widgetId = typeof body.widgetId === "string" && WIDGET_ID.test(body.widgetId) ? body.widgetId : null;

  try {
    const { metric, period } = parseAsk(body.metric, body.start, body.end);
    const client = await resolveClient(me.id, clientParam(request));
    const f = await explainFilters(me.id, client, typeof body.filters === "string" ? body.filters : "");
    const parent = parentId ? await getAnswer(me.id, client.id, parentId) : null;
    if (parentId && !parent) throw new ExplainError(400, "That earlier answer is gone. Ask again.");
    const isAdmin = atLeast(me.role, "admin");
    const cacheKey = createHash("sha256")
      .update(answerCacheKey({ metric, start: period.start, end: period.end, filters: f.filtersQs, exclude: f.exclude, question, parentId: parent?.id ?? null }))
      .digest("hex");
    const row = {
      owner_id: me.id,
      client_id: client.id,
      parent_id: parent?.id ?? null,
      cache_key: cacheKey,
      widget_id: widgetId,
      metric,
      start_date: period.start,
      end_date: period.end,
      filters: f.filtersQs,
      question: explain ? label : question,
      asked_by: me.email || null,
    };

    // Asked before: the saved answer, free. Asked on another card, it's added
    // to this card's chat at no cost (settled days only, so a copy never
    // stretches how long an answer about recent days is reused).
    const now = new Date();
    const hit = await latestAnswer(me.id, client.id, cacheKey);
    if (hit && isFreshAnswer(hit.created_at, period.end, now)) {
      let shown = hit;
      if (widgetId && hit.widget_id !== widgetId && isSettled(period.end, now)) {
        shown = await saveAnswer({ ...row, answer: hit.answer, status: "ok", model: hit.model, input_tokens: 0, output_tokens: 0, cost_usd: 0 })
          .catch(() => hit);
      }
      const done = { type: "done", answer: publicAnswer(shown, isAdmin, { cached: true }), usage: isAdmin ? await monthUsage(me.id) : null };
      return new Response(`${JSON.stringify(done)}\n`, { headers: NDJSON });
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new ExplainError(501, "AI answers aren't set up on the server yet.");
    const before = await monthUsage(me.id);
    if (before.spent >= before.cap) {
      return NextResponse.json(
        { error: `This account has used its AI budget for the month ($${before.cap.toFixed(2)}). It resets on the 1st.`, code: "budget" },
        { status: 429 }
      );
    }

    // The app does the digging; Claude only reads the summary.
    const ctx = await explainContext(me.id, client, f, request.signal);
    const data = await loadExplain(ctx, me.id, metric, period, parseFocus(body.focus, metric));
    const today = todayUtc();
    const text = aiDataText({
      drivers: data.drivers,
      filters: f.filtersQs,
      botRules: data.botRules,
      botFilterOn: data.botFilterOn,
      ads: data.ads,
      links: data.links,
      today,
    });
    let earlier: EarlierAnswer | null = null;
    if (parent && parent.status === "ok" && parent.answer) {
      const same = parent.metric === metric && parent.start_date === period.start && parent.end_date === period.end;
      const metricLabel = isExplainMetric(parent.metric) ? explainMetric(parent.metric).label : parent.metric;
      earlier = {
        question: parent.question,
        answer: parent.answer,
        about: same ? null : `${metricLabel}, ${formatPeriod({ start: parent.start_date, end: parent.end_date }, today)}`,
      };
    }
    const prompt = explain ? firstPrompt(text) : questionPrompt(text, question, earlier);
    const numbers = { ...data, adsLine: data.ads ? adsLine(data.ads, data.drivers.baseline) : null };

    // From here the answer streams. It isn't tied to the browser: if the
    // person closes the chat, the answer still finishes and is saved (and its
    // cost counted) for next time.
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
    const save = async (m: { answer: string; status: AiAnswerRow["status"]; model: string; usage: Parameters<typeof usageCost>[0] }) => {
      const cost = usageCost(m.usage, MODEL);
      try {
        return await saveAnswer({
          ...row,
          answer: m.answer,
          status: m.status,
          model: m.model,
          input_tokens: cost.inputTokens,
          output_tokens: cost.outputTokens,
          cost_usd: cost.costUsd,
        });
      } catch (err) {
        console.error("Ask AI: couldn't save the answer:", err instanceof Error ? err.message : "unknown");
        return null;
      }
    };

    const work = (async () => {
      send({ type: "numbers", explain: numbers });
      if (deadline - Date.now() < MIN_ANSWER_MS) {
        send({ type: "error", error: "Gathering the numbers took too long to leave Claude time to answer. Try again." });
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
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: prompt }],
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
          await save({ answer: "", status: "cut", model: partial.model || MODEL, usage: { ...used, output_tokens: output, iterations: null } });
        }
        send({ type: "error", error: outOfTime ? "Claude took too long to answer. Try again." : anthropicFailure(err) });
        return;
      } finally {
        clearTimeout(timer);
      }

      // With a fallback part way through, the text continues in a new block.
      const answer = cleanAnswer(
        message.content
          .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("")
      );
      const status: AiAnswerRow["status"] = message.stop_reason === "refusal" ? "refused" : answer ? "ok" : "cut";
      const finalText = status === "ok" && message.stop_reason === "max_tokens" ? `${answer} (cut short)` : answer;
      const saved = await save({ answer: status === "ok" ? finalText : "", status, model: message.model || MODEL, usage: message.usage });
      if (status === "refused") return send({ type: "error", error: "Claude declined to answer this one. Try asking it another way." });
      if (status === "cut") return send({ type: "error", error: "The AI ran out of room before answering. Try again." });
      const usage = isAdmin ? await monthUsage(me.id).catch(() => null) : null;
      // Answered but not saved: shown anyway (the next question can't follow on from it).
      const shown = saved
        ? publicAnswer(saved, isAdmin)
        : { id: null, parentId: row.parent_id, question: row.question, answer: finalText, metric, start: period.start, end: period.end, askedBy: row.asked_by, createdAt: new Date().toISOString(), cached: false, stale: false };
      send({ type: "done", answer: shown, usage });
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
  } catch (err) {
    return failure(err, request.signal);
  }
}
