// A client's goals for a month and how they're pacing: GA4 sessions and key
// events by day (with the client's bot filter) and the synced Google Ads rows
// (never a Google Ads request), paced by lib/goals.ts. Computed on read,
// never stored. Server-only.
import type { ClientRecord } from "@/lib/clients";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { detectKeyMetric, ga4FailureMessage, runReportWithMeta } from "@/lib/ga4-api";
import { pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import { applyBotFilter } from "@/lib/bot-filter";
import { addDays, todayIn, todayUtc } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import { AdsReportTooLargeError, AdsSetupError, linkedAccounts, reportRows, type AdsAccountRow } from "@/lib/google-ads-store";
import { adsDataEnd, pickScope, scopeCoverage } from "@/lib/google-ads-report";
import { isNonprofit, profileOf } from "@/lib/onboarding";
import { DonationsSetupError, donationCounts, donationRows, firstSeen } from "@/lib/donations-store";
import { mainCurrency } from "@/lib/donation-report";
import { FormsSetupError, submissionCount, submissionRows } from "@/lib/form-submissions-store";
import {
  HISTORY_DAYS,
  addMonths,
  firstDay,
  firstWithData,
  goalLines,
  goalsAround,
  goalsFor,
  lastDay,
  monthOf,
  valuesOf,
  type AdsDays,
  type DonationDays,
  type FormDays,
  type Ga4Days,
  type GoalRow,
  type GoalsEdit,
  type GoalsView,
  type Unavailable,
} from "@/lib/goals";

// A GA4 property and a fresh token (the Clients overview has one already).
export type Ga4Access = { propertyId: string; token: string };

type ViewOptions = {
  ownerId: string;
  client: ClientRecord;
  // The client's saved goal rows.
  rows: GoalRow[];
  // null: the current month in the client's time zone.
  month: string | null;
  ga4?: Ga4Access | Unavailable;
  signal?: AbortSignal;
};

const needsGa4 = (v: { leads: number | null; sessions: number | null }) => v.leads != null || v.sessions != null;
const needsAds = (v: { adsSpend: number | null; adsCpl: number | null }) => v.adsSpend != null || v.adsCpl != null;
const needsDonations = (v: { raised?: number | null; newDonors?: number | null }) => v.raised != null || v.newDonors != null;
const needsForms = (v: { formSubmissions?: number | null; newSupporters?: number | null }) => v.formSubmissions != null || v.newSupporters != null;

export async function goalsView(o: ViewOptions): Promise<GoalsView> {
  const utcToday = todayUtc();
  const guess = o.month ?? monthOf(utcToday);
  // Which sources the goals need: for the current month, a month either side
  // too (the client's time zone decides which one it is).
  const around = o.month ? [valuesOf(goalsFor(o.rows, o.month))] : goalsAround(o.rows, guess);
  // A month starting after tomorrow (UTC) hasn't begun in any time zone.
  const future = o.month != null && firstDay(o.month) > addDays(utcToday, 1);
  const [ga4, accounts] = await Promise.all([
    around.some(needsGa4) && !future ? readGa4(o, guess, utcToday) : null,
    around.some(needsAds) ? readAccounts(o.ownerId, o.client.id) : null,
  ]);

  // Today in the client's time zone: its GA4 property's, else its Google Ads accounts'.
  const zone = (ga4 && "timeZone" in ga4 ? ga4.timeZone : null) ?? (Array.isArray(accounts) ? accounts.find((a) => a.time_zone)?.time_zone : null) ?? null;
  const today = todayIn(zone);
  const current = monthOf(today);
  const month = o.month ?? current;
  const row = goalsFor(o.rows, month);
  const goals = valuesOf(row);
  const scope = Array.isArray(accounts) ? adsScope(accounts, row?.currency ?? null) : null;
  const [ads, donations, forms] = await Promise.all([
    needsAds(goals) && firstDay(month) <= today && accounts ? readAdsDays(o.ownerId, accounts, scope, month) : null,
    needsDonations(goals) && firstDay(month) <= today ? readDonationDays(o.ownerId, o.client, month, row?.donationsCurrency ?? null) : null,
    needsForms(goals) && firstDay(month) <= today ? readFormDays(o.ownerId, o.client, month) : null,
  ]);

  return {
    month,
    current,
    goals,
    setIn: row?.month ?? null,
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt ?? null,
    currency: row?.currency ?? (scope && !("note" in scope) ? scope.currency || null : null),
    lines: goalLines(goals, month, today, ga4 ? ga4Days(ga4, month, today) : null, ads, donations, forms),
    nonprofit: isNonprofit(profileOf(o.client)),
  };
}

// The goals in effect for a month, for the editor, and the currency money
// goals would save in.
export async function goalsEdit(ownerId: string, client: ClientRecord, rows: GoalRow[], month: string, saveCurrency?: string | null): Promise<GoalsEdit> {
  const row = goalsFor(rows, month);
  const nonprofit = isNonprofit(profileOf(client));
  return {
    month,
    current: monthOf(todayUtc()),
    nonprofit,
    donationsCurrency: nonprofit ? await donationsCurrencyFor(ownerId, client.id, row) : null,
    goals: valuesOf(row),
    setIn: row?.month ?? null,
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt ?? null,
    saveCurrency: saveCurrency !== undefined ? saveCurrency : await saveCurrencyFor(ownerId, client.id, row),
  };
}

// Money goals save in the currency most of the client's Google Ads accounts
// use; without accounts, the one the goals in effect have.
export async function saveCurrencyFor(ownerId: string, clientId: string, row: GoalRow | null): Promise<string | null> {
  const accounts = await readAccounts(ownerId, clientId);
  const scope = Array.isArray(accounts) ? adsScope(accounts, null) : null;
  return (scope && !("note" in scope) ? scope.currency : null) || row?.currency || null;
}

// The raised goal saves in the currency most of the client's donations in the
// last year used; without donations, the one the goals in effect have.
export async function donationsCurrencyFor(ownerId: string, clientId: string, row: GoalRow | null): Promise<string | null> {
  try {
    const today = todayUtc();
    const rows = await donationRows(ownerId, clientId, addDays(today, -365), today);
    return mainCurrency(rows) || row?.donationsCurrency || null;
  } catch {
    return row?.donationsCurrency ?? null;
  }
}

// ---------- Donations (the app's stored donations; days in UTC) ----------

// Raised and new donors by day for the month, with the 8 weeks before it. A
// new donor counts on the day of their first donation to the client ever.
async function readDonationDays(ownerId: string, client: ClientRecord, month: string, currency: string | null): Promise<DonationDays | Unavailable> {
  if (!isNonprofit(profileOf(client))) {
    return { note: "Donation goals are for nonprofit clients: add Nonprofit to the client's types on Onboarding.", reason: "setup" };
  }
  try {
    const counts = await donationCounts(ownerId, client.id);
    if (!Object.values(counts).some((n) => n > 0)) {
      return { note: "Connect a donation platform or import donations (Integrations, Donations) to track this goal.", reason: "setup" };
    }
    const start = firstDay(month);
    const from = addDays(start, -HISTORY_DAYS);
    const rows = await donationRows(ownerId, client.id, from, lastDay(month));
    const cur = currency ?? (mainCurrency(rows) || null);
    const raised = new Map<string, number>();
    for (const r of rows) {
      if ((r.currency ?? "") !== (cur ?? "")) continue;
      const day = String(r.donated_at).slice(0, 10);
      raised.set(day, (raised.get(day) ?? 0) + (Number(r.amount) || 0));
    }
    const keys = [...new Set(rows.map((r) => r.donor_key).filter((k): k is string => !!k))];
    const first = await firstSeen(ownerId, client.id, keys);
    const newDonors = new Map<string, number>();
    for (const day of first.values()) if (day >= from) newDonors.set(day, (newDonors.get(day) ?? 0) + 1);
    let earliest: string | null = null;
    for (const r of rows) {
      const day = String(r.donated_at).slice(0, 10);
      if (!earliest || day < earliest) earliest = day;
    }
    return {
      through: addDays(todayUtc(), -1),
      historyFrom: earliest && earliest < start ? earliest : start,
      raised,
      newDonors,
      currency: cur,
    };
  } catch (err) {
    if (err instanceof DonationsSetupError) return { note: "Donations aren't set up in this app yet.", reason: "setup" };
    console.error("Goals: donations failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { note: "Donations couldn't load. Try again later.", reason: "error" };
  }
}

// ---------- Form submissions (the app's stored submissions; days in UTC) ----------

// Submissions and new supporters by day for the month, with the 8 weeks before
// it. A new supporter counts once, on the day their record was created.
async function readFormDays(ownerId: string, client: ClientRecord, month: string): Promise<FormDays | Unavailable> {
  if (!isNonprofit(profileOf(client))) {
    return { note: "Form goals are for nonprofit clients: add Nonprofit to the client's types on Onboarding.", reason: "setup" };
  }
  try {
    if (!(await submissionCount(ownerId, client.id))) {
      return { note: "Connect Engaging Networks or EveryAction (Integrations, Donations and forms) to track this goal.", reason: "setup" };
    }
    const start = firstDay(month);
    const rows = await submissionRows(ownerId, client.id, addDays(start, -HISTORY_DAYS), lastDay(month));
    const formSubmissions = new Map<string, number>();
    const newSupporters = new Map<string, number>();
    const counted = new Set<string>();
    let earliest = start;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const day = String(r.submitted_at).slice(0, 10);
      if (day < earliest) earliest = day;
      formSubmissions.set(day, (formSubmissions.get(day) ?? 0) + 1);
      const who = r.supporter_key ?? `anon:${i}`;
      if (r.new_supporter && !counted.has(who)) {
        counted.add(who);
        newSupporters.set(day, (newSupporters.get(day) ?? 0) + 1);
      }
    }
    return { through: addDays(todayUtc(), -1), historyFrom: earliest, formSubmissions, newSupporters };
  } catch (err) {
    if (err instanceof FormsSetupError) return { note: "Form submissions aren't set up in this app yet.", reason: "setup" };
    console.error("Goals: form submissions failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { note: "Form submissions couldn't load. Try again later.", reason: "error" };
  }
}

// ---------- GA4 ----------

type Ga4Read = { timeZone: string | null; sessions: Map<string, number>; leads: Map<string, number> };

async function ga4AccessFor(o: ViewOptions): Promise<Ga4Access | Unavailable> {
  if (o.ga4) return o.ga4;
  const conn = await getGa4Connection(o.ownerId, o.client.slug).catch(() => null);
  if (!conn?.refresh_token) return { note: "Connect Google Analytics to track this goal.", reason: "setup" };
  if (!conn.property_id) return { note: "Pick a GA4 property for this client to track this goal.", reason: "setup" };
  try {
    return { propertyId: conn.property_id, token: await getAccessToken(conn.refresh_token) };
  } catch {
    return { note: "Google access expired. Reconnect Google Analytics.", reason: "error" };
  }
}

// Sessions and key events by day for the month, with the 8 weeks before it
// for the projection (a month earlier when the month isn't known yet: the
// property's time zone decides it). A month that ended before yesterday (UTC)
// is over everywhere, so it needs no history.
async function readGa4(o: ViewOptions, month: string, utcToday: string): Promise<Ga4Read | Unavailable> {
  const access = await ga4AccessFor(o);
  if ("note" in access) return access;
  const over = o.month != null && lastDay(month) < addDays(utcToday, -1);
  const startDate = over ? firstDay(month) : addDays(firstDay(o.month ? month : addMonths(month, -1)), -HISTORY_DAYS);
  try {
    const keyMetric = await detectKeyMetric(access.propertyId, access.token, o.signal);
    const filters = parsePageFilters(new URLSearchParams());
    await applyBotFilter(filters, o.ownerId, o.client.slug);
    const { rows, timeZone } = await runReportWithMeta(
      access.propertyId,
      access.token,
      {
        dateRanges: [{ startDate, endDate: over ? lastDay(month) : "today" }],
        dimensions: [{ name: "date" }],
        metrics: [{ name: "sessions" }, { name: keyMetric }],
        limit: 1000,
        ...pageFilterExpr(filters),
      },
      o.signal
    );
    const sessions = new Map<string, number>();
    const leads = new Map<string, number>();
    for (const r of rows) {
      const raw = r.dimensionValues?.[0]?.value ?? "";
      if (!/^\d{8}$/.test(raw)) continue;
      const date = parseGa4Date(raw);
      sessions.set(date, Number(r.metricValues?.[0]?.value ?? 0) || 0);
      leads.set(date, Number(r.metricValues?.[1]?.value ?? 0) || 0);
    }
    return { timeZone, sessions, leads };
  } catch (err) {
    if (o.signal?.aborted) throw err;
    console.error("Goals: GA4 failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { note: ga4FailureMessage(err), reason: "error" };
  }
}

// Complete through yesterday in the property's time zone; the history may
// start on the first day with any sessions (before it the property had none).
function ga4Days(r: Ga4Read | Unavailable, month: string, today: string): Ga4Days | Unavailable {
  if ("note" in r) return r;
  const start = firstDay(month);
  return {
    through: addDays(today, -1),
    historyFrom: firstWithData(r.sessions, addDays(start, -HISTORY_DAYS), addDays(start, -1)) ?? start,
    sessions: r.sessions,
    leads: r.leads,
  };
}

// ---------- Google Ads (synced rows only) ----------

async function readAccounts(ownerId: string, clientId: string): Promise<AdsAccountRow[] | Unavailable> {
  try {
    return await linkedAccounts(ownerId, clientId);
  } catch (e) {
    if (e instanceof AdsSetupError) return { note: "Google Ads isn't set up in this app yet.", reason: "setup" };
    console.error("Goals: Google Ads accounts failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return { note: "Google Ads data couldn't load. Try again later.", reason: "error" };
  }
}

// The accounts the money goals count ("" when they don't say their currency).
type AdsScope = { currency: string; accounts: AdsAccountRow[] } | Unavailable;

// The accounts in the goals' currency (totals never add up currencies);
// without one saved, the currency most of the client's accounts use.
function adsScope(accounts: AdsAccountRow[], currency: string | null): AdsScope {
  if (!accounts.length) return { note: "Link Google Ads accounts to this client to track this goal.", reason: "setup" };
  const scope = pickScope(
    accounts.map((a) => ({ customerId: a.customer_id, currencyCode: a.currency_code })),
    { currency }
  );
  if (currency && scope.currency !== currency) {
    return { note: `None of the client's Google Ads accounts report in ${currency}, the goal's currency.`, reason: "setup" };
  }
  return { currency: scope.currency, accounts: accounts.filter((a) => scope.customerIds.includes(a.customer_id)) };
}

// Each synced day is complete up to the day before its account's last sync
// (that day was still running); the scope is complete through the earliest.
// Also used by the monthly reports.
export function adsThrough(accounts: AdsAccountRow[]): string | null {
  let through: string | null = null;
  for (const a of accounts) {
    const t = adsDataEnd(a.time_zone, a.last_synced_at);
    if (t && (!through || t < through)) through = t;
  }
  return through;
}

// Spend and conversions by day for the month, with the 8 weeks before it
// (from the first day every account has synced, and with any spend).
async function readAdsDays(
  ownerId: string,
  accounts: AdsAccountRow[] | Unavailable,
  scope: AdsScope | null,
  month: string
): Promise<AdsDays | Unavailable> {
  if (!Array.isArray(accounts)) return accounts;
  if (!scope) return { note: "Google Ads data couldn't load. Try again later.", reason: "error" };
  if ("note" in scope) return scope;
  const synced = scope.accounts.filter((a) => a.backfilled_at);
  const through = adsThrough(synced);
  if (!synced.length || !through) return { note: "The client's Google Ads accounts are still syncing.", reason: "waiting" };
  const { dataStart } = scopeCoverage(
    synced.map((a) => ({ timeZone: a.time_zone, backfilledAt: a.backfilled_at, lastSyncedAt: a.last_synced_at }))
  );
  const start = firstDay(month);
  const end = lastDay(month);
  const windowStart = addDays(start, -HISTORY_DAYS);
  // A month that's over needs no history.
  let from = through >= end ? start : windowStart;
  if (dataStart && dataStart > from) from = dataStart;
  const to = through < end ? through : end;
  try {
    const rows = from <= to ? await reportRows(ownerId, synced.map((a) => a.customer_id), from, to) : [];
    const spend = new Map<string, number>();
    const conversions = new Map<string, number>();
    for (const r of rows) {
      const date = String(r.date).slice(0, 10);
      spend.set(date, (spend.get(date) ?? 0) + (Number(r.cost_micros) || 0) / 1_000_000);
      conversions.set(date, (conversions.get(date) ?? 0) + (Number(r.conversions) || 0));
    }
    return {
      through,
      dataStart,
      historyFrom: firstWithData(spend, windowStart, addDays(start, -1)) ?? start,
      spend,
      conversions,
    };
  } catch (e) {
    if (e instanceof AdsReportTooLargeError) return { note: "This month has too much Google Ads data to add up here.", reason: "error" };
    console.error("Goals: Google Ads rows failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return { note: "Google Ads data couldn't load. Try again later.", reason: "error" };
  }
}
