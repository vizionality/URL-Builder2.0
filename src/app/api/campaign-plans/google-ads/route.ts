import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { forbidUnless } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { todayIn } from "@/lib/dates";
import { recordActivity } from "@/lib/activity-store";
import { normalizeCustomerId, type ChangeProblem } from "@/lib/google-ads-core";
import { AdsSetupError, linkedAccounts, type AdsAccountRow } from "@/lib/google-ads-store";
import { createWithGoogleAds, readPlanCampaignStatuses, setPlanCampaignStatus } from "@/lib/google-ads";
import { LANGUAGE_IDS, campaignRequests, createErrors, createdCampaignId, type CampaignRequest, type LiveConversion, type LiveStatus } from "@/lib/campaign-plan-google-ads";
import { CampaignPlansSetupError, getPlan } from "@/lib/campaign-plan-store";
import { createdCampaigns, forgetCreated, saveCreated, type CreatedCampaign } from "@/lib/campaign-plan-google-ads-store";
import { tickStep } from "@/lib/campaign-plan-launch-store";

// Create in Google Ads on a campaign plan's Launch tab. GET: the client's
// linked Google Ads accounts and the plan's campaigns already made there.
// POST (admins): `check` has Google check each of the plan's new Search
// campaigns without making anything (validateOnly); `create` makes them,
// paused, one all-or-nothing request each, and keeps which campaign became
// which; `forget` drops one kept campaign (deleted in Google Ads) so it can be
// made again; `status` turns campaigns Create made on, or pauses them (their
// status only, never any other campaign). GET reads those campaigns' status
// from Google. The request is built here from the saved plan, never from the
// browser. A campaign already made from the plan isn't made again. Nothing is
// retried after an outage, which may have let it through.
export const maxDuration = 60;

const noStore = { headers: { "cache-control": "no-store" } };
const MAX_CAMPAIGNS = 10;
// Problems every other campaign would hit too: the rest aren't tried.
const STOPS: ReadonlySet<ChangeProblem> = new Set(["read_only", "needs_reconnect", "missing_scope", "project", "quota", "no_access"]);

export type CreateCampaignResult = {
  campaignId: string;
  name: string;
  // ok: checked (check) or made (create); blocked: the plan needs a change
  // first; error: Google turned it down; made: made before; skipped: not tried
  // after a problem every campaign would hit.
  status: "ok" | "blocked" | "error" | "made" | "skipped";
  googleCampaignId?: string;
  errors: string[];
};

const ref = (a: AdsAccountRow) => ({ id: a.customer_id, name: a.name });

export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  try {
    const rec = await getPlan(me.id, client.id, new URL(req.url).searchParams.get("id") ?? "");
    if (!rec) return gone();
    const [accounts, created] = await Promise.all([linkedAccounts(me.id, client.id), createdCampaigns(me.id, rec.id)]);
    const { statuses, conversions, errors } = await liveStatusesFor(accounts, created);
    return NextResponse.json(
      {
        conversions,
        accounts: accounts.map((a) => ({ customerId: a.customer_id, name: a.name, adGrants: Boolean(a.ad_grants) })),
        created,
        statuses,
        statusErrors: errors,
        canCreate: atLeast(me.role, "admin"),
      },
      noStore,
    );
  } catch (err) {
    return failure(err, "load the campaigns made in Google Ads");
  }
}

export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  const action = body.action;
  if (typeof body.id !== "string" || (action !== "check" && action !== "create" && action !== "forget" && action !== "status")) return invalid();
  const by = { id: me.sessionUserId, email: me.email || null };
  try {
    const rec = await getPlan(me.id, client.id, body.id);
    if (!rec) return gone();

    if (action === "forget") {
      if (typeof body.campaignId !== "string") return invalid();
      const kept = (await createdCampaigns(me.id, rec.id)).find((c) => c.planCampaignId === body.campaignId);
      if (!kept || !(await forgetCreated(me.id, rec.id, kept.planCampaignId))) return NextResponse.json({ created: await createdCampaigns(me.id, rec.id) }, noStore);
      recordActivity(me, "plans.ads_forgotten", { title: rec.title, campaign: kept.name }, client);
      return NextResponse.json({ created: await createdCampaigns(me.id, rec.id) }, noStore);
    }

    if (action === "status") {
      const ids = Array.isArray(body.campaignIds) ? body.campaignIds.filter((x): x is string => typeof x === "string") : [];
      if (!ids.length || ids.length > MAX_CAMPAIGNS || typeof body.on !== "boolean") return invalid();
      const on = body.on;
      const [accounts, created] = await Promise.all([linkedAccounts(me.id, client.id), createdCampaigns(me.id, rec.id)]);
      const results: { campaignId: string; name: string; ok: boolean; error?: string }[] = [];
      const changed: Record<string, { account: AdsAccountRow; names: string[] }> = {};
      for (const id of ids) {
        const kept = created.find((c) => c.planCampaignId === id);
        if (!kept) {
          results.push({ campaignId: id, name: "", ok: false, error: "This campaign wasn't created from the plan." });
          continue;
        }
        const account = accounts.find((a) => a.customer_id === kept.customerId);
        if (!account) {
          results.push({ campaignId: id, name: kept.name, ok: false, error: "Its Google Ads account isn't linked to this client anymore." });
          continue;
        }
        const r = await setPlanCampaignStatus(account, kept.googleCampaignId, on);
        if (!r.ok) {
          results.push({ campaignId: id, name: kept.name, ok: false, error: r.problem === "not_found" ? "Google Ads doesn't have this campaign anymore." : r.message });
          continue;
        }
        results.push({ campaignId: id, name: kept.name, ok: true });
        (changed[account.customer_id] ??= { account, names: [] }).names.push(kept.name);
      }
      for (const { account, names } of Object.values(changed)) {
        recordActivity(me, on ? "plans.ads_turned_on" : "plans.ads_paused", { title: rec.title, account: ref(account), campaigns: names }, client);
      }
      const { statuses, conversions, errors } = await liveStatusesFor(accounts, created);
      return NextResponse.json({ results, created, statuses, conversions, statusErrors: errors }, noStore);
    }

    if (body.euPolitical !== false) {
      return NextResponse.json(
        { error: "VizionIQ doesn't create campaigns with EU political ads. Create them in Google Ads, where Google asks for the details it needs." },
        { status: 400 },
      );
    }
    const language = typeof body.language === "string" && body.language in LANGUAGE_IDS ? body.language : null;
    if (!language) return NextResponse.json({ error: "Pick the campaigns' language." }, { status: 400 });
    const customerId = normalizeCustomerId(body.customerId);
    const account = customerId ? (await linkedAccounts(me.id, client.id)).find((a) => a.customer_id === customerId) : null;
    if (!account) return NextResponse.json({ error: "That Google Ads account isn't linked to this client." }, { status: 404 });

    const today = todayIn(account.time_zone);
    const build = (validateOnly: boolean) => campaignRequests(rec.plan, { customerId: account.customer_id, language, today, validateOnly });
    const checks = build(true);
    if (checks.length > MAX_CAMPAIGNS) {
      return NextResponse.json({ error: `Create makes up to ${MAX_CAMPAIGNS} campaigns at a time.` }, { status: 400 });
    }
    const before = await createdCampaigns(me.id, rec.id);
    // Google checks every campaign first. Create goes on only when it found
    // nothing wrong with any of them, so a plan is never left half made by a
    // campaign Google would turn down.
    const checked = await sendAll(account, checks, before, async () => {});
    const passed = checked.every((r) => r.status === "ok" || r.status === "made");
    if (action === "check" || !passed) return NextResponse.json({ results: checked, created: before, passed }, noStore);

    const results = await sendAll(account, build(false), before, async (r, googleCampaignId) => {
      await saveCreated(me.id, rec.id, { planCampaignId: r.campaignId, customerId: account.customer_id, googleCampaignId, name: r.name }, by);
      // The plan's "Set up the campaign" step is done; a failed tick doesn't undo the campaign.
      await tickStep(me.id, rec.id, `setup:${r.campaignId}`, true, by).catch(() => null);
    });
    const made = results.filter((r) => r.status === "ok").map((r) => r.name);
    if (made.length) recordActivity(me, "plans.ads_created", { title: rec.title, account: ref(account), campaigns: made }, client);
    return NextResponse.json({ results, created: await createdCampaigns(me.id, rec.id), passed: true }, noStore);
  } catch (err) {
    return failure(err, action === "check" ? "check the campaigns with Google" : "create the campaigns");
  }
}

// Sends each campaign not made before, in order: as a check (validateOnly
// bodies) or to make it, when `onMade` keeps what Google made. A campaign the
// plan blocks isn't sent; after a problem every campaign would hit, the rest
// aren't tried.
async function sendAll(
  account: AdsAccountRow,
  requests: CampaignRequest[],
  before: CreatedCampaign[],
  onMade: (r: CampaignRequest, googleCampaignId: string) => Promise<void>,
): Promise<CreateCampaignResult[]> {
  const results: CreateCampaignResult[] = [];
  let stopped: string | null = null;
  for (const r of requests) {
    const base = { campaignId: r.campaignId, name: r.name };
    const made = before.find((c) => c.planCampaignId === r.campaignId);
    if (made) {
      results.push({ ...base, status: "made", googleCampaignId: made.googleCampaignId, errors: [] });
      continue;
    }
    if (!r.body) {
      results.push({ ...base, status: "blocked", errors: r.blockers });
      continue;
    }
    if (stopped) {
      results.push({ ...base, status: "skipped", errors: [stopped] });
      continue;
    }
    const sent = await createWithGoogleAds(account, r.body);
    if (!sent.ok) {
      const listed = createErrors(sent.body, r.labels);
      results.push({ ...base, status: "error", errors: listed.length ? listed : [sent.message] });
      if (STOPS.has(sent.problem)) stopped = sent.message;
      continue;
    }
    if (r.body.validateOnly) {
      results.push({ ...base, status: "ok", errors: [] });
      continue;
    }
    const googleCampaignId = createdCampaignId(sent.json, account.customer_id);
    if (googleCampaignId) await onMade(r, googleCampaignId);
    results.push({ ...base, status: "ok", googleCampaignId: googleCampaignId ?? undefined, errors: [] });
  }
  return results;
}

// Each kept campaign's status as Google has it now, and each account's
// conversion actions while a campaign there is paused: reads per account.
async function liveStatusesFor(
  accounts: AdsAccountRow[],
  created: CreatedCampaign[],
): Promise<{ statuses: LiveStatus[]; conversions: { customerId: string; actions: LiveConversion[] }[]; errors: string[] }> {
  const statuses: LiveStatus[] = [];
  const conversions: { customerId: string; actions: LiveConversion[] }[] = [];
  const errors: string[] = [];
  for (const account of accounts) {
    const ids = created.filter((c) => c.customerId === account.customer_id).map((c) => c.googleCampaignId);
    if (!ids.length) continue;
    const r = await readPlanCampaignStatuses(account, ids);
    statuses.push(...r.statuses);
    if (r.conversions) conversions.push({ customerId: account.customer_id, actions: r.conversions });
    if (r.error) errors.push(r.error);
  }
  return { statuses, conversions, errors };
}

const invalid = () => NextResponse.json({ error: "Invalid request." }, { status: 400 });
const gone = () => NextResponse.json({ error: "This plan was deleted.", code: "gone" }, { status: 404 });

function failure(err: unknown, what: string) {
  if (err instanceof CampaignPlansSetupError || err instanceof AdsSetupError) {
    return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  }
  console.error(`Campaign plans: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}
