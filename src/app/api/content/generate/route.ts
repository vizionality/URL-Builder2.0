import Anthropic from "@anthropic-ai/sdk";
import { randomBytes } from "node:crypto";
import { after, NextResponse } from "next/server";
import { atLeast } from "@/lib/roles";
import { rateLimit, sweepExpired } from "@/lib/rate-limit";
import { aiMonthUsage } from "@/lib/ai-budget";
import { usageCost } from "@/lib/explain";
import {
  EMPTY_VOICE,
  MAX_BODY,
  SYSTEM_PROMPT,
  briefText,
  matchPillars,
  parseDrafts,
  parseGenerateInput,
  randomTag,
  utmContentFor,
  type GeneratedDraft,
  type Voice,
} from "@/lib/content";
import { contentContext, contentFailure } from "@/lib/content-api";
import { generationOf, getVoice, saveGeneration, type GenerationRow } from "@/lib/content-store";

// One Claude call, streamed.
export const maxDuration = 60;
// Claude is stopped this long before Vercel's limit, so what it wrote so far
// (and what it cost) is always saved.
const SAVE_MARGIN_MS = 8_000;

const MODEL = "claude-opus-5-5";
// Thinking counts toward this; low effort keeps both short.
const MAX_TOKENS = 8000;
// Requests per person per minute.
const RATE_LIMIT = 10;

const NDJSON = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" };

function anthropicFailure(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "Claude is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("Content: Anthropic rejected the API key:", err.status);
    return "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.APIError) console.error("Content: Anthropic error:", err.status, err.message.slice(0, 200));
  else console.error("Content: drafts failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return "Claude couldn't write drafts right now. Try again shortly.";
}

// Claude writes 1 to 3 drafts of a LinkedIn or Facebook post in the client's
// brand voice, as a stream of JSON lines: "start" (each draft's utm_content,
// so the page can show tagged links as the text comes in), "text" pieces as
// Claude writes, then "done" with the saved drafts, or "error". The drafts and
// their cost are saved even if the page is closed part way.
export async function POST(req: Request) {
  const deadline = Date.now() + maxDuration * 1000 - SAVE_MARGIN_MS;
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;

  sweepExpired();
  const limit = rateLimit(`content-generate:${me.sessionUserId}`, RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests in a minute. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  let voice: Voice;
  try {
    voice = (await getVoice(me.id, client.id)) ?? EMPTY_VOICE;
  } catch (err) {
    return contentFailure(err, "load the brand voice");
  }
  const parsed = parseGenerateInput(body, voice, new Date());
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const input = parsed.input;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "AI drafts aren't set up on the server yet." }, { status: 501 });
  const before = await aiMonthUsage(me.id).catch(() => null);
  if (!before) return NextResponse.json({ error: "Couldn't check the AI budget. Try again." }, { status: 500 });
  if (before.spent >= before.cap) {
    return NextResponse.json(
      { error: `This account has used its AI budget for the month ($${before.cap.toFixed(2)}). It resets on the 1st.`, code: "budget" },
      { status: 429 }
    );
  }

  const isAdmin = atLeast(me.role, "admin");
  const utmContents = Array.from({ length: input.count }, () => utmContentFor(input.platform, input.topic, randomTag(randomBytes(5))));
  const prompt = briefText({ input, voice, client: { name: client.name, domain: client.domain } });

  // From here the drafts stream. They aren't tied to the browser: if the
  // person leaves, they still finish and are saved (and their cost counted).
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
  const save = async (m: { drafts: GeneratedDraft[]; status: GenerationRow["status"]; model: string; usage: Parameters<typeof usageCost>[0] }) => {
    const cost = usageCost(m.usage, MODEL);
    try {
      return await saveGeneration({
        owner_id: me.id,
        client_id: client.id,
        user_id: me.sessionUserId,
        platform: input.platform,
        topic: input.topic,
        link_url: input.linkUrl,
        campaign: input.campaign,
        drafts: m.drafts,
        status: m.status,
        model: m.model,
        input_tokens: cost.inputTokens,
        output_tokens: cost.outputTokens,
        cost_usd: cost.costUsd,
        created_by: me.email || null,
      });
    } catch (err) {
      console.error("Content: couldn't save the drafts:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      return null;
    }
  };

  // The finished drafts in Claude's text, each with its tagged link's utm_content.
  const draftsIn = (text: string): GeneratedDraft[] =>
    parseDrafts(text)
      .filter((d) => d.complete && d.body)
      .slice(0, input.count)
      .map((d, i) => ({ angle: d.angle, body: d.body.slice(0, MAX_BODY), pillars: matchPillars(d.pillars, voice.pillars), utmContent: utmContents[i] }));
  const deliver = async (drafts: GeneratedDraft[], saved: GenerationRow | null) => {
    const usage = isAdmin ? await aiMonthUsage(me.id).catch(() => null) : null;
    // Written but not saved: shown anyway (it just won't be there after a reload).
    const generation = saved
      ? generationOf(saved)
      : { id: null, platform: input.platform, topic: input.topic, linkUrl: input.linkUrl, campaign: input.campaign, drafts, createdBy: me.email || null, createdAt: new Date().toISOString() };
    send({ type: "done", generation, usage });
  };

  const work = (async () => {
    send({ type: "start", platform: input.platform, linkUrl: input.linkUrl, campaign: input.campaign, utmContents });
    const anthropic = new Anthropic({ apiKey, maxRetries: 1, timeout: 50_000 });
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
      const usage = partial
        ? { ...partial.usage, output_tokens: Math.max(partial.usage.output_tokens ?? 0, Math.ceil(streamed.length / 4)), iterations: null }
        : null;
      // Out of time: keep the drafts Claude had finished.
      const finished = outOfTime ? draftsIn(streamed) : [];
      if (finished.length && usage) {
        return deliver(finished, await save({ drafts: finished, status: "ok", model: partial?.model || MODEL, usage }));
      }
      if (usage) await save({ drafts: [], status: "cut", model: partial?.model || MODEL, usage });
      send({ type: "error", error: outOfTime ? "Claude took too long to finish a draft. Try again, or ask for fewer drafts." : anthropicFailure(err) });
      return;
    } finally {
      clearTimeout(timer);
    }

    // With a fallback part way through, the text continues in a new block.
    const text = message.content
      .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const drafts = draftsIn(text);
    const status: GenerationRow["status"] = message.stop_reason === "refusal" ? "refused" : drafts.length ? "ok" : "cut";
    const saved = await save({ drafts: status === "ok" ? drafts : [], status, model: message.model || MODEL, usage: message.usage });
    if (status === "refused") return send({ type: "error", error: "Claude declined to write this one. Try another topic or wording." });
    if (status === "cut") return send({ type: "error", error: "Claude ran out of room before finishing a draft. Try again." });
    await deliver(drafts, saved);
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
