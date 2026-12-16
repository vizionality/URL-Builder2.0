// Every anomaly check for one client, as the Anomalies tab (GET /api/anomalies)
// and the daily email see them: GA4 (one report through the Signals engine,
// its settled signals stored like the Signals tab does), the synced Google Ads
// rows (never a request to Google Ads), the connections, and who acknowledged
// what. Server-only; the detectors themselves are pure, in lib/anomaly-detect.ts.
import { LAUNCH_ALERT_DAYS, launchAnomalies } from "@/lib/competitor-alerts";
import { recentLaunches } from "@/lib/competitors-store";
import type { ClientRecord } from "@/lib/clients";
import { getGa4Connection } from "@/lib/ga4-connection";
import { TokenRefreshError, getAccessToken } from "@/lib/google-oauth";
import { listGoogleAccounts, markNeedsReconnect, type GoogleAccount } from "@/lib/google-accounts";
import { applyBotFilter } from "@/lib/bot-filter";
import { pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import { addDays, todayIn, todayUtc } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import { loadSignals, persistSignals } from "@/lib/indicators/store";
import { LOOKBACK_DAYS } from "@/lib/signals-ga4";
import { Ga4Error, detectKeyMetric, runReportWithMeta } from "@/lib/ga4-api";
import { AdsSetupError, linkedAccounts, reportRows, type AdsAccountRow } from "@/lib/google-ads-store";
import { grantData } from "@/lib/ad-grants-data";
import { grantAnomalies } from "@/lib/ad-grants-alerts";
import { formatCustomerId } from "@/lib/google-ads-core";
import { AnomalySetupError, listAnomalyAcks, type AnomalyAck } from "@/lib/anomaly-store";
import {
  adsAnomalies,
  adsEvaluationDay,
  adsReadRange,
  connectionAnomalies,
  dedupeGa4,
  denseGa4Daily,
  ga4BreakAnomalies,
  ga4Indicators,
  ga4TrackingAnomalies,
  settledSignals,
  type AdsAccountInput,
  type LoginState,
  type LoginUse,
} from "@/lib/anomaly-detect";
import { GA4_METRICS, parseGa4BreakId, sortAnomalies, type Anomaly } from "@/lib/anomalies";

type Ga4State = "ok" | "not_connected" | "no_property" | "expired" | "no_access" | "error";
type AdsState = "ok" | "no_accounts" | "waiting" | "setup" | "error";

type Ga4Part = {
  state: Ga4State;
  anomalies: Anomaly[];
  email: string | null;
  checkedThrough: string | null;
  // When each stored Signals row was acknowledged: "metric|direction|date".
  signalAcks: Map<string, string | null>;
};

// What GET /api/anomalies answers.
export type AnomalyRun = {
  ranAt: string;
  anomalies: Anomaly[];
  sources: {
    ga4: { state: Ga4State; checkedThrough: string | null };
    googleAds: { state: AdsState; accounts: number; checkedThrough: string | null };
  };
  acks: "setup" | "ok";
};

// GA4: the same 400 days, bot filter and engine as the Signals charts, in one
// report (sessions and key events by day).
async function ga4Part(userId: string, client: ClientRecord): Promise<Ga4Part> {
  const none = (state: Ga4Part["state"], email: string | null = null): Ga4Part => ({ state, anomalies: [], email, checkedThrough: null, signalAcks: new Map() });
  const conn = await getGa4Connection(userId, client.slug).catch(() => null);
  if (!conn?.refresh_token) return none("not_connected");
  if (!conn.property_id) return none("no_property");
  const propertyId = conn.property_id;

  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch (e) {
    if (e instanceof TokenRefreshError && e.invalidGrant) {
      // Remember it on the login so every page can say it needs reconnecting.
      if (client.google_account_id) await markNeedsReconnect(userId, client.google_account_id, "Google rejected the saved access.").catch(() => {});
      return none("expired", conn.email);
    }
    return none("error");
  }

  const filters = parsePageFilters(new URLSearchParams());
  await applyBotFilter(filters, userId, client.slug);
  const end = todayUtc();
  const start = addDays(end, -(LOOKBACK_DAYS - 1));
  let rows;
  let timeZone: string | null;
  try {
    const keyMetric = await detectKeyMetric(propertyId, token);
    ({ rows, timeZone } = await runReportWithMeta(propertyId, token, {
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: "date" }],
      metrics: [{ name: "sessions" }, { name: keyMetric }],
      ...pageFilterExpr(filters),
    }));
  } catch (e) {
    if (e instanceof Ga4Error && e.status === 403) return none("no_access", conn.email);
    console.error("anomalies: GA4 report failed:", e instanceof Error ? e.message : e);
    return none("error");
  }

  const byDate = new Map<string, { sessions: number; conversions: number }>();
  for (const r of rows) {
    const raw = r.dimensionValues?.[0]?.value ?? "";
    if (!/^\d{8}$/.test(raw)) continue;
    byDate.set(parseGa4Date(raw), { sessions: Number(r.metricValues?.[0]?.value ?? 0), conversions: Number(r.metricValues?.[1]?.value ?? 0) });
  }
  const series = denseGa4Daily(start, end, byDate);
  const payloads = ga4Indicators(series);
  // GA4's days are in the property's time zone: its today is still coming in.
  const propertyYesterday = timeZone ? addDays(todayIn(timeZone), -1) : addDays(end, -2);
  const lastComplete = propertyYesterday < end ? propertyYesterday : end;

  // Store the settled signals like the Signals tab does, so acknowledging an
  // episode here also clears it there.
  const signalAcks = new Map<string, string | null>();
  try {
    await Promise.all(GA4_METRICS.map((m) => persistSignals(userId, propertyId, m.id, settledSignals(payloads[m.id]))));
    const stored = await Promise.all(GA4_METRICS.map((m) => loadSignals(userId, propertyId, m.id)));
    for (const s of stored.flat()) signalAcks.set(`${s.metric}|${s.direction}|${s.fired_on}`, s.acknowledged_at);
  } catch (e) {
    console.error("anomalies: signal history unavailable:", e instanceof Error ? e.message : e);
  }

  return {
    state: "ok",
    anomalies: dedupeGa4([...ga4BreakAnomalies(series, payloads), ...ga4TrackingAnomalies(series, lastComplete)]),
    email: conn.email,
    checkedThrough: lastComplete,
    signalAcks,
  };
}

type AdsPart = {
  state: AdsState;
  anomalies: Anomaly[];
  accounts: AdsAccountRow[];
  checkedThrough: string | null;
};

function adsInput(a: AdsAccountRow): AdsAccountInput {
  return {
    customerId: a.customer_id,
    name: a.name,
    currencyCode: a.currency_code,
    timeZone: a.time_zone,
    backfilledAt: a.backfilled_at,
    lastSyncedAt: a.last_synced_at,
  };
}

// Google Ads: the synced rows only, never a request to Google Ads.
async function adsPart(ownerId: string, clientId: string): Promise<AdsPart> {
  try {
    const accounts = await linkedAccounts(ownerId, clientId);
    if (!accounts.length) return { state: "no_accounts", anomalies: [], accounts, checkedThrough: null };
    const synced = accounts.map(adsInput).filter((a) => adsEvaluationDay(a) !== null);
    const range = adsReadRange(synced);
    if (!range) return { state: "waiting", anomalies: [], accounts, checkedThrough: null };
    const rows = await reportRows(ownerId, synced.map((a) => a.customerId), range.start, range.end);
    return { state: "ok", anomalies: adsAnomalies(synced, rows), accounts, checkedThrough: range.end };
  } catch (e) {
    if (e instanceof AdsSetupError) return { state: "setup", anomalies: [], accounts: [], checkedThrough: null };
    console.error("anomalies: Google Ads data unavailable:", e instanceof Error ? e.message : e);
    return { state: "error", anomalies: [], accounts: [], checkedThrough: null };
  }
}

// Ad Grants accounts: each one's months, structure and checklist against the
// program's rules (synced data only). A failure leaves that account out.
// Competitor Ads' new launches of the last week (any read: Refresh or the weekly watch).
async function launchesPart(ownerId: string, clientId: string): Promise<Anomaly[]> {
  try {
    return launchAnomalies(await recentLaunches(ownerId, clientId, addDays(todayUtc(), -LAUNCH_ALERT_DAYS)));
  } catch (e) {
    console.error("anomalies: competitor launches unavailable:", e instanceof Error ? e.message : e);
    return [];
  }
}

async function grantsPart(ownerId: string, accounts: AdsAccountRow[]): Promise<Anomaly[]> {
  const grants = accounts.filter((a) => a.ad_grants && a.backfilled_at);
  const lists = await Promise.all(
    grants.map(async (a) => {
      try {
        const g = await grantData(ownerId, a, 3);
        return grantAnomalies({
          customerId: a.customer_id,
          label: a.name || formatCustomerId(a.customer_id),
          path: `/ad-grants?account=${a.customer_id}`,
          today: g.today,
          dataEnd: g.dataEnd,
          check: g.check,
          structure: g.structure.state === "ok" && g.structure.readAt ? { checks: g.structure.checks, readOn: g.structure.readAt.slice(0, 10) } : null,
          checklist: g.checklist,
        });
      } catch (e) {
        console.error("anomalies: Ad Grants check failed:", e instanceof Error ? e.message : e);
        return [];
      }
    })
  );
  return lists.flat();
}

// Every check on one client of the account `ownerId`, with who acknowledged
// what. `logins` lets a caller checking several clients read the account's
// Google logins once.
export async function runAnomalyChecks(ownerId: string, client: ClientRecord, logins?: Promise<GoogleAccount[]>): Promise<AnomalyRun> {
  const now = new Date();
  const [ga4, ads, loginList, acks] = await Promise.all([
    ga4Part(ownerId, client),
    adsPart(ownerId, client.id),
    (logins ?? listGoogleAccounts(ownerId)).catch((): GoogleAccount[] => []),
    listAnomalyAcks(ownerId, client.id).catch((e: unknown): AnomalyAck[] | null => {
      if (!(e instanceof AnomalySetupError)) console.error("anomalies: acknowledgements unavailable:", e instanceof Error ? e.message : e);
      return e instanceof AnomalySetupError ? null : [];
    }),
  ]);

  // Which of the client's sources each Google login serves.
  const uses = new Map<string, LoginUse[]>();
  const addUse = (id: string | null, what: LoginUse) => {
    if (!id) return;
    const list = uses.get(id) ?? [];
    if (!list.includes(what)) uses.set(id, [...list, what]);
  };
  addUse(client.google_account_id, "Google Analytics");
  addUse(client.gsc_google_account_id, "Search Console");
  for (const a of ads.accounts) addUse(a.google_account_id, "Google Ads");
  const expiredNow = ga4.state === "expired" ? now.toISOString() : null;
  const loginStates: LoginState[] = loginList
    .filter((l) => uses.has(l.id))
    .map((l) => ({
      id: l.id,
      email: l.email,
      needsReconnectSince: l.needs_reconnect_at ?? (l.id === client.google_account_id ? expiredNow : null),
      uses: uses.get(l.id)!,
    }));
  // A client still on the original login (no login row of its own).
  if (expiredNow && !client.google_account_id) {
    loginStates.push({ id: "default", email: ga4.email, needsReconnectSince: expiredNow, uses: ["Google Analytics"] });
  }
  const emails = new Map(loginList.map((l) => [l.id, l.email]));

  const connections = connectionAnomalies({
    logins: loginStates,
    ga4AccessLost: ga4.state === "no_access" ? { email: ga4.email } : null,
    ads: ads.accounts.map((a) => ({
      ...adsInput(a),
      status: a.status,
      loginId: a.google_account_id,
      loginEmail: a.google_account_id ? (emails.get(a.google_account_id) ?? null) : null,
      createdAt: a.created_at ?? null,
    })),
    now,
  });

  const [grants, launches] = await Promise.all([grantsPart(ownerId, ads.accounts), launchesPart(ownerId, client.id)]);
  const all = [...ga4.anomalies, ...ads.anomalies, ...grants, ...launches, ...connections];
  const ackById = new Map((acks ?? []).map((a) => [a.anomaly_id, a]));
  for (const a of all) {
    const saved = ackById.get(a.id);
    if (saved) {
      a.acknowledgedAt = saved.acknowledged_at;
      a.acknowledgedBy = saved.acknowledged_by;
      continue;
    }
    // A GA4 shift acknowledged on the Signals tab (any of its signals).
    const shift = parseGa4BreakId(a.id);
    if (shift && a.signalDates) {
      a.acknowledgedAt = a.signalDates.map((d) => ga4.signalAcks.get(`${shift.metric}|${shift.direction}|${d}`)).find(Boolean) ?? null;
    }
  }

  return {
    ranAt: now.toISOString(),
    anomalies: sortAnomalies(all),
    sources: {
      ga4: { state: ga4.state, checkedThrough: ga4.checkedThrough },
      googleAds: { state: ads.state, accounts: ads.accounts.length, checkedThrough: ads.checkedThrough },
    },
    acks: acks === null ? "setup" : "ok",
  };
}
