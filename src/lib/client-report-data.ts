// A client's monthly report: the numbers (server-only). GA4 with the client's
// bot filter, the month's goals, Search Console, the synced Google Ads rows
// (never a Google Ads request) and the posts that went out, each against the
// month before and the same month a year earlier. Computed on read, never
// stored; lib/client-report.ts shapes it and writes what Claude reads.
import type { ClientRecord } from "@/lib/clients";
import { getGa4Connection, type Ga4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { detectKeyMetric, ga4FailureMessage, propertyMeta, runReport, type RawRow } from "@/lib/ga4-api";
import { pageFilterExpr } from "@/lib/ga4-filters";
import { explainFilters, rangeIndex, runTolerant, type ExplainCtx } from "@/lib/explain-ga4";
import { EXPLAIN_BREAKDOWNS, formatDay, gaName, type BreakdownId, type Period, type RangeRow, type Vals } from "@/lib/explain";
import { addDays, todayIn } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import { GscAccessError, searchAnalytics } from "@/lib/gsc";
import { itemsOf, totalsOf, type GscRow } from "@/lib/gsc-report";
import { AdsReportTooLargeError, AdsSetupError, linkedAccounts, reportRows, type AdsAccountRow } from "@/lib/google-ads-store";
import { pickScope, scopeCoverage } from "@/lib/google-ads-report";
import { MetaReportTooLargeError, MetaSetupError, linkedMetaAccounts, metaFirstDays, metaReportRows, metaSyncStates } from "@/lib/meta-store";
import { metaDataEnd } from "@/lib/meta-report";
import { goalsFor, hasGoals, valuesOf, type GoalReason, type GoalRow, type GoalsView } from "@/lib/goals";
import { adsThrough, goalsView } from "@/lib/goals-progress";
import { GoalsSetupError, goalRows } from "@/lib/goals-store";
import { ContentSetupError, postedInRange } from "@/lib/content-store";
import { MAX_DRAFTS_PER_CLIENT, resultsFrom } from "@/lib/content";
import { readClientData } from "@/lib/client-data-store";
import { getSnapshot } from "@/lib/search-snapshots-store";
import { localSummary, moveUpAdvice, type Listing, type LocalRanking } from "@/lib/local-rankings";
import { isNonprofit, profileOf } from "@/lib/onboarding";
import { DonationsSetupError, donationCounts, donationRows, firstSeen } from "@/lib/donations-store";
import { adSpend } from "@/lib/donation-ads";
import { donationsReport, mainCurrency, type ReportDonations } from "@/lib/donation-report";
import { FormsSetupError, submissionCount, submissionRows } from "@/lib/form-submissions-store";
import { formsReport, type ReportForms } from "@/lib/form-report";
import { bulkSocialPosts, contentSocialPosts, dayPosted, socialPostResults, type PostTotals } from "@/lib/social-report";
import {
  BREAKDOWN_KEYS,
  BREAKDOWN_ROW_LIMIT,
  EMPTY_GA4_TOTALS,
  MAX_REPORT_POSTS,
  SUMMARY_BREAKDOWNS,
  TABLE_BREAKDOWNS,
  adsSummary,
  fillDays,
  GSC_LAG_DAYS,
  gscEarliest,
  gscMovers,
  gscThrough,
  gscTop,
  linksBuilt,
  metaSummary,
  periodsThrough,
  readTotals,
  reportDrivers,
  reportPeriods,
  tableRows,
  totalsMetrics,
  withData,
  type Ga4Totals,
  type GscMovers,
  type MonthlyReport,
  type ReportAds,
  type ReportMeta,
  type ReportExtras,
  type ReportGa4,
  type ReportGsc,
  type ReportPeriods,
  type ReportPost,
  type ReportPosts,
  type SourceIssue,
} from "@/lib/client-report";

const issue = (state: SourceIssue["state"], message: string): SourceIssue => ({ state, message });
const errText = (err: unknown) => (err instanceof Error ? err.message.slice(0, 200) : "unknown");
const range = (p: Period) => ({ startDate: p.start, endDate: p.end });
const num = (r: RawRow, i: number) => Number(r.metricValues?.[i]?.value ?? 0) || 0;

export type LoadOptions = {
  ownerId: string;
  client: ClientRecord;
  month: string;
  // Also read what only the summary uses (more GA4 breakdowns, Search Console's movers).
  ai: boolean;
  signal?: AbortSignal;
};

export type LoadedReport = { report: MonthlyReport; extras: ReportExtras };

// The month's report, or null while the month has no complete day yet in the
// client's time zone.
export async function loadReport(o: LoadOptions): Promise<LoadedReport | null> {
  const [conn, accounts, goalRowList, bulk] = await Promise.all([
    getGa4Connection(o.ownerId, o.client.slug).catch(() => null),
    readAccounts(o.ownerId, o.client.id),
    readGoalRows(o.ownerId, o.client.id),
    readClientData(o.ownerId, o.client.slug, "bulkProjects").catch((err) => {
      console.error("Report: Bulk Builder rows skipped:", errText(err));
      return null;
    }),
  ]);
  const ga4 = await ga4Ready(o, conn);
  // Today in the client's time zone: its GA4 property's, else its Google Ads accounts', else UTC.
  const zone =
    ("ctx" in ga4 ? ga4.timeZone : null) ?? (Array.isArray(accounts) ? accounts.find((a) => a.time_zone)?.time_zone : null) ?? null;
  const today = todayIn(zone);
  const periods = reportPeriods(o.month, today);
  if (!periods) return null;
  const dayOf = (iso: string) => {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? todayIn(zone, new Date(t)) : "";
  };

  const [ga4Part, goals, gsc, ads, meta, posts, local, donations, forms] = await Promise.all([
    "ctx" in ga4 ? readGa4(ga4, periods, today, o.ai) : { section: ga4, drivers: null },
    readGoals(o, goalRowList, ga4),
    readGsc(conn, periods, today, o.ai),
    readAds(o.ownerId, accounts, periods),
    readMeta(o.ownerId, o.client.id, periods),
    readPosts(o, "ctx" in ga4 ? ga4.ctx : null, periods, dayOf, bulk),
    readLocal(o),
    readDonations(o, periods),
    readForms(o, periods),
  ]);
  return {
    report: {
      client: { name: o.client.name, domain: o.client.domain },
      month: o.month,
      today,
      periods,
      ga4: ga4Part.section,
      goals,
      gsc: gsc.section,
      ads,
      meta,
      posts,
      local,
      ...(donations ? { donations } : {}),
      ...(forms ? { forms } : {}),
    },
    extras: { drivers: ga4Part.drivers, queries: gsc.queries, pages: gsc.pages },
  };
}

// ---------- Google Maps (Home services) ----------

// The latest Google Maps read from the SEO tab, or null (other sectors, never
// read, or the table missing). Never a SearchApi request.
async function readLocal(o: LoadOptions): Promise<MonthlyReport["local"]> {
  if (profileOf(o.client).sector !== "home_services") return null;
  const [row, listingRow] = await Promise.all([
    getSnapshot<{ rankings: LocalRanking[] }>(o.ownerId, o.client.id, "local_rankings").catch(() => null),
    getSnapshot<Listing>(o.ownerId, o.client.id, "local_listing").catch(() => null),
  ]);
  const rankings = row?.data?.rankings ?? [];
  if (!row?.fetched_at || !rankings.length) return null;
  const listing = listingRow?.data ?? null;
  // The 3 most useful steps; "pick your listing" is the agency's, not the client's.
  const advice = moveUpAdvice(rankings, listing, row.area).filter((a) => a.id !== "listing").slice(0, 3);
  return { readAt: row.fetched_at, area: row.area, rankings, summary: localSummary(rankings, listing), advice };
}

// ---------- GA4 ----------

type Ga4Ready = { ctx: ExplainCtx; timeZone: string | null; currency: string | null };

async function ga4Ready(o: LoadOptions, conn: Ga4Connection | null): Promise<Ga4Ready | SourceIssue> {
  if (!conn?.refresh_token) return issue("not_connected", "Google Analytics isn't connected. Connect it on the Integrations page.");
  if (!conn.property_id) return issue("no_property", "No GA4 property is picked for this client. Pick one on the Integrations page.");
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch {
    return issue("error", "Google access expired. Reconnect Google Analytics on the Integrations page.");
  }
  const propertyId = conn.property_id;
  try {
    const [filters, keyMetric, meta] = await Promise.all([
      explainFilters(o.ownerId, o.client, ""),
      detectKeyMetric(propertyId, token, o.signal),
      propertyMeta(propertyId, token, o.signal),
    ]);
    return {
      ctx: { ...filters, client: o.client, propertyId, token, keyMetric, signal: o.signal },
      timeZone: meta.timeZone,
      currency: meta.currency,
    };
  } catch (err) {
    if (o.signal?.aborted) throw err;
    console.error("Report: GA4 failed:", errText(err));
    return issue("error", ga4FailureMessage(err));
  }
}

const BREAKDOWN_FIELD = new Map(EXPLAIN_BREAKDOWNS.map((b) => [b.id, b.field]));

function readVals(r: RawRow, keys: string[]): Vals {
  const v: Vals = {};
  keys.forEach((k, i) => {
    v[k] = num(r, i);
  });
  return v;
}

// Totals for the three periods, sessions and key events by day, and a report
// per breakdown with this month and the month before (the tables, plus the
// rest of Ask AI's breakdowns when the summary needs them), 5 to a batch.
async function readGa4(
  g: Ga4Ready,
  p: ReportPeriods,
  today: string,
  ai: boolean
): Promise<{ section: ReportGa4 | SourceIssue; drivers: ReportExtras["drivers"] }> {
  const { ctx } = g;
  const filter = pageFilterExpr(ctx.filters);
  const metrics = BREAKDOWN_KEYS.map((k) => ({ name: gaName(k, ctx.keyMetric) }));
  const ids: BreakdownId[] = [...TABLE_BREAKDOWNS, ...(ai ? SUMMARY_BREAKDOWNS : [])];
  const bodies: unknown[] = [
    { dateRanges: [range(p.current), range(p.previous), range(p.lastYear)], metrics: totalsMetrics(ctx.keyMetric), ...filter },
    {
      dateRanges: [{ startDate: p.previous.start, endDate: p.current.end }],
      dimensions: [{ name: "date" }],
      metrics: [{ name: "sessions" }, { name: ctx.keyMetric }],
      limit: 1000,
      ...filter,
    },
    ...ids.map((id) => ({
      dateRanges: [range(p.current), range(p.previous)],
      dimensions: [{ name: BREAKDOWN_FIELD.get(id)! }],
      metrics,
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: BREAKDOWN_ROW_LIMIT,
      ...filter,
    })),
  ];
  let results: (RawRow[] | null)[];
  try {
    results = await runTolerant(ctx, bodies);
  } catch (err) {
    if (ctx.signal?.aborted) throw err;
    console.error("Report: GA4 failed:", errText(err));
    return { section: issue("error", ga4FailureMessage(err)), drivers: null };
  }
  const [totalRows, dayRows, ...breakdownRows] = results;
  if (!totalRows) return { section: issue("error", "GA4 couldn't run this report. Try again."), drivers: null };

  const totals: Ga4Totals[] = [EMPTY_GA4_TOTALS, EMPTY_GA4_TOTALS, EMPTY_GA4_TOTALS];
  for (const r of totalRows) {
    const i = rangeIndex(r);
    if (i < totals.length) totals[i] = readTotals((r.metricValues ?? []).map((m) => m.value));
  }
  const comparison = { current: totals[0], previous: withData(totals[1]), lastYear: withData(totals[2]) };

  const byDate = new Map<string, { sessions: number; keyEvents: number }>();
  for (const r of dayRows ?? []) {
    const raw = r.dimensionValues?.[0]?.value ?? "";
    if (/^\d{8}$/.test(raw)) byDate.set(parseGa4Date(raw), { sessions: num(r, 0), keyEvents: num(r, 1) });
  }

  // GA4 sends at most BREAKDOWN_ROW_LIMIT rows (value x month): fewer means every row.
  const breakdowns: { id: BreakdownId; rows: RangeRow[]; complete: boolean }[] = [];
  ids.forEach((id, i) => {
    const rows = breakdownRows[i];
    if (!rows) return;
    const bySegment = new Map<string, Vals[]>();
    for (const r of rows) {
      const value = r.dimensionValues?.[0]?.value ?? "";
      const k = rangeIndex(r);
      if (k > 1) continue;
      let seg = bySegment.get(value);
      if (!seg) bySegment.set(value, (seg = [{}, {}]));
      seg[k] = readVals(r, BREAKDOWN_KEYS);
    }
    breakdowns.push({ id, rows: [...bySegment].map(([value, ranges]) => ({ value, ranges })), complete: rows.length < BREAKDOWN_ROW_LIMIT });
  });
  const table = (id: BreakdownId, o: { campaigns?: boolean; all?: boolean } = {}) => {
    const b = breakdowns.find((x) => x.id === id);
    return b ? tableRows(b.rows, { complete: b.complete, ...o }) : [];
  };

  const section: ReportGa4 = {
    state: "ok",
    currency: g.currency,
    botFilterOn: !ctx.filters.noBots && ctx.botRules > 0,
    botRules: ctx.botRules,
    totals: comparison,
    days: { current: fillDays(byDate, p.current), previous: fillDays(byDate, p.previous) },
    channels: table("channel", { all: true }),
    sources: table("sourceMedium"),
    campaigns: table("campaign", { campaigns: true }),
    pages: table("landingPage"),
  };
  return { section, drivers: ai ? reportDrivers(comparison, breakdowns, p, today) : null };
}

// ---------- Goals ----------

async function readGoalRows(ownerId: string, clientId: string): Promise<GoalRow[]> {
  try {
    return await goalRows(ownerId, clientId);
  } catch (err) {
    if (!(err instanceof GoalsSetupError)) console.error("Report: goals skipped:", errText(err));
    return [];
  }
}

// A source's problem as the kind of reason a goal line keeps.
function goalReason(s: SourceIssue): GoalReason {
  return s.state === "waiting" || s.state === "unavailable" || s.state === "error" ? s.state : "setup";
}

// The month's goals and where they ended (or are heading), with the GA4 access
// the report already has. Null when the month has no goals.
async function readGoals(o: LoadOptions, rows: GoalRow[], ga4: Ga4Ready | SourceIssue): Promise<GoalsView | null> {
  if (!hasGoals(valuesOf(goalsFor(rows, o.month)))) return null;
  try {
    return await goalsView({
      ownerId: o.ownerId,
      client: o.client,
      rows,
      month: o.month,
      ga4: "ctx" in ga4 ? { propertyId: ga4.ctx.propertyId, token: ga4.ctx.token } : { note: ga4.message, reason: goalReason(ga4) },
      signal: o.signal,
    });
  } catch (err) {
    if (o.signal?.aborted) throw err;
    console.error("Report: goals skipped:", errText(err));
    return null;
  }
}

// ---------- Search Console ----------

// Rows each query and page list asks for.
const GSC_ROWS = 1000;

async function readGsc(
  conn: Ga4Connection | null,
  p: ReportPeriods,
  today: string,
  ai: boolean
): Promise<{ section: ReportGsc | SourceIssue; queries: GscMovers | null; pages: GscMovers | null }> {
  const none = (s: SourceIssue) => ({ section: s, queries: null, pages: null });
  if (!conn?.refresh_token) return none(issue("not_connected", "Google isn't connected. Connect it on the Integrations page to add Search Console."));
  if (!conn.gsc_site_url) return none(issue("no_site", "No Search Console site is picked for this client. Pick one on the Integrations page."));
  const earliest = gscEarliest(today);
  if (p.current.start < earliest) return none(issue("unavailable", "Search Console keeps 16 months of data, so it no longer has this month."));
  let token: string;
  try {
    token = await getAccessToken(conn.gsc_refresh_token ?? conn.refresh_token);
  } catch {
    return none(issue("error", "Google access expired. Reconnect Google on the Integrations page."));
  }
  const site = conn.gsc_site_url;
  const covered = (q: Period) => q.start >= earliest;
  const read = (q: Period, dimension?: "query" | "page") =>
    searchAnalytics(token, site, { startDate: q.start, endDate: q.end, ...(dimension ? { dimensions: [dimension], rowLimit: GSC_ROWS } : {}) });
  const ifCovered = (q: Period, dimension?: "query" | "page"): Promise<GscRow[] | null> => (covered(q) ? read(q, dimension) : Promise.resolve(null));
  try {
    // Search Console's last days are still being counted: the numbers stop at
    // the last day it has finished (`gscThrough`), and the month before and a
    // year earlier count as many days, so a change never compares fewer days
    // with more.
    let through = p.current.end;
    if (p.current.end > addDays(today, -GSC_LAG_DAYS)) {
      const daily = await searchAnalytics(token, site, {
        startDate: p.current.start,
        endDate: p.current.end,
        dimensions: ["date"],
        rowLimit: GSC_ROWS,
        dataState: "final",
      });
      through = gscThrough(daily.map((r) => r.keys?.[0] ?? "").filter(Boolean).sort().at(-1) ?? null, today);
    }
    const days = periodsThrough(p, through);
    if (!days) return none(issue("waiting", "Search Console runs 2 to 3 days behind, so it doesn't have a complete day of this month yet."));
    const [cur, prev, lastYear, queries, prevQueries, pages, prevPages] = await Promise.all([
      read(days.current),
      ifCovered(days.previous),
      ifCovered(days.lastYear),
      read(days.current, "query"),
      ifCovered(days.previous, "query"),
      read(days.current, "page"),
      ifCovered(days.previous, "page"),
    ]);
    // No rows: Search Console has nothing for those days (before the site was added).
    const totals = (rows: GscRow[] | null) => (rows?.length ? totalsOf(rows) : null);
    const q = itemsOf(queries);
    const pq = prevQueries ? itemsOf(prevQueries) : null;
    const pg = itemsOf(pages);
    const ppg = prevPages ? itemsOf(prevPages) : null;
    return {
      section: {
        state: "ok",
        siteUrl: site,
        current: totalsOf(cur),
        previous: totals(prev),
        lastYear: totals(lastYear),
        through: days.current.end,
        queries: gscTop(q, pq),
        pages: gscTop(pg, ppg),
      },
      queries: ai && pq ? gscMovers(q, pq) : null,
      pages: ai && ppg ? gscMovers(pg, ppg) : null,
    };
  } catch (err) {
    if (err instanceof GscAccessError) return none(issue("error", err.message));
    console.error("Report: Search Console failed:", errText(err));
    return none(issue("error", "Search Console data couldn't load. Try again."));
  }
}

// ---------- Google Ads (synced rows only) ----------

async function readAccounts(ownerId: string, clientId: string): Promise<AdsAccountRow[] | SourceIssue> {
  try {
    return await linkedAccounts(ownerId, clientId);
  } catch (err) {
    if (err instanceof AdsSetupError) return issue("setup", "Google Ads isn't set up in this app yet.");
    console.error("Report: Google Ads accounts failed:", errText(err));
    return issue("error", "Google Ads data couldn't load. Try again.");
  }
}

// The accounts in the currency most of the client's accounts use (totals never
// add up currencies), from the first day all of them have synced through the
// last day all of them have (the month before and a year earlier then count
// as many days).
async function readAds(ownerId: string, accounts: AdsAccountRow[] | SourceIssue, p: ReportPeriods): Promise<ReportAds | SourceIssue> {
  if (!Array.isArray(accounts)) return accounts;
  if (!accounts.length) return issue("no_accounts", "No Google Ads accounts are linked to this client.");
  const scope = pickScope(
    accounts.map((a) => ({ customerId: a.customer_id, currencyCode: a.currency_code })),
    {}
  );
  const inScope = accounts.filter((a) => scope.customerIds.includes(a.customer_id));
  const synced = inScope.filter((a) => a.backfilled_at);
  if (!synced.length) return issue("waiting", "The client's Google Ads accounts are still on their first sync.");
  const { dataStart } = scopeCoverage(
    synced.map((a) => ({ timeZone: a.time_zone, backfilledAt: a.backfilled_at, lastSyncedAt: a.last_synced_at }))
  );
  if (dataStart && dataStart > p.current.start) {
    return issue("unavailable", `The app's Google Ads data starts on ${formatDay(dataStart, true)}, after this month began.`);
  }
  const through = adsThrough(synced);
  const days = periodsThrough(p, through);
  if (!days) return issue("waiting", "The synced Google Ads data doesn't have a complete day of this month yet: each night's sync fills in the day before.");
  const covered = (q: Period) => !dataStart || dataStart <= q.start;
  const ids = synced.map((a) => a.customer_id);
  try {
    const [recent, older] = await Promise.all([
      reportRows(ownerId, ids, covered(days.previous) ? days.previous.start : days.current.start, days.current.end),
      covered(days.lastYear) ? reportRows(ownerId, ids, days.lastYear.start, days.lastYear.end) : Promise.resolve([]),
    ]);
    return {
      state: "ok",
      currency: scope.currency,
      accounts: synced.length,
      otherCurrencies: accounts.length - inScope.length,
      syncing: inScope.length - synced.length,
      through,
      ...adsSummary([...older, ...recent], days, dataStart),
    };
  } catch (err) {
    if (err instanceof AdsSetupError) return issue("setup", "Google Ads isn't set up in this app yet.");
    if (err instanceof AdsReportTooLargeError) return issue("error", "There's too much Google Ads data to add up here. The Google Ads tab shows it by account.");
    console.error("Report: Google Ads failed:", errText(err));
    return issue("error", "Google Ads data couldn't load. Try again.");
  }
}

// ---------- Meta Ads (synced rows only) ----------

// Like readAds: the ad accounts in the currency most of them use, from the
// first day all of them have rows for through the last day all have synced.
// Never a Meta request.
async function readMeta(ownerId: string, clientId: string, p: ReportPeriods): Promise<ReportMeta | SourceIssue> {
  try {
    const linked = await linkedMetaAccounts(ownerId, clientId);
    if (!linked.length) return issue("no_accounts", "No Meta ad accounts are linked to this client.");
    const states = await metaSyncStates(ownerId, linked.map((a) => a.id));
    const scope = pickScope(
      linked.map((a) => ({ customerId: a.id, currencyCode: a.currency })),
      {}
    );
    const inScope = linked.filter((a) => scope.customerIds.includes(a.id));
    const synced = inScope
      .map((a) => ({ ...a, syncedAt: states.find((s) => s.ad_account_id === a.id)?.synced_at ?? null }))
      .filter((a) => a.syncedAt);
    if (!synced.length) return issue("waiting", "The client's Meta ad accounts are still on their first sync.");
    const firsts = await metaFirstDays(ownerId, synced.map((a) => a.id));
    const dataStart = [...firsts.values()].sort().pop() ?? null;
    if (dataStart && dataStart > p.current.start) {
      return issue("unavailable", `The app's Meta data starts on ${formatDay(dataStart, true)}, after this month began.`);
    }
    let through: string | null = null;
    for (const a of synced) {
      const end = metaDataEnd(a.timeZone, a.syncedAt);
      if (end && (!through || end < through)) through = end;
    }
    const days = periodsThrough(p, through);
    if (!days) return issue("waiting", "The synced Meta data doesn't have a complete day of this month yet: each night's sync fills in the day before.");
    const covered = (q: Period) => !dataStart || dataStart <= q.start;
    const ids = synced.map((a) => a.id);
    const [recent, older] = await Promise.all([
      metaReportRows(ownerId, ids, covered(days.previous) ? days.previous.start : days.current.start, days.current.end),
      covered(days.lastYear) ? metaReportRows(ownerId, ids, days.lastYear.start, days.lastYear.end) : Promise.resolve([]),
    ]);
    return {
      state: "ok",
      currency: scope.currency,
      accounts: synced.length,
      otherCurrencies: linked.length - inScope.length,
      syncing: inScope.length - synced.length,
      through,
      ...metaSummary([...older, ...recent], days, dataStart),
    };
  } catch (err) {
    if (err instanceof MetaSetupError) return issue("setup", "Meta Ads isn't set up in this app yet.");
    if (err instanceof MetaReportTooLargeError) return issue("error", "There's too much Meta data to add up here. The Meta Ads tab shows it by ad account.");
    console.error("Report: Meta failed:", errText(err));
    return issue("error", "Meta ads data couldn't load. Try again.");
  }
}

// ---------- Donations (nonprofit clients) ----------

// The app's stored donations (no call to a donation platform) and the synced
// Google Ads and Meta spend for cost per donor. Undefined for a client that
// isn't a nonprofit, so the report leaves donations out.
async function readDonations(o: LoadOptions, p: ReportPeriods): Promise<ReportDonations | SourceIssue | undefined> {
  if (!isNonprofit(profileOf(o.client))) return undefined;
  try {
    const counts = await donationCounts(o.ownerId, o.client.id);
    if (!Object.values(counts).some((n) => n > 0)) return issue("no_accounts", "No donations are connected or imported for this client.");
    const [older, recent] = await Promise.all([
      donationRows(o.ownerId, o.client.id, p.lastYear.start, p.lastYear.end),
      donationRows(o.ownerId, o.client.id, p.previous.start, p.current.end),
    ]);
    const rows = [...older, ...recent];
    const keys = [...new Set(rows.map((r) => r.donor_key).filter((k): k is string => !!k))];
    const currency = mainCurrency(rows) || null;
    const [first, now, before] = await Promise.all([
      firstSeen(o.ownerId, o.client.id, keys),
      adSpend(o.ownerId, o.client.id, p.current.start, p.current.end, currency),
      adSpend(o.ownerId, o.client.id, p.previous.start, p.previous.end, currency),
    ]);
    const hasAds = now.google || now.meta || now.notes.length > 0;
    return donationsReport(rows, p, first, hasAds ? { current: now.rows, previous: before.rows, notes: now.notes } : null);
  } catch (err) {
    if (err instanceof DonationsSetupError) return issue("setup", "Donations aren't set up in this app yet.");
    console.error("Report: donations failed:", errText(err));
    return issue("error", "Donations couldn't load. Try again.");
  }
}

// ---------- Form submissions (nonprofit clients) ----------

// The app's stored submissions (no CRM request) and the synced Google Ads and
// Meta spend for cost per sign-up. Undefined for a client that isn't a
// nonprofit, so the report leaves forms out.
async function readForms(o: LoadOptions, p: ReportPeriods): Promise<ReportForms | SourceIssue | undefined> {
  if (!isNonprofit(profileOf(o.client))) return undefined;
  try {
    if (!(await submissionCount(o.ownerId, o.client.id))) return issue("no_accounts", "No form submissions are connected for this client.");
    const [older, recent, now, before] = await Promise.all([
      submissionRows(o.ownerId, o.client.id, p.lastYear.start, p.lastYear.end),
      submissionRows(o.ownerId, o.client.id, p.previous.start, p.current.end),
      adSpend(o.ownerId, o.client.id, p.current.start, p.current.end, null),
      adSpend(o.ownerId, o.client.id, p.previous.start, p.previous.end, null),
    ]);
    const hasAds = now.google || now.meta || now.notes.length > 0;
    return formsReport([...older, ...recent], p, hasAds ? { current: now.rows, previous: before.rows, notes: now.notes, currency: now.currency } : null);
  } catch (err) {
    if (err instanceof FormsSetupError) return issue("setup", "Form submissions aren't set up in this app yet.");
    console.error("Report: form submissions failed:", errText(err));
    return issue("error", "Form submissions couldn't load. Try again.");
  }
}

// ---------- Posts and links ----------

// Content's posted drafts and the Bulk Builder's Social posts rows that went
// out in the month (days in the client's time zone), each with what its
// tagged link brought in from the day before it went out to the month's last
// day; and the links built in the Bulk Builder in the month.
async function readPosts(
  o: LoadOptions,
  ctx: ExplainCtx | null,
  p: ReportPeriods,
  dayOf: (iso: string) => string,
  bulk: unknown
): Promise<ReportPosts> {
  let content: ReportPosts["content"] = "ok";
  const from = `${addDays(p.current.start, -1)}T00:00:00Z`;
  const to = `${addDays(p.current.end, 2)}T00:00:00Z`;
  const drafts = await postedInRange(o.ownerId, o.client.id, from, to, MAX_DRAFTS_PER_CLIENT).catch((err) => {
    content = err instanceof ContentSetupError ? "setup" : "error";
    if (content === "error") console.error("Report: Content posts skipped:", errText(err));
    return [];
  });
  const posts = [...contentSocialPosts(drafts), ...bulkSocialPosts(bulk)]
    .map((post) => ({ post, day: dayPosted(post, dayOf) }))
    .filter((x) => x.day >= p.current.start && x.day <= p.current.end)
    .sort((a, b) => b.day.localeCompare(a.day) || b.post.postedAt.localeCompare(a.post.postedAt))
    .slice(0, MAX_REPORT_POSTS);

  const tagged = posts.map((x) => x.post).filter((post) => post.link && post.utmContent);
  let results: Record<string, PostTotals> | null = ctx ? {} : null;
  if (ctx && tagged.length) {
    try {
      const values = [...new Set(tagged.map((t) => t.utmContent.toLowerCase()))];
      const startDate = tagged.map((t) => resultsFrom(t.postedAt)).reduce((a, b) => (b < a ? b : a));
      const rows = await runReport(
        ctx.propertyId,
        ctx.token,
        {
          dateRanges: [{ startDate, endDate: p.current.end }],
          dimensions: [{ name: "date" }, { name: "sessionManualAdContent" }],
          metrics: [{ name: "sessions" }, { name: "engagedSessions" }, { name: ctx.keyMetric }],
          limit: 100000,
          ...pageFilterExpr(ctx.filters, [{ filter: { fieldName: "sessionManualAdContent", inListFilter: { values, caseSensitive: false } } }]),
        },
        ctx.signal
      );
      const postRows: { date: string; key: string; sessions: number; engagedSessions: number; keyEvents: number }[] = [];
      for (const r of rows) {
        const raw = r.dimensionValues?.[0]?.value ?? "";
        if (!/^\d{8}$/.test(raw)) continue;
        postRows.push({ date: parseGa4Date(raw), key: r.dimensionValues?.[1]?.value ?? "", sessions: num(r, 0), engagedSessions: num(r, 1), keyEvents: num(r, 2) });
      }
      results = socialPostResults(postRows, tagged);
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
      console.error("Report: post results skipped:", errText(err));
      results = null;
    }
  }
  return {
    content,
    results: results ? "ok" : "unavailable",
    posts: posts.map(
      ({ post, day }): ReportPost => ({ ...post, day, results: results && post.link && post.utmContent ? (results[post.id] ?? null) : null })
    ),
    linksBuilt: linksBuilt(bulk, p.current, dayOf),
  };
}
