import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { rateLimit } from "@/lib/rate-limit";
import { isJsonRequest } from "@/lib/request-guard";
import { aiMonthUsage } from "@/lib/ai-budget";
import { AiUsageSetupError, recordAiUsage } from "@/lib/ai-usage-store";
import { usageCost } from "@/lib/explain";
import { CHART_SYSTEM, MAX_CHART_REQUEST, chartAnswer, chartPrompt } from "@/lib/ai-chart";

// One short Claude call.
export const maxDuration = 60;

const MODEL = "claude-opus-5-5";
// Thinking counts toward this; low effort keeps both short.
const MAX_TOKENS = 2000;
// Requests per person per minute.
const RATE_LIMIT = 10;

function anthropicFailure(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "VizionIQ is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("AI chart: Anthropic rejected the API key:", err.status);
    return "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.APIError) console.error("AI chart: Anthropic error:", err.status, err.message.slice(0, 200));
  else console.error("AI chart: request failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return "VizionIQ couldn't pick a chart right now. Try again shortly.";
}

// Ask AI for a chart (a dashboard's empty space): Claude picks a chart from the
// dashboard's own menu for what the person typed; the browser adds that card.
// Only the request and the menu go to Claude, never GA4 data. Analysts and up;
// counted against the account's monthly AI budget and rate-limited per person.
export async function POST(req: Request) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;

  const limit = rateLimit(`ai-chart:${me.sessionUserId}`, RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests in a minute. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const body = (await req.json().catch(() => null)) as { request?: unknown } | null;
  const request = typeof body?.request === "string" ? body.request.trim() : "";
  if (!request) return NextResponse.json({ error: "Describe the chart you want." }, { status: 400 });
  if (request.length > MAX_CHART_REQUEST) {
    return NextResponse.json({ error: `Keep it under ${MAX_CHART_REQUEST} characters.` }, { status: 400 });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "AI isn't set up on the server yet." }, { status: 501 });
  const before = await aiMonthUsage(me.id).catch(() => null);
  if (!before) return NextResponse.json({ error: "Couldn't check the AI budget. Try again." }, { status: 500 });
  if (before.spent >= before.cap) {
    return NextResponse.json(
      { error: `This account has used its AI budget for the month ($${before.cap.toFixed(2)}). It resets on the 1st.`, code: "budget" },
      { status: 429 }
    );
  }

  const anthropic = new Anthropic({ apiKey, maxRetries: 1, timeout: 25_000 });
  let message: Anthropic.Beta.Messages.BetaMessage;
  try {
    message = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: CHART_SYSTEM,
      messages: [{ role: "user", content: chartPrompt(request) }],
    });
  } catch (err) {
    return NextResponse.json({ error: anthropicFailure(err) }, { status: 502 });
  }

  const refused = message.stop_reason === "refusal";
  const text = message.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const answer = refused ? null : chartAnswer(text);
  const cost = usageCost(message.usage, MODEL);
  try {
    await recordAiUsage({
      owner_id: me.id,
      user_id: me.sessionUserId,
      feature: "dashboard_chart",
      status: refused ? "refused" : answer?.ok ? "ok" : "cut",
      model: message.model || MODEL,
      input_tokens: cost.inputTokens,
      output_tokens: cost.outputTokens,
      cost_usd: cost.costUsd,
    });
  } catch (err) {
    if (err instanceof AiUsageSetupError) console.warn(err.message);
    else console.error("AI chart: couldn't record the cost:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  }
  if (!answer) return NextResponse.json({ error: "VizionIQ declined this one. Try describing the chart another way." }, { status: 422 });
  if (!answer.ok) return NextResponse.json({ error: answer.message, code: "cannot" }, { status: 422 });
  return NextResponse.json({ pick: answer.pick });
}
