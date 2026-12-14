import { NextResponse } from "next/server";
import type { ResultsState } from "@/lib/content";
import { contentContext } from "@/lib/content-api";
import { detectKeyMetric, propertyMeta, runReportWithMeta, type RawRow } from "@/lib/ga4-api";
import { pageFilterExpr } from "@/lib/ga4-filters";
import { todayIn } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import { linkedAccounts } from "@/lib/google-ads-store";
import { ga4Access, ga4Failed, readAds, type Ga4Access, type Range } from "@/lib/campaign-data";
import { CampaignPlansSetupError, getPlan } from "@/lib/campaign-plan-store";
import {
  MAX_RESULT_DAYS,
  adsDays,
  ga4Days,
  ga4Names,
  lastCompleteDay,
  planResults,
  resultsWindow,
  type Ga4DayRow,
  type PlanResultsResponse,
} from "@/lib/campaign-plan-results";

export const maxDuration = 60;

const LABEL = "Campaign plan results";

// GA4 rows: a day per campaign name of the plan (at most 50).
const MAX_GA4_ROWS = (MAX_RESULT_DAYS + 10) * 50;

// A plan against what ran, from its first campaign's start to the client's
// last complete day (in its GA4 property's time zone, else its Google Ads
// accounts', else UTC): each campaign's GA4 sessions, engaged sessions and key
// events by its name (the client's bot filter), and for Google Ads campaigns
// the synced spend, clicks and conversions of the campaigns with its name
// (never a Google Ads request) up to the last complete synced day, against its
// budget for the same days. Computed on read, never stored. Any team member
// who can see the client; not on shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const signal = req.signal;
  const noStore = { headers: { "cache-control": "no-store" } };
  try {
    const rec = await getPlan(me.id, client.id, new URL(req.url).searchParams.get("id") ?? "");
    if (!rec) return NextResponse.json({ error: "This plan was deleted, or it isn't this client's.", code: "deleted" }, { status: 404 });
    const plan = rec.plan;

    const access = await ga4Access(me.id, client.slug);
    let ga4State: ResultsState = "state" in access ? access : { state: "ok" };
    let zone: string | null = null;
    if (!("state" in access)) {
      try {
        zone = (await propertyMeta(access.propertyId, access.token, signal)).timeZone;
      } catch (err) {
        ga4State = ga4Failed(err, signal, LABEL);
      }
    }
    zone ??= await adsZone(me.id, client.id);
    const through = lastCompleteDay(todayIn(zone));
    const window = resultsWindow(plan, through);

    if (window.state !== "ok") {
      // Nothing to read yet: the plan's campaigns with their budgets.
      const body: PlanResultsResponse = {
        window,
        through,
        ga4: ga4State,
        ga4Cut: false,
        ads: null,
        ...planResults({ plan, through, ga4: null, ads: null, adsCurrency: null, adsStart: null, adsEnd: null }),
        currency: plan.currency,
      };
      return NextResponse.json(body, noStore);
    }

    const range = { startDate: window.start, endDate: window.end };
    const [ga4, ads] = await Promise.all([
      ga4State.state === "ok" && !("state" in access) ? planGa4(access, ga4Names(plan), range, signal) : { state: ga4State, rows: [], cut: false },
      // Accounts in the plan's currency when some use it, so spend compares with its budgets.
      readAds(me.id, client.id, range, LABEL, plan.currency),
    ]);
    const adsOk = ads.status.state === "ok" ? ads.status : null;
    const body: PlanResultsResponse = {
      window,
      through,
      ga4: ga4.state,
      ga4Cut: ga4.cut,
      ads: ads.status,
      ...planResults({
        plan,
        through,
        ga4: ga4.state.state === "ok" ? ga4Days(ga4.rows) : null,
        ads: adsOk ? adsDays(ads.rows) : null,
        adsCurrency: adsOk?.currency ?? null,
        // Spend runs to the last complete synced day, compared with the plan for the same days.
        adsStart: adsOk?.dataStart ?? null,
        adsEnd: adsOk?.dataEnd ?? null,
      }),
      currency: plan.currency,
    };
    return NextResponse.json(body, noStore);
  } catch (err) {
    if (signal.aborted) return new NextResponse(null, { status: 499 });
    if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
    console.error("Campaign plans: couldn't load the results:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the results. Try again." }, { status: 500 });
  }
}

// The client's Google Ads accounts' time zone, for a client without GA4.
async function adsZone(ownerId: string, clientId: string): Promise<string | null> {
  try {
    return (await linkedAccounts(ownerId, clientId)).find((a) => a.time_zone)?.time_zone ?? null;
  } catch {
    return null;
  }
}

const num = (r: RawRow, i: number) => Number(r.metricValues?.[i]?.value ?? 0) || 0;
const dim = (r: RawRow, i: number) => r.dimensionValues?.[i]?.value ?? "";

// GA4 by day and campaign name, for the plan's campaign names only (in any case).
// `cut`: GA4 had more rows than the report reads (its row count says so).
async function planGa4(access: Ga4Access, names: string[], range: Range, signal: AbortSignal): Promise<{ state: ResultsState; rows: Ga4DayRow[]; cut: boolean }> {
  if (!names.length) return { state: { state: "ok" }, rows: [], cut: false };
  try {
    const keyMetric = await detectKeyMetric(access.propertyId, access.token, signal);
    const only = { filter: { fieldName: "sessionCampaignName", inListFilter: { values: names, caseSensitive: false } } };
    const { rows: raw, rowCount } = await runReportWithMeta(
      access.propertyId,
      access.token,
      {
        dateRanges: [range],
        dimensions: [{ name: "date" }, { name: "sessionCampaignName" }],
        metrics: ["sessions", "engagedSessions", keyMetric, "totalRevenue"].map((name) => ({ name })),
        limit: MAX_GA4_ROWS,
        ...pageFilterExpr(access.filters, [only]),
      },
      signal
    );
    const rows: Ga4DayRow[] = [];
    for (const r of raw) {
      const date = dim(r, 0);
      if (!/^\d{8}$/.test(date)) continue;
      rows.push({
        date: parseGa4Date(date),
        name: dim(r, 1),
        sessions: num(r, 0),
        engagedSessions: num(r, 1),
        keyEvents: num(r, 2),
        revenue: num(r, 3),
      });
    }
    return { state: { state: "ok" }, rows, cut: rowCount > raw.length };
  } catch (err) {
    return { state: ga4Failed(err, signal, LABEL), rows: [], cut: false };
  }
}
