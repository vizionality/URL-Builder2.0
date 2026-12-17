import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { isJsonRequest } from "@/lib/request-guard";
import { rateLimit } from "@/lib/rate-limit";
import { addDays, todayUtc } from "@/lib/dates";
import { aiMonthUsage } from "@/lib/ai-budget";
import { AiUsageSetupError, recordAiUsage } from "@/lib/ai-usage-store";
import { usageCost } from "@/lib/explain";
import { linkedAccounts, searchTermRows } from "@/lib/google-ads-store";
import { cleanDomain } from "@/lib/competitor-ads";
import { listCompetitors } from "@/lib/competitors-store";
import { profileOf, sectorLabel } from "@/lib/onboarding";
import {
  MAX_AREA_CHARS,
  MAX_PHRASES,
  PHRASES_SYSTEM,
  advertisersFrom,
  brandWords,
  cleanPhrase,
  pageSummary,
  phrasesAnswer,
  phrasesPrompt,
  seedPhrases,
} from "@/lib/competitor-suggest";
import { SearchApiError, searchApi, searchApiConfigured } from "@/lib/searchapi";

export const maxDuration = 60;
const MODEL = "claude-opus-5-5";

// The client's homepage title and description (its own website, https only,
// no redirects off it, a few seconds at most). Empty when it can't be read.
async function homepage(domain: string): Promise<string> {
  try {
    const res = await fetch(`https://${domain}/`, {
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
      headers: { Accept: "text/html", "User-Agent": "UTMBuilder competitor suggestions" },
      cache: "no-store",
    });
    const host = new URL(res.url).hostname.replace(/^www\./, "");
    if (!res.ok || !res.url.startsWith("https://") || (host !== domain && !host.endsWith(`.${domain}`))) return "";
    if (!(res.headers.get("content-type") ?? "").includes("html")) return "";
    const reader = res.body?.getReader();
    if (!reader) return "";
    let html = "";
    const dec = new TextDecoder();
    while (html.length < 300_000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += dec.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => {});
    return pageSummary(html);
  } catch {
    return "";
  }
}

// Step 1: the searches to look at. The client's top non-brand Google Ads search
// terms of the last 30 days; without any, Claude's from its website. No SearchApi request.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  const limit = rateLimit(`competitor-phrases:${me.sessionUserId}`, 6, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const brand = brandWords(client.name, client.domain);

  const accounts = await linkedAccounts(me.id, client.id).catch(() => []);
  if (accounts.length) {
    const end = todayUtc();
    const rows = await searchTermRows(me.id, accounts.map((a) => a.customer_id), addDays(end, -30), end).catch(() => []);
    const phrases = seedPhrases(rows, brand);
    if (phrases.length) return NextResponse.json({ phrases, source: "ads" });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return NextResponse.json({ phrases: [], source: "none" });
  const before = await aiMonthUsage(me.id).catch(() => null);
  if (!before || before.spent >= before.cap) return NextResponse.json({ phrases: [], source: "none", note: "The AI budget for the month is used up: type the searches yourself." });
  const domain = client.domain ? cleanDomain(client.domain) : null;
  const profile = profileOf(client);
  const summary = domain ? await homepage(domain) : "";
  try {
    const anthropic = new Anthropic({ apiKey, maxRetries: 1, timeout: 25_000 });
    const message = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: 1500,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: PHRASES_SYSTEM,
      messages: [{ role: "user", content: phrasesPrompt({ name: client.name, domain, sector: profile.sector ? sectorLabel(profile.sector) : null, summary }) }],
    });
    const text = message.content
      .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const phrases = message.stop_reason === "refusal" ? [] : phrasesAnswer(text, brand);
    const cost = usageCost(message.usage, MODEL);
    await recordAiUsage({
      owner_id: me.id,
      user_id: me.sessionUserId,
      feature: "competitor_phrases",
      status: phrases.length ? "ok" : message.stop_reason === "refusal" ? "refused" : "cut",
      model: message.model || MODEL,
      input_tokens: cost.inputTokens,
      output_tokens: cost.outputTokens,
      cost_usd: cost.costUsd,
    }).catch((err) => {
      if (!(err instanceof AiUsageSetupError)) console.error("Competitor phrases: couldn't record the cost");
    });
    return NextResponse.json({ phrases, source: "ai" });
  } catch {
    return NextResponse.json({ phrases: [], source: "none", note: "VizionIQ couldn't suggest searches right now: type them yourself." });
  }
}

// Step 2: who advertises on those searches. One Google search through SearchApi
// per phrase (up to 5), in the area when given.
export async function POST(req: NextRequest) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  if (!searchApiConfigured()) return NextResponse.json({ error: "Competitor Ads needs SEARCHAPI_API_KEY in Vercel." }, { status: 501 });
  const limit = rateLimit(`competitor-suggest:${me.sessionUserId}`, 4, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many searches. Wait a minute." }, { status: 429 });

  const body = (await req.json().catch(() => ({}))) as { phrases?: unknown; area?: unknown };
  const phrases = [...new Set((Array.isArray(body.phrases) ? body.phrases : []).map(cleanPhrase).filter((p): p is string => Boolean(p)))].slice(0, MAX_PHRASES);
  if (!phrases.length) return NextResponse.json({ error: "Add at least one search." }, { status: 400 });
  const area = typeof body.area === "string" ? body.area.replace(/\s+/g, " ").trim().slice(0, MAX_AREA_CHARS) : "";

  const results: { phrase: string; ads: unknown }[] = [];
  let failed = 0;
  let lastError = "";
  await Promise.all(
    phrases.map(async (phrase) => {
      try {
        const data = await searchApi({ engine: "google", q: phrase, optimization_strategy: "ads", ...(area ? { location: area } : {}) }, req.signal);
        results.push({ phrase, ads: data.ads });
      } catch (e) {
        failed += 1;
        lastError = e instanceof SearchApiError ? e.message : "The search failed.";
      }
    })
  );
  if (failed === phrases.length) return NextResponse.json({ error: lastError }, { status: 502 });

  const followed = await listCompetitors(me.id, client.id).catch(() => []);
  const exclude = [client.domain ?? "", ...followed.map((c) => c.google_domain ?? "")].filter(Boolean);
  return NextResponse.json({
    advertisers: advertisersFrom(results, exclude),
    searched: results.length,
    failed,
  });
}
