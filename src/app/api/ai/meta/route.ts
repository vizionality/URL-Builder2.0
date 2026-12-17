import Anthropic from "@anthropic-ai/sdk";
import { after, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { addDays, daysBetween, isIsoDate } from "@/lib/dates";
import { aiMonthUsage } from "@/lib/ai-budget";
import { AiUsageSetupError, recordAiUsage } from "@/lib/ai-usage-store";
import { cleanAnswer, cutUsage, usageCost } from "@/lib/explain";
import { pickScope } from "@/lib/google-ads-report";
import { buildMetaReport, META_METRICS, type MetaMetricId } from "@/lib/meta-report";
import { buildWhereWho } from "@/lib/meta-where-who";
import { META_SYSTEM_PROMPT, metaExplainText, metaPrompt } from "@/lib/meta-explain";
import {
  BREAKDOWN_RETENTION_DAYS,
  MetaSetupError,
  linkedMetaAccounts,
  metaBreakdownRows,
  metaFirstDays,
  metaReportRows,
  metaSyncStates,
} from "@/lib/meta-store";

export const maxDuration = 60;
const SAVE_MARGIN_MS = 8_000;
const MIN_ANSWER_MS = 10_000;
const MODEL = "claude-opus-5-5";
const MAX_TOKENS = 4096;
const RATE_LIMIT = 10;
const MAX_DAYS = 366;

const NDJSON = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" };

function anthropicFailure(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "VizionIQ is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("Meta Ask AI: Anthropic rejected the API key:", err.status);
    return "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.APIError) console.error("Meta Ask AI: Anthropic error:", err.status, err.message.slice(0, 200));
  else console.error("Meta Ask AI: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return "VizionIQ couldn't answer right now. Try again shortly.";
}

const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

// Ask AI on the Meta Ads tab (any team member, not share links, JSON only):
// the app gathers the synced Meta numbers for the card's metric and dates
// (never a Meta request), then one Claude call streams the answer back as JSON
// lines: `text` pieces, then `done` or `error`. Not saved; counts against the
// account's monthly AI budget (ai_usage feature `meta_explain`).
export async function POST(req: Request) {
  const deadline = Date.now() + maxDuration * 1000 - SAVE_MARGIN_MS;
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (new URL(req.url).searchParams.has("share")) return NextResponse.json({ error: "Not available on shared links." }, { status: 403 });
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const metric = META_METRICS.find((m) => m.id === body?.metric)?.id as MetaMetricId | undefined;
  const start = typeof body?.start === "string" && isIsoDate(body.start) ? body.start : null;
  const end = typeof body?.end === "string" && isIsoDate(body.end) ? body.end : null;
  if (!metric || !start || !end || start > end || daysBetween(start, end) >= MAX_DAYS) {
    return NextResponse.json({ error: "Pick a metric and a range of up to a year." }, { status: 400 });
  }
  const question = str(body?.question, 500);
  const earlier = str(body?.earlier, 2000);

  const limit = rateLimit(`meta-ask:${me.sessionUserId}`, RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many questions in a minute. Wait a moment and try again." }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Ask AI isn't set up on the server yet." }, { status: 501 });

  let data: string;
  try {
    const before = await aiMonthUsage(me.id);
    if (before.spent >= before.cap) {
      return NextResponse.json({ error: `This account has used its AI budget for the month ($${before.cap.toFixed(2)}). It resets on the 1st.`, code: "budget" }, { status: 429 });
    }
    const linked = await linkedMetaAccounts(me.id, client.id);
    if (!linked.length) return NextResponse.json({ error: "No Meta ad accounts are linked to this client." }, { status: 400 });
    const states = await metaSyncStates(me.id, linked.map((a) => a.id));
    const scope = pickScope(
      linked.map((a) => ({ customerId: a.id, currencyCode: a.currency })),
      { account: str(body?.account, 40), currency: typeof body?.currency === "string" ? body.currency : null }
    );
    const ids = scope.customerIds.filter((id) => states.some((s) => s.ad_account_id === id && s.synced_at));
    if (!ids.length) return NextResponse.json({ error: "The ad accounts haven't synced yet." }, { status: 400 });
    const firsts = await metaFirstDays(me.id, ids);
    const dataStart = [...firsts.values()].sort().pop() ?? null;
    const len = daysBetween(start, end) + 1;
    const prev = { start: addDays(start, -len), end: addDays(start, -1) };
    const rows = await metaReportRows(me.id, ids, dataStart && dataStart > prev.start ? dataStart : prev.start, end);
    const now = buildMetaReport(rows, { start, end, prevStart: prev.start, prevEnd: prev.end, dataStart });
    const then = buildMetaReport(rows, { start: prev.start, end: prev.end, prevStart: prev.start, prevEnd: prev.end, dataStart });
    // Placements, ages and regions are kept 120 days.
    const keepFrom = addDays(end, -BREAKDOWN_RETENTION_DAYS + 1);
    const ww = async (p: { start: string; end: string }) =>
      p.start >= keepFrom ? buildWhereWho(await metaBreakdownRows(me.id, ids, p.start, p.end).catch(() => [])) : null;
    const [wwNow, wwBefore] = await Promise.all([ww({ start, end }), ww(prev)]);
    const empty = (w: Awaited<ReturnType<typeof ww>>) => (w && w.segments.placement.length + w.segments.age_gender.length + w.segments.region.length > 0 ? w : null);
    data = metaExplainText({
      client: client.name,
      accounts: ids.length,
      currency: scope.currency || null,
      metric,
      period: { start, end },
      before: prev,
      totals: { now: now.totals, before: now.previous },
      days: now.daily,
      campaigns: { now: now.campaigns, before: now.previous ? then.campaigns : [] },
      whereWho: { now: empty(wwNow), before: empty(wwBefore) },
      dataStart,
    });
  } catch (err) {
    if (err instanceof MetaSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
    console.error("Meta Ask AI: couldn't gather the numbers:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't read the Meta numbers. Try again." }, { status: 500 });
  }
  const isAdmin = atLeast(me.role, "admin");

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
        feature: "meta_explain",
        status: m.status,
        model: m.model,
        input_tokens: cost.inputTokens,
        output_tokens: cost.outputTokens,
        cost_usd: cost.costUsd,
      });
      return cost.costUsd;
    } catch (err) {
      if (err instanceof AiUsageSetupError) console.warn(err.message);
      else console.error("Meta Ask AI: couldn't record the cost:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      return cost.costUsd;
    }
  };

  const work = (async () => {
    if (deadline - Date.now() < MIN_ANSWER_MS) {
      send({ type: "error", error: "Gathering the numbers took too long to leave VizionIQ time to answer. Try again." });
      return;
    }
    const anthropic = new Anthropic({ apiKey, maxRetries: 1, timeout: 45_000 });
    const s = anthropic.beta.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: META_SYSTEM_PROMPT,
      messages: [{ role: "user", content: metaPrompt(data, question, earlier) }],
    });
    s.on("text", (delta) => send({ type: "text", text: delta }));
    let outOfTime = false;
    const timer = setTimeout(() => {
      outOfTime = true;
      s.abort();
    }, Math.max(0, deadline - Date.now()));
    let message: Anthropic.Beta.Messages.BetaMessage;
    try {
      message = await s.finalMessage();
    } catch (err) {
      const partial = s.currentMessage;
      if (partial) await record({ status: "cut", model: partial.model || MODEL, usage: cutUsage(partial, MAX_TOKENS) });
      send({ type: "error", error: outOfTime ? "VizionIQ took too long to answer. Try again." : anthropicFailure(err) });
      return;
    } finally {
      clearTimeout(timer);
    }
    const text = cleanAnswer(
      message.content
        .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("")
    );
    const status = message.stop_reason === "refusal" ? "refused" : text ? "ok" : "cut";
    const cost = await record({ status, model: message.model || MODEL, usage: message.usage });
    if (status === "refused") return send({ type: "error", error: "VizionIQ declined to answer this. Try asking another way." });
    if (status === "cut") return send({ type: "error", error: "VizionIQ ran out of room before answering. Try again." });
    const usage = isAdmin ? await aiMonthUsage(me.id).catch(() => null) : null;
    send({ type: "done", answer: message.stop_reason === "max_tokens" ? `${text} (cut short)` : text, data, ...(isAdmin ? { cost, usage } : {}) });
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
