import Anthropic from "@anthropic-ai/sdk";
import { audienceNames } from "@/lib/audience-names";
import type { AudienceNames } from "@/lib/audiences";
import { after, NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { atLeast } from "@/lib/roles";
import { rateLimit } from "@/lib/rate-limit";
import { todayUtc } from "@/lib/dates";
import { aiMonthUsage } from "@/lib/ai-budget";
import { AiUsageSetupError, recordAiUsage, type AiUsageRow } from "@/lib/ai-usage-store";
import { cutUsage, usageCost, type UsageLike } from "@/lib/explain";
import { recordActivity } from "@/lib/activity-store";
import { ContentSetupError, getVoice } from "@/lib/content-store";
import { EMPTY_VOICE, type Voice } from "@/lib/content";
import type { ClientRecord } from "@/lib/clients";
import type { AppUser } from "@/lib/team";
import {
  EXAMPLE_CHARS,
  IMPORT_CHARS,
  INSTRUCTION_CHARS,
  REWRITE_VALUE_CHARS,
  SYSTEM,
  adLinesOverLimit,
  applyAdFixes,
  applyAssetFixes,
  assetLimitsApply,
  assetLinesOverLimit,
  assetsWithKnownLinks,
  briefText,
  campaignForClaude,
  campaignFromClaude,
  campaignTask,
  cleanBrief,
  contextText,
  detailsForClaude,
  detailsFromClaude,
  extrasFromClaude,
  fillCampaign,
  fillGroup,
  fixTask,
  fixesFromClaude,
  givenLinks,
  groupForClaude,
  groupFromClaude,
  groupRewriteFromClaude,
  groupTask,
  groupWithKnownLinks,
  jsonObjects,
  jsonReply,
  keepKnownLink,
  outlineTask,
  outlineToPlan,
  planText,
  planWithKnownLinks,
  rewriteTask,
  rewriteTooBig,
  voiceText,
  type PlanSource,
} from "@/lib/campaign-plan-ai";
import {
  BRIEF_CHARS,
  MAX_PLANS_PER_CLIENT,
  MAX_PLAN_BYTES,
  applyPlanOp,
  campaignSettings,
  cleanCampaignSettings,
  cleanCurrency,
  cleanDetails,
  cleanGroup,
  cleanLine,
  cleanText,
  planBytes,
  stableJson,
  type PlanOp,
} from "@/lib/campaign-plans";
import { CampaignPlansSetupError, addPlanEvent, countPlans, getPlan, insertPlanWithin, savePlanContent, type PlanRecord } from "@/lib/campaign-plan-store";
import { PICKS_INTRO, PICK_GROUPS_PER_CALL, applyPicks, maxImagesFor, pickGroups, pickTask, picksFromClaude } from "@/lib/campaign-plan-images";
import { pickSources, planCandidates, smallImages } from "@/lib/plan-image-files";

// One Claude call per request, so each fits the limit: the outline of a new
// plan (drafted from a brief or imported from a document), then the copy of
// one ad group or one campaign's negatives and assets at a time, images from
// the Media Library for some ad groups, a rewrite of one section, or the
// lines over their limits.
export const maxDuration = 60;
// Claude is stopped this long before Vercel's limit, so what the call cost is
// always recorded; and isn't asked at all with less time than this left.
const SAVE_MARGIN_MS = 8_000;
const MIN_CALL_MS = 10_000;

const MODEL = "claude-opus-5-5";
// Thinking counts toward these; low effort keeps it short.
// pick: up to 12 groups of up to 20 images, each with a short reason.
const MAX_TOKENS = { outline: 8192, copy: 6144, rewrite: 6144, fix: 2048, pick: 12288 } as const;
// How long reading the images for a pick may take, at most.
const IMAGES_MS = 15_000;
// Claude calls per person per minute (writing a plan's copy runs 3 at a time).
const RATE_LIMIT = 30;
// Lines sent to be shortened in one call.
const MAX_FIX_LINES = 100;

const NDJSON = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" };
const noStore = { headers: { "cache-control": "no-store" } };

type Ctx = { me: AppUser; client: ClientRecord; body: Record<string, unknown> };
type Feature = AiUsageRow["feature"];

function failure(err: unknown, what: string): NextResponse {
  if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Campaign plans AI: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}

function anthropicFailure(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "VizionIQ is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("Campaign plans AI: Anthropic rejected the API key:", err.status);
    return "The server's AI key isn't working. An admin needs to check ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.APIError) console.error("Campaign plans AI: Anthropic error:", err.status, err.message.slice(0, 200));
  else console.error("Campaign plans AI: failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return "VizionIQ couldn't do this right now. Try again shortly.";
}

const gone = () => NextResponse.json({ error: "This plan was deleted.", code: "deleted" }, { status: 404 });
const sectionGone = (what: string) => NextResponse.json({ error: `Someone removed this ${what}.`, code: "gone" }, { status: 404 });
const unreadable = () => NextResponse.json({ error: "VizionIQ's reply couldn't be read. Try again." }, { status: 502 });

// The brand voice, with the names of the client's audiences (GA4 and Google
// Ads; names only, never numbers).
async function voiceOf(me: AppUser, client: ClientRecord): Promise<Voice & { audiences: AudienceNames }> {
  const [v, audiences] = await Promise.all([
    getVoice(me.id, client.id).catch((err) => {
      if (err instanceof ContentSetupError) return null;
      throw err;
    }),
    audienceNames(me.id, client).catch((): AudienceNames => ({ ga4: [], ads: [] })),
  ]);
  return { ...(v ?? EMPTY_VOICE), audiences };
}

// The past plan whose format Claude follows, as text; none when it was deleted.
async function exampleOf(me: AppUser, client: ClientRecord, id: string | null): Promise<{ rec: PlanRecord; text: string } | null> {
  const rec = id ? await getPlan(me.id, client.id, id) : null;
  return rec ? { rec, text: planText(rec.plan, { copy: "sample", maxChars: EXAMPLE_CHARS }) } : null;
}

// The document an import's copy is read from (the browser keeps it while
// the copy is written), else the plan's brief.
function sourceOf(v: unknown, brief: string): PlanSource | { error: string } {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  if (o.mode !== "import") return { mode: "draft", brief };
  const document = cleanText(o.document, IMPORT_CHARS + 1);
  if (!document) return { error: "The document's text is missing. Choose it again." };
  if (document.length > IMPORT_CHARS) return { error: `Documents up to ${IMPORT_CHARS.toLocaleString("en-US")} characters can be imported.` };
  return { mode: "import", document, fileName: cleanLine(o.fileName, 200) || null };
}

type CallResult = { ok: true; text: string; truncated: boolean } | { ok: false; error: string; status: number; partial: string; outOfTime: boolean };

// The last block marked for the cache, so the next call with the same images
// (the next ad groups of the plan) reads them at a tenth of the price.
function withCacheMark(blocks: Anthropic.Beta.Messages.BetaContentBlockParam[]): Anthropic.Beta.Messages.BetaContentBlockParam[] {
  if (!blocks.length) return blocks;
  const last = blocks[blocks.length - 1];
  if (last.type !== "text" && last.type !== "image") return blocks;
  return [...blocks.slice(0, -1), { ...last, cache_control: { type: "ephemeral" } }];
}

// One Claude call: the rules, the plan's context (cached, so the next calls
// for the same plan read it at a tenth of the price) and the task. What it
// cost is recorded whatever happens, cut off and refused calls too.
async function callClaude(c: {
  apiKey: string;
  me: AppUser;
  feature: Feature;
  context: string;
  // Images and their labels, between the context and the task (cached too).
  media?: Anthropic.Beta.Messages.BetaContentBlockParam[];
  task: string;
  maxTokens: number;
  deadline: number;
  onText?: (all: string, delta: string) => void;
}): Promise<CallResult> {
  if (c.deadline - Date.now() < MIN_CALL_MS) {
    return { ok: false, error: "There wasn't enough time left for VizionIQ. Try again.", status: 503, partial: "", outOfTime: true };
  }
  const record = async (status: "ok" | "refused" | "cut", model: string, usage: UsageLike) => {
    const cost = usageCost(usage, MODEL);
    try {
      await recordAiUsage({
        owner_id: c.me.id,
        user_id: c.me.sessionUserId,
        feature: c.feature,
        status,
        model,
        input_tokens: cost.inputTokens,
        output_tokens: cost.outputTokens,
        cost_usd: cost.costUsd,
      });
    } catch (err) {
      // The answer still goes back; the budget just misses this call.
      if (err instanceof AiUsageSetupError) console.warn(err.message);
      else console.error("Campaign plans AI: couldn't record the cost:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    }
  };

  const anthropic = new Anthropic({ apiKey: c.apiKey, maxRetries: 1, timeout: 50_000 });
  let streamed = "";
  const s = anthropic.beta.messages.stream({
    model: MODEL,
    max_tokens: c.maxTokens,
    // If Claude declines on safety grounds, Anthropic retries on a fallback
    // model by itself, on the same stream (both attempts are in usage.iterations).
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: c.context, cache_control: { type: "ephemeral" } },
          ...withCacheMark(c.media ?? []),
          { type: "text", text: c.task },
        ],
      },
    ],
  });
  s.on("text", (delta) => {
    streamed += delta;
    c.onText?.(streamed, delta);
  });
  let outOfTime = false;
  const timer = setTimeout(() => {
    outOfTime = true;
    s.abort();
  }, Math.max(0, c.deadline - Date.now()));
  let message: Anthropic.Beta.Messages.BetaMessage;
  try {
    message = await s.finalMessage();
  } catch (err) {
    // Cut off part way: count the most it can have used against the budget.
    const partial = s.currentMessage;
    if (partial) await record("cut", partial.model || MODEL, cutUsage(partial, c.maxTokens));
    return {
      ok: false,
      error: outOfTime ? "VizionIQ took too long. Try again." : anthropicFailure(err),
      status: outOfTime ? 504 : 502,
      partial: streamed,
      outOfTime,
    };
  } finally {
    clearTimeout(timer);
  }
  // With a fallback part way through, the text continues in a new block.
  const text = message.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const refused = message.stop_reason === "refusal";
  await record(refused ? "refused" : text ? "ok" : "cut", message.model || MODEL, message.usage);
  if (refused) return { ok: false, error: "VizionIQ declined to write this. Try other words, or write it yourself.", status: 422, partial: "", outOfTime: false };
  return { ok: true, text, truncated: message.stop_reason === "max_tokens" };
}

// Whether Claude is set up, and for admins this month's AI spend. Any team
// member who can see the client.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const usage = atLeast(ctx.me.role, "admin") ? await aiMonthUsage(ctx.me.id).catch(() => null) : null;
  // What Claude picks images from: the uploads, and the Google Ads images when an admin allowed it.
  const images = await pickSources(ctx.me.id, ctx.client).catch((err) => {
    console.error("Campaign plans AI: couldn't count the images:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return null;
  });
  return NextResponse.json({ configured: Boolean(process.env.ANTHROPIC_API_KEY), usage, images }, noStore);
}

// Claude and campaign plans (analysts and admins, JSON only), by `action`:
// - outline: a new plan from a brief (mode draft: `brief`, `exampleId` for
//   the past plan whose format to follow) or a document's text (mode import:
//   `document`, `fileName`), streamed as JSON lines ("progress" with the
//   campaigns so far, then "done" with the plan, or "error").
// - fill: one ad group's copy, or one campaign's negatives and assets (`job`),
//   saved into what's still empty; `source` carries an import's document.
// - pick: images from the Media Library for up to 12 ad groups (`groupIds`)
//   that have none picked yet, saved into those still without.
// - rewrite: a section as the editor has it (`target`, `value`), rewritten as
//   `instruction` says; returned, not saved.
// - fix: the lines of an ad group's ads or a campaign's assets that are over
//   their limits, shortened; returned, not saved.
// Each counts against the account's monthly AI budget.
export async function POST(req: Request) {
  const deadline = Date.now() + maxDuration * 1000 - SAVE_MARGIN_MS;
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, body } = ctx;
  const action = body.action;
  if (action !== "outline" && action !== "fill" && action !== "pick" && action !== "rewrite" && action !== "fix") {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const limit = rateLimit(`plan-ai:${me.sessionUserId}`, RATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests to VizionIQ in a minute. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }
  // Refused before the budget is read: each field has a limit, the total not.
  if (action === "rewrite" && rewriteTooBig(body.value)) {
    return NextResponse.json(
      { error: `This is too long for VizionIQ to rewrite in one go (over ${REWRITE_VALUE_CHARS.toLocaleString("en-US")} characters). Shorten it or split it, then try again.` },
      { status: 413 }
    );
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "VizionIQ isn't set up on the server yet." }, { status: 501 });
  try {
    const before = await aiMonthUsage(me.id);
    if (before.spent >= before.cap) {
      return NextResponse.json(
        { error: `This account has used its AI budget for the month ($${before.cap.toFixed(2)}). It resets on the 1st.`, code: "budget" },
        { status: 429 }
      );
    }
    if (action === "outline") return await outline(ctx, apiKey, deadline);
    if (action === "fill") return await fill(ctx, apiKey, deadline);
    if (action === "pick") return await pick(ctx, apiKey, deadline);
    if (action === "rewrite") return await rewrite(ctx, apiKey, deadline);
    return await fix(ctx, apiKey, deadline);
  } catch (err) {
    const what = { outline: "start the plan", fill: "write the copy", pick: "pick the images", rewrite: "rewrite it", fix: "fix the lines" } as const;
    return failure(err, what[action]);
  }
}

async function usageFor(me: AppUser) {
  return atLeast(me.role, "admin") ? await aiMonthUsage(me.id).catch(() => null) : null;
}

// ---------- A new plan ----------

async function outline({ me, client, body }: Ctx, apiKey: string, deadline: number): Promise<Response> {
  const mode = body.mode === "import" ? "import" : "draft";
  let source: PlanSource;
  // The brief's title is the plan's; without one, Claude's (else this).
  let title: string;
  let fixedTitle = "";
  let brief = "";
  if (mode === "draft") {
    const b = cleanBrief(body.brief);
    if (!b.about) return NextResponse.json({ error: "Say what the plan promotes." }, { status: 400 });
    // As the plan stores it, so the outline and the copy share Claude's cached context.
    brief = cleanText(briefText(b), BRIEF_CHARS);
    source = { mode: "draft", brief };
    fixedTitle = b.title;
    title = "New campaign plan";
  } else {
    const document = cleanText(body.document, IMPORT_CHARS + 1);
    if (!document) return NextResponse.json({ error: "Choose a document or paste its text." }, { status: 400 });
    if (document.length > IMPORT_CHARS) {
      return NextResponse.json(
        { error: `This document is over ${IMPORT_CHARS.toLocaleString("en-US")} characters. Import it in parts: paste one campaign or section at a time.` },
        { status: 400 }
      );
    }
    const fileName = cleanLine(body.fileName, 200) || null;
    source = { mode: "import", document, fileName };
    title = (fileName ?? "").replace(/\.docx$/i, "").trim() || "Imported plan";
  }
  if ((await countPlans(me.id, client.id)) >= MAX_PLANS_PER_CLIENT) {
    return NextResponse.json({ error: `This client has ${MAX_PLANS_PER_CLIENT} plans, the most it can have. Delete old ones first.` }, { status: 400 });
  }
  const exampleId = mode === "draft" && typeof body.exampleId === "string" && body.exampleId ? body.exampleId : null;
  const example = await exampleOf(me, client, exampleId);
  if (exampleId && !example) return NextResponse.json({ error: "The plan to follow was deleted. Pick another." }, { status: 404 });
  const voice = await voiceOf(me, client);
  const context = contextText({ client, voice, source, example: example ? { title: example.rec.title, text: example.text } : null });
  const known = givenLinks({ source, facts: voice.facts, domain: client.domain });
  const currency = cleanCurrency(body.currency);
  const fileName = source.mode === "import" ? source.fileName : null;

  // From here the outline streams. It isn't tied to the browser: if the page
  // closes, Claude still finishes, the plan is saved and the cost counted.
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

  const work = (async () => {
    send({ type: "start" });
    let names: string[] = [];
    const r = await callClaude({
      apiKey,
      me,
      feature: "plan_outline",
      context,
      task: outlineTask(mode, todayUtc()),
      maxTokens: MAX_TOKENS.outline,
      deadline,
      onText: (all, delta) => {
        if (!delta.includes("}")) return;
        const now = jsonObjects(all)
          .filter((p) => p.part === "campaign")
          .map((p) => cleanLine(p.name, 200) || "Campaign");
        if (now.length > names.length) {
          names = now;
          send({ type: "progress", campaigns: names });
        }
      },
    });
    // Stopped by the time limit, the campaigns Claude finished still make a plan.
    const text = r.ok ? r.text : r.outOfTime ? r.partial : null;
    if (text === null) return send({ type: "error", error: r.ok ? "" : r.error });
    const cut = !r.ok || r.truncated;
    const parts = jsonObjects(text);
    if (!parts.some((p) => p.part === "campaign" || p.part === "details")) {
      return send({ type: "error", error: cut ? "VizionIQ ran out of time before writing the plan. Try again." : "VizionIQ couldn't turn this into a plan. Try again." });
    }
    const outlined = planWithKnownLinks(outlineToPlan(parts, { title, currency, brief, examplePlanId: example?.rec.id ?? null }), known);
    const plan = fixedTitle ? { ...outlined, title: fixedTitle } : outlined;
    if (planBytes(plan) > MAX_PLAN_BYTES) return send({ type: "error", error: "This plan is too big to save. Import the document in parts." });
    let rec: PlanRecord;
    try {
      const saved = await insertPlanWithin(me.id, client.id, plan, me.email || null);
      if (!saved) {
        return send({
          type: "error",
          error: `This client reached ${MAX_PLANS_PER_CLIENT} plans while VizionIQ was writing, so the plan wasn't saved. Delete old ones, then try again.`,
        });
      }
      rec = saved;
      const note =
        (mode === "draft" ? `Drafted by VizionIQ from a brief${example ? `, in the format of "${example.rec.title}"` : ""}.` : `Imported${fileName ? ` from "${fileName}"` : ""} with VizionIQ.`) +
        (cut ? " VizionIQ stopped before the end of the outline: check for missing campaigns." : "");
      await addPlanEvent(me.id, rec.id, { kind: "created", note }, { id: me.sessionUserId, email: me.email || null });
    } catch (err) {
      console.error("Campaign plans AI: couldn't save the plan:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      return send({ type: "error", error: err instanceof CampaignPlansSetupError ? err.message : "VizionIQ wrote the plan but it couldn't be saved. Try again." });
    }
    recordActivity(
      me,
      "plans.created",
      { title: rec.title, copiedFrom: null, datesMoved: false, source: mode === "draft" ? "claude" : "import", example: example?.rec.title ?? null, file: fileName },
      client
    );
    send({ type: "done", plan: rec, cut, usage: await usageFor(me) });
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

// ---------- An ad group's copy, a campaign's negatives and assets ----------

type Job = { kind: "group"; campaignId: string; groupId: string } | { kind: "campaign"; campaignId: string };

function jobOf(v: unknown): Job | null {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  if (typeof o.campaignId !== "string") return null;
  if (o.kind === "group" && typeof o.groupId === "string") return { kind: "group", campaignId: o.campaignId, groupId: o.groupId };
  if (o.kind === "campaign") return { kind: "campaign", campaignId: o.campaignId };
  return null;
}

async function fill({ me, client, body }: Ctx, apiKey: string, deadline: number): Promise<Response> {
  const job = jobOf(body.job);
  if (typeof body.id !== "string" || !job) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const rec = await getPlan(me.id, client.id, body.id);
  if (!rec) return gone();
  const campaign = rec.plan.campaigns.find((c) => c.id === job.campaignId);
  if (!campaign) return sectionGone("campaign");
  const group = job.kind === "group" ? campaign.groups.find((g) => g.id === job.groupId) : null;
  if (job.kind === "group" && !group) return sectionGone("ad group");
  const source = sourceOf(body.source, rec.plan.brief);
  if ("error" in source) return NextResponse.json({ error: source.error }, { status: 400 });
  const example = source.mode === "draft" ? await exampleOf(me, client, rec.plan.examplePlanId) : null;
  const voice = await voiceOf(me, client);
  const context = contextText({ client, voice, source, example: example ? { title: example.rec.title, text: example.text } : null });
  const task = group
    ? groupTask({ plan: rec.plan, campaign, group, mode: source.mode, hasExample: Boolean(example) })
    : campaignTask({ plan: rec.plan, campaign, mode: source.mode });
  const r = await callClaude({ apiKey, me, feature: "plan_copy", context, task, maxTokens: MAX_TOKENS.copy, deadline });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  const reply = jsonReply(r.text);
  if (!reply) return unreadable();
  const known = givenLinks({ source, facts: voice.facts, domain: client.domain }, [planText(rec.plan)]);

  // Saved only into what's still empty, against the plan as it is now: others
  // may have saved (or other copy may have landed) while Claude wrote.
  let current = rec;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 150));
      const again = await getPlan(me.id, client.id, rec.id);
      if (!again) return gone();
      current = again;
    }
    const c = current.plan.campaigns.find((x) => x.id === job.campaignId);
    if (!c) return sectionGone("campaign");
    let op: PlanOp;
    if (job.kind === "group") {
      const g = c.groups.find((x) => x.id === job.groupId);
      if (!g) return sectionGone("ad group");
      const merged = fillGroup(g, groupWithKnownLinks(groupFromClaude(reply, c), known));
      if (stableJson(merged) === stableJson(g)) return NextResponse.json({ plan: current, filled: false, usage: await usageFor(me) }, noStore);
      op = { op: "group.set", campaignId: c.id, id: g.id, value: merged, expected: g };
    } else {
      const written = extrasFromClaude(reply, c);
      const merged = fillCampaign(c, { ...written, assets: assetsWithKnownLinks(written.assets, known) });
      if (stableJson(merged) === stableJson(c)) return NextResponse.json({ plan: current, filled: false, usage: await usageFor(me) }, noStore);
      op = { op: "campaign.set", id: c.id, value: campaignSettings(merged), expected: campaignSettings(c) };
    }
    const result = applyPlanOp(current.plan, op);
    if (!result.ok) continue;
    if (planBytes(result.plan) > MAX_PLAN_BYTES) {
      return NextResponse.json({ error: "This plan is too big to save more copy. Move some campaigns into a second plan." }, { status: 413 });
    }
    const saved = await savePlanContent(me.id, client.id, rec.id, result.plan, me.email || null, current.updatedAt);
    if (saved) return NextResponse.json({ plan: saved, filled: true, usage: await usageFor(me) }, noStore);
  }
  return NextResponse.json({ error: "Others are saving this plan right now. Try again in a moment.", code: "busy" }, { status: 409 });
}

// ---------- Images from the Media Library ----------

async function pick({ me, client, body }: Ctx, apiKey: string, deadline: number): Promise<Response> {
  const asked = Array.isArray(body.groupIds) ? body.groupIds.filter((x): x is string => typeof x === "string") : [];
  if (typeof body.id !== "string" || !asked.length || asked.length > PICK_GROUPS_PER_CALL) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const rec = await getPlan(me.id, client.id, body.id);
  if (!rec) return gone();
  // Only ad groups still without picks: someone may have picked or cleared them since.
  const groups = pickGroups(rec.plan, asked).filter(({ group }) => group.picks === null);
  if (!groups.length) return NextResponse.json({ plan: rec, answered: 0, groups: 0, picked: 0, usage: await usageFor(me) }, noStore);
  const candidates = await planCandidates(me.id, client);
  if (!candidates.length) {
    return NextResponse.json({ error: "The Media Library has no images VizionIQ can pick from for this client yet.", code: "no_images" }, { status: 409 });
  }
  // Enough time left for Claude after the images are read.
  const small = await smallImages(candidates, Math.min(Date.now() + IMAGES_MS, deadline - MIN_CALL_MS - 5_000));
  if (!small.length) return NextResponse.json({ error: "The images couldn't be read just now. Try again." }, { status: 502 });
  const images = small.map((s) => s.image);
  const media: Anthropic.Beta.Messages.BetaContentBlockParam[] = [{ type: "text", text: PICKS_INTRO }];
  small.forEach(({ image, small: copy }, i) => {
    media.push({ type: "text", text: `Image ${i + 1}, ${image.label}` }, { type: "image", source: { type: "base64", media_type: copy.mediaType, data: copy.data } });
  });
  const voice = await voiceOf(me, client);
  const context = contextText({ client, voice, source: { mode: "draft", brief: rec.plan.brief }, example: null });
  const task = pickTask({ plan: rec.plan, groups, imageCount: images.length, today: todayUtc() });
  const r = await callClaude({ apiKey, me, feature: "plan_images", context, media, task, maxTokens: MAX_TOKENS.pick, deadline });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  const reply = jsonReply(r.text);
  if (!reply) return unreadable();
  const picks = picksFromClaude(
    reply,
    images,
    groups.map((g) => g.group.id),
    groups.map((g) => maxImagesFor(g.campaign))
  );

  // Saved into the ad groups still without picks, on the plan as it is now.
  let current = rec;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 150));
      const again = await getPlan(me.id, client.id, rec.id);
      if (!again) return gone();
      current = again;
    }
    const applied = applyPicks(current.plan, picks);
    if (!applied.groups) return NextResponse.json({ plan: current, answered: picks.size, groups: 0, picked: 0, usage: await usageFor(me) }, noStore);
    if (planBytes(applied.plan) > MAX_PLAN_BYTES) {
      return NextResponse.json({ error: "This plan is too big to save more. Move some campaigns into a second plan." }, { status: 413 });
    }
    const saved = await savePlanContent(me.id, client.id, rec.id, applied.plan, me.email || null, current.updatedAt);
    if (saved) return NextResponse.json({ plan: saved, answered: picks.size, groups: applied.groups, picked: applied.images, usage: await usageFor(me) }, noStore);
  }
  return NextResponse.json({ error: "Others are saving this plan right now. Try again in a moment.", code: "busy" }, { status: 409 });
}

// ---------- Rewrites ----------

async function rewrite({ me, client, body }: Ctx, apiKey: string, deadline: number): Promise<Response> {
  const target = body.target;
  if (typeof body.id !== "string" || (target !== "details" && target !== "campaign" && target !== "group")) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const instruction = cleanText(body.instruction, INSTRUCTION_CHARS + 1);
  if (!instruction) return NextResponse.json({ error: "Say what to change." }, { status: 400 });
  if (instruction.length > INSTRUCTION_CHARS) return NextResponse.json({ error: `Keep the instruction under ${INSTRUCTION_CHARS.toLocaleString("en-US")} characters.` }, { status: 400 });
  const rec = await getPlan(me.id, client.id, body.id);
  if (!rec) return gone();
  const example = await exampleOf(me, client, rec.plan.examplePlanId);
  const voice = await voiceOf(me, client);
  const source: PlanSource = { mode: "draft", brief: rec.plan.brief };
  const context = contextText({ client, voice, source, example: example ? { title: example.rec.title, text: example.text } : null });
  const value = body.value && typeof body.value === "object" ? body.value : {};

  if (target === "details") {
    const current = cleanDetails(value);
    const r = await callClaude({
      apiKey,
      me,
      feature: "plan_rewrite",
      context,
      task: rewriteTask({ target, plan: rec.plan, current: detailsForClaude(current), instruction }),
      maxTokens: MAX_TOKENS.rewrite,
      deadline,
    });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const reply = jsonReply(r.text);
    if (!reply) return unreadable();
    return NextResponse.json({ value: detailsFromClaude(reply, current), usage: await usageFor(me) }, noStore);
  }

  const known = givenLinks({ source, facts: voice.facts, domain: client.domain }, [planText(rec.plan), instruction, JSON.stringify(value)]);
  if (target === "campaign") {
    const current = cleanCampaignSettings(value);
    const r = await callClaude({
      apiKey,
      me,
      feature: "plan_rewrite",
      context,
      task: rewriteTask({ target, plan: rec.plan, campaign: { ...current, groups: [] }, current: campaignForClaude(current), instruction }),
      maxTokens: MAX_TOKENS.rewrite,
      deadline,
    });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const reply = jsonReply(r.text);
    if (!reply) return unreadable();
    const next = campaignFromClaude(reply, current);
    return NextResponse.json(
      { value: { ...next, finalUrl: keepKnownLink(next.finalUrl, known), assets: assetsWithKnownLinks(next.assets, known) }, usage: await usageFor(me) },
      noStore
    );
  }

  const campaign = typeof body.campaignId === "string" ? rec.plan.campaigns.find((c) => c.id === body.campaignId) : null;
  if (!campaign) return sectionGone("campaign");
  const current = cleanGroup(value);
  const r = await callClaude({
    apiKey,
    me,
    feature: "plan_rewrite",
    context,
    task: rewriteTask({ target, plan: rec.plan, campaign, group: current, current: groupForClaude(current, campaign), instruction }),
    maxTokens: MAX_TOKENS.rewrite,
    deadline,
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  const reply = jsonReply(r.text);
  if (!reply) return unreadable();
  const next = groupRewriteFromClaude(reply, current, campaign);
  return NextResponse.json({ value: groupWithKnownLinks(next, known), usage: await usageFor(me) }, noStore);
}

// ---------- Lines over the limit ----------

async function fix({ me, client, body }: Ctx, apiKey: string, deadline: number): Promise<Response> {
  const target = body.target;
  if (typeof body.id !== "string" || (target !== "campaign" && target !== "group")) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const rec = await getPlan(me.id, client.id, body.id);
  if (!rec) return gone();
  const value = body.value && typeof body.value === "object" ? body.value : {};
  const voice = await voiceOf(me, client);
  const context = voiceText(client, voice);

  if (target === "campaign") {
    const settings = cleanCampaignSettings(value);
    const lines = assetLimitsApply(settings) ? assetLinesOverLimit(settings.assets).slice(0, MAX_FIX_LINES) : [];
    if (!lines.length) return NextResponse.json({ value: settings, fixed: 0, left: 0 }, noStore);
    const r = await callClaude({ apiKey, me, feature: "plan_fix", context, task: fixTask(lines), maxTokens: MAX_TOKENS.fix, deadline });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const fixes = fixesFromClaude(jsonReply(r.text), lines);
    const next = { ...settings, assets: applyAssetFixes(settings.assets, fixes) };
    return NextResponse.json({ value: next, fixed: Object.keys(fixes).length, left: assetLinesOverLimit(next.assets).length, usage: await usageFor(me) }, noStore);
  }

  const campaign = typeof body.campaignId === "string" ? rec.plan.campaigns.find((c) => c.id === body.campaignId) : null;
  if (!campaign) return sectionGone("campaign");
  const group = cleanGroup(value);
  const lines = adLinesOverLimit(campaign, group.ads).slice(0, MAX_FIX_LINES);
  if (!lines.length) return NextResponse.json({ value: group, fixed: 0, left: 0 }, noStore);
  const r = await callClaude({ apiKey, me, feature: "plan_fix", context, task: fixTask(lines), maxTokens: MAX_TOKENS.fix, deadline });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  const fixes = fixesFromClaude(jsonReply(r.text), lines);
  const next = { ...group, ads: applyAdFixes(group.ads, fixes) };
  return NextResponse.json({ value: next, fixed: Object.keys(fixes).length, left: adLinesOverLimit(campaign, next.ads).length, usage: await usageFor(me) }, noStore);
}
