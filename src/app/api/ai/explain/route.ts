import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { clientParam } from "@/lib/clients";
import { rateLimit, sweepExpired } from "@/lib/rate-limit";
import {
  AiSetupError,
  getAnswer,
  latestAnswer,
  listAnswers,
  saveAnswer,
  spendSince,
  type AiAnswerRow,
} from "@/lib/ai-answers-store";
import {
  aiDataText,
  answerCacheKey,
  cleanAnswer,
  firstPrompt,
  followUpPrompt,
  isFreshAnswer,
  monthlyBudget,
  monthStartIso,
  normalizeFilterQs,
  SYSTEM_PROMPT,
  usageCost,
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

const MODEL = "claude-opus-5-5";
// Thinking counts toward this; low effort keeps both short.
const MAX_TOKENS = 4096;
// Questions per person per minute (saved answers count too).
const RATE_LIMIT = 10;

// stale: about days GA4 was still filling in, and old enough that asking
// again gives a fresh answer.
function publicAnswer(r: AiAnswerRow, isAdmin: boolean, cached = false, stale = false) {
  return {
    id: r.id,
    parentId: r.parent_id,
    question: r.question,
    answer: r.answer,
    askedBy: r.asked_by,
    createdAt: r.created_at,
    cached,
    stale,
    ...(isAdmin ? { cost: Number(r.cost_usd) || 0 } : {}),
  };
}

async function monthUsage(ownerId: string): Promise<{ spent: number; cap: number }> {
  const cap = monthlyBudget(process.env.AI_MONTHLY_BUDGET_USD);
  const spent = await spendSince(ownerId, monthStartIso(new Date()));
  return { spent: Math.round(spent * 10_000) / 10_000, cap };
}

function failure(err: unknown, signal: AbortSignal) {
  if (err instanceof AiSetupError) return NextResponse.json({ error: err.message, setup: true }, { status: 503 });
  const f = explainFailure(err, signal);
  return NextResponse.json({ error: f.error }, { status: f.status });
}

// Saved answers about one card's metric, dates and filters (no GA4, no AI),
// plus this month's AI spend for admins.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (url.searchParams.has("share")) return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  try {
    const client = await resolveClient(me.id, clientParam(request));
    const { metric, period } = parseAsk(url.searchParams.get("metric"), url.searchParams.get("start"), url.searchParams.get("end"));
    const isAdmin = atLeast(me.role, "admin");
    const rows = await listAnswers(me.id, client.id, {
      metric,
      start: period.start,
      end: period.end,
      filters: normalizeFilterQs(url.searchParams.toString()),
    });
    const now = new Date();
    return NextResponse.json({
      configured: Boolean(process.env.ANTHROPIC_API_KEY),
      answers: rows.map((r) => publicAnswer(r, isAdmin, false, !isFreshAnswer(r.created_at, period.end, now))),
      usage: isAdmin ? await monthUsage(me.id) : null,
    });
  } catch (err) {
    return failure(err, request.signal);
  }
}

// Ask Claude about one card's metric and period: "what caused this" or a
// follow-up question. A saved answer to the same thing is returned at no cost.
export async function POST(request: Request) {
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
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (question.length > 500) return NextResponse.json({ error: "Keep the question under 500 characters." }, { status: 400 });
  const parentId = typeof body.parentId === "string" && body.parentId ? body.parentId : null;
  if (parentId && !question) return NextResponse.json({ error: "Type a question." }, { status: 400 });

  try {
    const { metric, period } = parseAsk(body.metric, body.start, body.end);
    const client = await resolveClient(me.id, clientParam(request));
    const f = await explainFilters(me.id, client, typeof body.filters === "string" ? body.filters : "");
    const parent = parentId ? await getAnswer(me.id, client.id, parentId) : null;
    if (parentId && (!parent || parent.metric !== metric || parent.start_date !== period.start || parent.end_date !== period.end)) {
      throw new ExplainError(400, "That earlier answer is about a different metric or period.");
    }
    const isAdmin = atLeast(me.role, "admin");
    const cacheKey = createHash("sha256")
      .update(answerCacheKey({ metric, start: period.start, end: period.end, filters: f.filtersQs, exclude: f.exclude, question, parentId }))
      .digest("hex");

    // Asked before: the saved answer, free.
    const hit = await latestAnswer(me.id, client.id, cacheKey);
    if (hit && isFreshAnswer(hit.created_at, period.end, new Date())) {
      return NextResponse.json({ answer: publicAnswer(hit, isAdmin, true), usage: isAdmin ? await monthUsage(me.id) : null });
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
    const text = aiDataText({
      drivers: data.drivers,
      filters: f.filtersQs,
      botRules: data.botRules,
      botFilterOn: data.botFilterOn,
      ads: data.ads,
      links: data.links,
      today: todayUtc(),
    });
    const prompt = question ? followUpPrompt(text, parent?.answer ?? null, question) : firstPrompt(text);

    // Not tied to the browser's request: if the person closes the panel, the
    // answer still finishes, is saved (and its cost counted) for next time.
    const anthropic = new Anthropic({ apiKey, maxRetries: 1, timeout: 50_000 });
    let message: Anthropic.Beta.Messages.BetaMessage;
    try {
      message = await anthropic.beta.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        // If Claude declines on safety grounds, Anthropic retries on a fallback
        // model by itself (both attempts are in usage.iterations).
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: prompt }],
      });
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) {
        return NextResponse.json({ error: "Claude is busy right now. Try again in a minute." }, { status: 429 });
      }
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        console.error("Ask AI: Anthropic rejected the API key:", err.status);
        return NextResponse.json({ error: "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY." }, { status: 502 });
      }
      if (err instanceof Anthropic.APIError) {
        console.error("Ask AI: Anthropic error:", err.status, err.message.slice(0, 200));
        return NextResponse.json({ error: "Claude couldn't answer right now. Try again shortly." }, { status: 502 });
      }
      throw err;
    }

    const cost = usageCost(message.usage, MODEL);
    const answer = cleanAnswer(
      message.content
        .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
    );
    const status: AiAnswerRow["status"] = message.stop_reason === "refusal" ? "refused" : answer ? "ok" : "cut";
    const finalText = status === "ok" && message.stop_reason === "max_tokens" ? `${answer} (cut short)` : answer;
    let saved: AiAnswerRow | null = null;
    try {
      saved = await saveAnswer({
        owner_id: me.id,
        client_id: client.id,
        parent_id: parent?.id ?? null,
        cache_key: cacheKey,
        metric,
        start_date: period.start,
        end_date: period.end,
        filters: f.filtersQs,
        question: question || null,
        answer: status === "ok" ? finalText : "",
        status,
        model: message.model || MODEL,
        input_tokens: cost.inputTokens,
        output_tokens: cost.outputTokens,
        cost_usd: cost.costUsd,
        asked_by: me.email || null,
      });
    } catch (err) {
      console.error("Ask AI: couldn't save the answer:", err instanceof Error ? err.message : "unknown");
    }
    if (status === "refused") {
      return NextResponse.json({ error: "Claude declined to answer this one. Try asking it another way." }, { status: 422 });
    }
    if (status === "cut") {
      return NextResponse.json({ error: "The AI ran out of room before answering. Try again." }, { status: 502 });
    }
    const usage = isAdmin ? await monthUsage(me.id).catch(() => null) : null;
    if (!saved) {
      // Answered but not saved: show it anyway (it can't be followed up on).
      return NextResponse.json({
        answer: { id: null, parentId: parent?.id ?? null, question: question || null, answer: finalText, askedBy: me.email || null, createdAt: new Date().toISOString(), cached: false },
        usage,
      });
    }
    return NextResponse.json({ answer: publicAnswer(saved, isAdmin), usage });
  } catch (err) {
    return failure(err, request.signal);
  }
}
