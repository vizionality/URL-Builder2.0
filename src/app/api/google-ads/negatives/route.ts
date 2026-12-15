import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { addNegativeKeyword, removeNegativeKeyword } from "@/lib/google-ads";
import { cleanKeyword, isCriterionOf, keywordProblem, normalizeCustomerId, type ChangeProblem } from "@/lib/google-ads-core";
import {
  AdsSetupError,
  getNegatives,
  insertNegative,
  linkedAccounts,
  liveNegatives,
  termCampaigns,
  toNegative,
  updateNegative,
  type NegativeRow,
} from "@/lib/google-ads-store";
import { pauseBlocker, type Negative } from "@/lib/search-term-waste";
import { isJsonRequest } from "@/lib/request-guard";
import { recordActivity } from "@/lib/activity-store";
import type { ActivityDetails } from "@/lib/activity";

// Pause and Undo on the Search Terms page: the only changes the app makes in a
// client's Google Ads account, and only when a person clicks and confirms in
// the page's dialog (never from the sync or cron). Pause adds a
// search term as an exact-match negative keyword to its campaign, or a
// pattern as a phrase-match one to each campaign where it spent; Undo removes
// exactly the negative the app added. Only for terms the synced data has, in
// accounts linked to this client. Analysts and admins.

export const maxDuration = 60;

// One request per campaign; a pattern rarely spends in more.
const MAX_CHANGES = 20;

// Problems every other campaign in the account would hit too: the rest aren't tried.
const STOPS: ReadonlySet<ChangeProblem> = new Set(["read_only", "needs_reconnect", "missing_scope", "project", "quota", "no_access"]);

type PauseResult = {
  campaignId: string;
  // added: the app added it; existing: it was already in Google Ads; already: paused from here before.
  status: "added" | "existing" | "already" | "error";
  message?: string;
  negative?: Negative;
};

async function setup(req: NextRequest) {
  if (!isJsonRequest(req)) {
    return { error: NextResponse.json({ error: "Invalid request." }, { status: 415 }) };
  }
  const me = await getAppUser();
  if (!me) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(me, "analyst");
  if (denied) return { error: denied };
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return { error: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  return { me, client };
}

const setupError = (e: AdsSetupError) => NextResponse.json({ error: e.message, code: "setup" }, { status: 500 });

export async function POST(req: NextRequest) {
  const ctx = await setup(req);
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const customerId = normalizeCustomerId(body?.customerId);
  const source = body?.source === "term" || body?.source === "pattern" ? body.source : null;
  const keyword = typeof body?.keyword === "string" ? cleanKeyword(body.keyword) : "";
  const raw = Array.isArray(body?.campaignIds) ? body.campaignIds : [];
  const campaignIds = [...new Set(raw.filter((id): id is string => typeof id === "string" && /^\d{1,20}$/.test(id)))];
  if (!customerId || !source || !campaignIds.length || campaignIds.length !== raw.length || campaignIds.length > MAX_CHANGES) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (source === "term" && campaignIds.length !== 1) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const problem = keywordProblem(keyword);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const matchType = source === "term" ? "EXACT" : "PHRASE";

  try {
    const account = (await linkedAccounts(me.id, client.id)).find((a) => a.customer_id === customerId);
    if (!account) return NextResponse.json({ error: "That Google Ads account isn't linked to this client." }, { status: 404 });
    const [found, live] = await Promise.all([
      termCampaigns(me.id, customerId, campaignIds, keyword, source === "term"),
      liveNegatives(me.id, [customerId]),
    ]);

    const results: PauseResult[] = [];
    // The campaigns Google Ads took the negative keyword in, for the activity log.
    const addedIn: string[] = [];
    let stopped: string | null = null;
    for (const campaignId of campaignIds) {
      const campaign = found.find((c) => c.campaignId === campaignId);
      if (!campaign) {
        results.push({ campaignId, status: "error", message: "No synced search terms in this campaign match it." });
        continue;
      }
      const blocker = pauseBlocker(campaign.channelType, keyword);
      if (blocker) {
        results.push({ campaignId, status: "error", message: blocker });
        continue;
      }
      const prior = live.find((n) => n.campaign_id === campaignId && n.keyword === keyword && n.match_type === matchType);
      if (prior?.status === "active") {
        results.push({ campaignId, status: "already", negative: toNegative(prior) });
        continue;
      }
      if (stopped) {
        results.push({ campaignId, status: "error", message: stopped });
        continue;
      }

      const change = await addNegativeKeyword(account, campaignId, keyword, matchType);
      if (change.ok) addedIn.push(campaign.campaignName || campaignId);
      if (!change.ok && change.problem !== "exists") {
        if (STOPS.has(change.problem)) stopped = change.message;
        results.push({ campaignId, status: "error", message: change.message });
        continue;
      }
      // Already in Google Ads and recorded as such: nothing changed.
      if (!change.ok && prior) {
        results.push({ campaignId, status: "existing", negative: toNegative(prior) });
        continue;
      }
      const status = change.ok ? "active" : "existing";
      const resourceName = change.ok ? change.resourceName : null;
      let saved: NegativeRow | null = null;
      try {
        saved = prior
          ? await updateNegative(me.id, prior.id, { status, resource_name: resourceName, source, added_by: me.email, added_at: new Date().toISOString() })
          : await insertNegative({
              owner_id: me.id,
              client_id: client.id,
              customer_id: customerId,
              campaign_id: campaignId,
              campaign_name: campaign.campaignName,
              keyword,
              match_type: matchType,
              source,
              resource_name: resourceName,
              status,
              added_by: me.email,
            });
      } catch (e) {
        console.error("google ads negatives: saving failed:", e instanceof Error ? e.message : e);
      }
      if (!saved) {
        results.push({
          campaignId,
          status: "error",
          message: change.ok
            ? "Added in Google Ads, but the app couldn't record it, so Undo isn't available for it here."
            : "That negative keyword is already in the campaign.",
        });
        continue;
      }
      results.push({ campaignId, status: change.ok ? "added" : "existing", negative: toNegative(saved) });
    }
    if (addedIn.length) {
      recordActivity(
        me,
        "ads.paused",
        { source, keyword, match: matchType === "EXACT" ? "exact" : "phrase", account: { id: customerId, name: account.name }, campaigns: addedIn },
        client
      );
    }
    return NextResponse.json({ results });
  } catch (e) {
    if (e instanceof AdsSetupError) return setupError(e);
    throw e;
  }
}

type UndoResult = { id: string; status: "removed" | "error"; message?: string };

export async function DELETE(req: NextRequest) {
  const ctx = await setup(req);
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const raw = Array.isArray(body?.ids) ? body.ids : [];
  const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))];
  if (!ids.length || ids.length !== raw.length || ids.length > MAX_CHANGES) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  try {
    const [accounts, rows] = await Promise.all([linkedAccounts(me.id, client.id), getNegatives(me.id, ids)]);
    const results: UndoResult[] = [];
    // The negatives taken out of Google Ads, for the activity log.
    const undone: ActivityDetails["ads.undone"]["undone"] = [];
    let stopped: string | null = null;
    for (const id of ids) {
      const n = rows.find((r) => r.id === id);
      const account = n && accounts.find((a) => a.customer_id === n.customer_id);
      if (!n || !account) {
        results.push({ id, status: "error", message: "That negative keyword wasn't found for this client." });
        continue;
      }
      if (n.status === "removed") {
        results.push({ id, status: "removed" });
        continue;
      }
      if (n.status !== "active") {
        results.push({ id, status: "error", message: "It was already in Google Ads before, so the app leaves it there." });
        continue;
      }
      if (!isCriterionOf(n.resource_name, n.customer_id, n.campaign_id)) {
        results.push({ id, status: "error", message: "Google Ads didn't return an ID for it, so remove it in Google Ads itself." });
        continue;
      }
      if (stopped) {
        results.push({ id, status: "error", message: stopped });
        continue;
      }
      const change = await removeNegativeKeyword(account, n.resource_name);
      // Already gone (removed in Google Ads): it's undone either way.
      if (!change.ok && change.problem !== "not_found") {
        if (STOPS.has(change.problem)) stopped = change.message;
        results.push({ id, status: "error", message: change.message });
        continue;
      }
      await updateNegative(me.id, id, { status: "removed", removed_by: me.email, removed_at: new Date().toISOString() });
      undone.push({ keyword: n.keyword, match: n.match_type === "PHRASE" ? "phrase" : "exact", campaign: n.campaign_name || n.campaign_id });
      results.push({ id, status: "removed" });
    }
    if (undone.length) recordActivity(me, "ads.undone", { undone }, client);
    return NextResponse.json({ results });
  } catch (e) {
    if (e instanceof AdsSetupError) return setupError(e);
    throw e;
  }
}
