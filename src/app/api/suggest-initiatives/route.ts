import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { rateLimit, sweepExpired } from "@/lib/rate-limit";
import { aiMonthUsage } from "@/lib/ai-budget";
import { AiUsageSetupError, recordAiUsage } from "@/lib/ai-usage-store";
import { usageCost } from "@/lib/explain";
import { MAX_DESCRIPTION, SUGGEST_SYSTEM, initiativeNames, suggestPrompt } from "@/lib/initiatives";

// One short Claude call.
export const maxDuration = 60;

const MODEL = "claude-opus-5-5";
// Thinking counts toward this; low effort keeps both short.
const MAX_TOKENS = 2000;
// Requests per person per minute.
const RATE_LIMIT = 10;

function anthropicFailure(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "Claude is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("Suggestions: Anthropic rejected the API key:", err.status);
    return "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.APIError) console.error("Suggestions: Anthropic error:", err.status, err.message.slice(0, 200));
  else console.error("Suggestions: request failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return "Claude couldn't suggest names right now. Try again shortly.";
}

// Campaign Creator: Claude suggests 3 to 5 snake_case initiative names for a
// campaign description. Analysts and up; counted against the account's
// monthly AI budget (shared with Ask AI and Content) and rate-limited per
// person.
export async function POST(req: Request) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;

  sweepExpired();
  const limit = rateLimit(`suggest-initiatives:${me.sessionUserId}`, RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests in a minute. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const raw = body && typeof body === "object" ? (body as { description?: unknown }).description : undefined;
  const description = typeof raw === "string" ? raw.trim() : "";
  if (!description) return NextResponse.json({ error: "Describe the campaign first." }, { status: 400 });
  if (description.length > MAX_DESCRIPTION) {
    return NextResponse.json({ error: `Keep the description under ${MAX_DESCRIPTION.toLocaleString("en-US")} characters.` }, { status: 400 });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "AI suggestions aren't set up on the server yet." }, { status: 501 });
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
      // If Claude declines on safety grounds, Anthropic retries on a fallback
      // model by itself (both attempts are in usage.iterations).
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: SUGGEST_SYSTEM,
      messages: [{ role: "user", content: suggestPrompt(description) }],
    });
  } catch (err) {
    return NextResponse.json({ error: anthropicFailure(err) }, { status: 502 });
  }

  const refused = message.stop_reason === "refusal";
  const text = message.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const suggestions = refused ? [] : initiativeNames(text);
  const cost = usageCost(message.usage, MODEL);
  try {
    await recordAiUsage({
      owner_id: me.id,
      user_id: me.sessionUserId,
      feature: "initiative_suggestions",
      status: refused ? "refused" : suggestions.length ? "ok" : "cut",
      model: message.model || MODEL,
      input_tokens: cost.inputTokens,
      output_tokens: cost.outputTokens,
      cost_usd: cost.costUsd,
    });
  } catch (err) {
    // The suggestions still go back; the budget just misses this call.
    if (err instanceof AiUsageSetupError) console.warn(err.message);
    else console.error("Suggestions: couldn't record the cost:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  }
  if (refused) {
    return NextResponse.json({ error: "Claude declined to suggest names for this one. Try describing the campaign another way." }, { status: 422 });
  }
  return NextResponse.json({ suggestions });
}
