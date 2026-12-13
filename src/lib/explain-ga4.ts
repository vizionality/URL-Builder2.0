// Ask AI on dashboard cards: the reads behind "What changed" (server-only).
//
// For the suggested periods: one daily series of the card's metric. For one
// period: the totals plus one report per breakdown, each with the period and
// its baseline windows as date ranges, run 5 to a batch call. Then the context
// the AI may use: the client's synced Google Ads days (never a Google Ads
// request), the UTM links built in the Bulk Builder and the social posts that
// went live. No AI here.
import { createAdminClient } from "@/lib/supabase/admin";
import { getClientBySlug, type ClientRecord } from "@/lib/clients";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { applyBotFilter } from "@/lib/bot-filter";
import { exactFilter, pageFilterExpr, parsePageFilters, type PageFilters } from "@/lib/ga4-filters";
import {
  batchRunReports,
  chunk,
  detectKeyMetric,
  Ga4Error,
  ga4FailureMessage,
  limitAll,
  MAX_BATCH,
  runReport,
  type RawRow,
} from "@/lib/ga4-api";
import { addDays, isIsoDate, todayUtc } from "@/lib/dates";
import { parseGa4Date } from "@/lib/indicators/dates";
import { linkedAccounts, reportRows } from "@/lib/google-ads-store";
import { contentLinks } from "@/lib/content";
import { postedLinks } from "@/lib/content-store";
import { adsDataStart, pickScope } from "@/lib/google-ads-report";
import {
  baselineFor,
  breakdownsFor,
  buildDrivers,
  explainMetric,
  gaName,
  isBreakdownId,
  isExplainMetric,
  linksAround,
  MAX_PERIOD_DAYS,
  metricKeys,
  normalizeFilterQs,
  partsOf,
  periodDays,
  postLinks,
  projectLinks,
  type AdsContext,
  type Baseline,
  type BreakdownId,
  type DayPoint,
  type Drivers,
  type ExplainMetricId,
  type LinkCandidate,
  type LinkContext,
  type Period,
  type RangeRow,
  type Vals,
} from "@/lib/explain";

// A request the routes answer with this status and message.
export class ExplainError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ExplainError";
  }
}

// GA4 returns at most this many rows per breakdown (segment x date range).
const ROW_LIMIT = 1000;

// The dashboard filters of a request, with the client's bot filter applied.
export type ExplainFilters = {
  filters: PageFilters;
  // As sent, normalized (stored with answers).
  filtersQs: string;
  // The bot filter values left out, as a stable string (part of the cache key).
  exclude: string;
  botRules: number;
};

export type ExplainCtx = ExplainFilters & {
  client: ClientRecord;
  propertyId: string;
  token: string;
  keyMetric: string;
  signal?: AbortSignal;
};

// The metric and dates of a request, checked.
export function parseAsk(metric: unknown, start: unknown, end: unknown): { metric: ExplainMetricId; period: Period } {
  if (!isExplainMetric(metric)) throw new ExplainError(400, "Unknown metric.");
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new ExplainError(400, "Pick a start and end date.");
  if (end > addDays(todayUtc(), 1)) throw new ExplainError(400, "The dates can't be in the future.");
  const period = { start, end };
  if (periodDays(period) > MAX_PERIOD_DAYS) throw new ExplainError(400, `Pick a period of up to ${MAX_PERIOD_DAYS} days.`);
  return { metric, period };
}

export function parseFocus(v: unknown, metric: ExplainMetricId): BreakdownId | null {
  return isBreakdownId(v) && breakdownsFor(metric).some((b) => b.id === v) ? v : null;
}

// The client in the request (hidden from team members without access to it).
export async function resolveClient(ownerId: string, slug: string | null): Promise<ClientRecord> {
  const client = slug ? await getClientBySlug(ownerId, slug).catch(() => null) : null;
  if (!client) throw new ExplainError(404, "Unknown client.");
  return client;
}

export async function explainFilters(ownerId: string, client: ClientRecord, filterQs: string): Promise<ExplainFilters> {
  const filtersQs = normalizeFilterQs(filterQs);
  const filters = parsePageFilters(new URLSearchParams(filtersQs));
  await applyBotFilter(filters, ownerId, client.slug);
  const excluded = filters.noBots ? {} : filters.exclude;
  const exclude = JSON.stringify(
    Object.keys(excluded)
      .sort()
      .map((k) => [k, [...excluded[k]].sort()])
  );
  const botRules = Object.values(excluded).reduce((n, vs) => n + vs.length, 0);
  return { filters, filtersQs, exclude, botRules };
}

// The client's GA4 property and a fresh access token.
export async function explainContext(
  ownerId: string,
  client: ClientRecord,
  f: ExplainFilters,
  signal?: AbortSignal
): Promise<ExplainCtx> {
  const conn = await getGa4Connection(ownerId, client.slug);
  if (!conn) throw new ExplainError(501, "Google Analytics is not connected.");
  if (!conn.property_id) throw new ExplainError(400, "No GA4 property selected.");
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch (err) {
    console.error("Ask AI: token refresh failed:", err instanceof Error ? err.message : "unknown");
    throw new ExplainError(401, "Google auth expired. Reconnect Google Analytics.");
  }
  const keyMetric = await detectKeyMetric(conn.property_id, token, signal);
  return { ...f, client, propertyId: conn.property_id, token, keyMetric, signal };
}

function filterFor(ctx: ExplainCtx, metric: ExplainMetricId) {
  const extra = explainMetric(metric).extra;
  return pageFilterExpr(ctx.filters, extra ? [exactFilter(extra.field, extra.value)] : []);
}

function readVals(r: RawRow, keys: string[]): Vals {
  const v: Vals = {};
  keys.forEach((k, i) => {
    const n = Number(r.metricValues?.[i]?.value ?? 0);
    v[k] = Number.isFinite(n) ? n : 0;
  });
  return v;
}

// The metric per day over [start, end], every day present (GA4 skips empty ones).
export async function fetchSeries(ctx: ExplainCtx, metric: ExplainMetricId, start: string, end: string): Promise<DayPoint[]> {
  const keys = metricKeys(metric, false);
  const rows = await runReport(
    ctx.propertyId,
    ctx.token,
    {
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: "date" }],
      metrics: keys.map((k) => ({ name: gaName(k, ctx.keyMetric) })),
      ...filterFor(ctx, metric),
      limit: 1000,
    },
    ctx.signal
  );
  const byDate = new Map<string, Vals>();
  for (const r of rows) {
    const raw = r.dimensionValues?.[0]?.value ?? "";
    if (/^\d{8}$/.test(raw)) byDate.set(parseGa4Date(raw), readVals(r, keys));
  }
  const out: DayPoint[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push({ date: d, ...partsOf(metric, byDate.get(d) ?? {}) });
  return out;
}

// Runs report bodies 5 to a batch call. GA4 fails a whole batch when one report
// in it can't run (a breakdown this property can't pair with the metric), so a
// failed batch is retried one report at a time and only that report is dropped.
async function runTolerant(ctx: ExplainCtx, bodies: unknown[]): Promise<(RawRow[] | null)[]> {
  const out: (RawRow[] | null)[] = bodies.map(() => null);
  const batches = chunk(
    bodies.map((body, i) => ({ body, i })),
    MAX_BATCH
  );
  await limitAll(
    batches.map((batch) => async () => {
      try {
        const rows = await batchRunReports(ctx.propertyId, ctx.token, batch.map((x) => x.body), ctx.signal, 1);
        batch.forEach((x, j) => (out[x.i] = rows[j] ?? []));
      } catch (err) {
        if (!(err instanceof Ga4Error) || err.status !== 400) throw err;
        for (const x of batch) {
          try {
            out[x.i] = await runReport(ctx.propertyId, ctx.token, x.body, ctx.signal);
          } catch (e) {
            if (!(e instanceof Ga4Error) || e.status !== 400) throw e;
            out[x.i] = null;
          }
        }
      }
    }),
    3
  );
  return out;
}

// GA4 adds a "date_range_N" dimension last when a report has several ranges.
function rangeIndex(r: RawRow): number {
  const dv = r.dimensionValues ?? [];
  const m = /^date_range_(\d+)$/.exec(dv[dv.length - 1]?.value ?? "");
  return m ? Number(m[1]) : 0;
}

export async function fetchDrivers(
  ctx: ExplainCtx,
  metric: ExplainMetricId,
  period: Period,
  baseline: Baseline
): Promise<{ totals: Vals[]; breakdowns: { id: BreakdownId; rows: RangeRow[] }[] }> {
  const keys = metricKeys(metric, true);
  const ranges = [period, ...baseline.windows].map((p) => ({ startDate: p.start, endDate: p.end }));
  const metrics = keys.map((k) => ({ name: gaName(k, ctx.keyMetric) }));
  const filt = filterFor(ctx, metric);
  const def = explainMetric(metric);
  // Biggest segments first, so the row limit only drops small ones.
  const orderBy = gaName(def.kind === "ratio" ? "sessions" : def.ga[0], ctx.keyMetric);
  const list = breakdownsFor(metric);
  const results = await runTolerant(ctx, [
    { dateRanges: ranges, metrics, ...filt },
    ...list.map((b) => ({
      dateRanges: ranges,
      dimensions: [{ name: b.field }],
      metrics,
      ...filt,
      orderBys: [{ metric: { metricName: orderBy }, desc: true }],
      limit: ROW_LIMIT,
    })),
  ]);
  if (!results[0]) throw new Ga4Error(400, "totals report failed");
  const totals: Vals[] = ranges.map(() => ({}));
  for (const r of results[0]) {
    const i = rangeIndex(r);
    if (i < ranges.length) totals[i] = readVals(r, keys);
  }
  const breakdowns = list.flatMap((b, bi) => {
    const rows = results[bi + 1];
    if (!rows) return [];
    const bySegment = new Map<string, Vals[]>();
    for (const r of rows) {
      const value = r.dimensionValues?.[0]?.value ?? "";
      const i = rangeIndex(r);
      if (i >= ranges.length) continue;
      let seg = bySegment.get(value);
      if (!seg) bySegment.set(value, (seg = ranges.map(() => ({}))));
      seg[i] = readVals(r, keys);
    }
    return [{ id: b.id, rows: [...bySegment].map(([value, rs]) => ({ value, ranges: rs })) }];
  });
  return { totals, breakdowns };
}

const toNum = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

// The client's synced Google Ads days around the period (spend, clicks and
// conversions, plus the campaigns whose clicks moved most), in the currency
// most of its accounts use. Null without linked, synced accounts or activity.
export async function adsContext(ownerId: string, clientId: string, period: Period, baseline: Baseline): Promise<AdsContext | null> {
  try {
    const accounts = await linkedAccounts(ownerId, clientId);
    if (!accounts.length) return null;
    const scope = pickScope(accounts.map((a) => ({ customerId: a.customer_id, currencyCode: a.currency_code })), {});
    const inScope = accounts.filter((a) => scope.customerIds.includes(a.customer_id));
    // The first day every account in scope has data for.
    let dataStart: string | null = null;
    for (const a of inScope) {
      const s = adsDataStart(a.time_zone, a.backfilled_at);
      if (!s) return null; // one hasn't synced yet: totals would be partial
      if (!dataStart || s > dataStart) dataStart = s;
    }
    if (!dataStart || dataStart > period.start) return null;
    const earliest = baseline.windows.reduce((min, w) => (w.start < min ? w.start : min), period.start);
    const withBaseline = earliest >= dataStart;
    const rows = await reportRows(ownerId, scope.customerIds, withBaseline ? earliest : period.start, period.end);
    const zero = () => ({ spend: 0, clicks: 0, conversions: 0 });
    const now = zero();
    const windows = baseline.windows.map(zero);
    const campaigns = new Map<string, { name: string; now: number; before: number }>();
    for (const r of rows) {
      const spend = toNum(r.cost_micros) / 1_000_000;
      const clicks = toNum(r.clicks);
      const conversions = toNum(r.conversions);
      const key = `${r.customer_id}:${r.campaign_id}`;
      const c = campaigns.get(key) ?? { name: r.campaign_name || r.campaign_id, now: 0, before: 0 };
      campaigns.set(key, c);
      if (r.date >= period.start && r.date <= period.end) {
        now.spend += spend;
        now.clicks += clicks;
        now.conversions += conversions;
        c.now += clicks;
      }
      baseline.windows.forEach((w, i) => {
        if (r.date < w.start || r.date > w.end) return;
        windows[i].spend += spend;
        windows[i].clicks += clicks;
        windows[i].conversions += conversions;
        c.before += clicks / baseline.windows.length;
      });
    }
    const n = baseline.windows.length;
    const before = withBaseline
      ? {
          spend: windows.reduce((s, w) => s + w.spend, 0) / n,
          clicks: windows.reduce((s, w) => s + w.clicks, 0) / n,
          conversions: windows.reduce((s, w) => s + w.conversions, 0) / n,
        }
      : null;
    if (!now.spend && !now.clicks && !(before && (before.spend || before.clicks))) return null;
    return {
      currency: scope.currency,
      accounts: scope.customerIds.length,
      now,
      before,
      campaigns: [...campaigns.values()]
        .map((c) => ({ name: c.name, clicksNow: c.now, clicksBefore: withBaseline ? c.before : null }))
        .sort((a, b) => Math.abs(b.clicksNow - (b.clicksBefore ?? 0)) - Math.abs(a.clicksNow - (a.clicksBefore ?? 0)))
        .slice(0, 3),
    };
  } catch (err) {
    // No Ads tables yet, too much data, a DB hiccup: the answer just goes without Ads.
    console.error("Ask AI: Ads context skipped:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}

// The links around the period (linksAround): the UTM links in the client's
// synced Bulk Builder projects and the posts marked as posted in Content.
// Either one missing (no projects, Content not set up) just leaves it out.
export async function savedLinks(ownerId: string, client: { id: string; slug: string }, period: Period): Promise<LinkContext[]> {
  const [projects, posts] = await Promise.all([projectLinksOf(ownerId, client.slug), contentPostLinks(ownerId, client.id, period)]);
  return linksAround([...projects, ...posts], period);
}

async function projectLinksOf(ownerId: string, slug: string): Promise<LinkCandidate[]> {
  try {
    const { data, error } = await createAdminClient()
      .from("client_data")
      .select("value")
      .eq("user_id", ownerId)
      .eq("client_slug", slug)
      .eq("key", "bulkProjects")
      .maybeSingle();
    if (error || !data) return [];
    return projectLinks(data.value);
  } catch {
    return [];
  }
}

// Posted times are UTC: a day either side, then linksAround keeps the dates.
async function contentPostLinks(ownerId: string, clientId: string, period: Period): Promise<LinkCandidate[]> {
  try {
    const from = `${addDays(period.start, -15)}T00:00:00Z`;
    const to = `${addDays(period.end, 2)}T00:00:00Z`;
    return postLinks(contentLinks(await postedLinks(ownerId, clientId, from, to, 50)).posts);
  } catch {
    return [];
  }
}

export type ExplainPayload = {
  drivers: Drivers;
  ads: AdsContext | null;
  links: LinkContext[];
  botRules: number;
  botFilterOn: boolean;
};

// Everything "What changed" shows, and the AI reads, for one period.
export async function loadExplain(
  ctx: ExplainCtx,
  ownerId: string,
  metric: ExplainMetricId,
  period: Period,
  focus: BreakdownId | null
): Promise<ExplainPayload> {
  const baseline = baselineFor(period);
  const [data, ads, links] = await Promise.all([
    fetchDrivers(ctx, metric, period, baseline),
    adsContext(ownerId, ctx.client.id, period, baseline),
    savedLinks(ownerId, ctx.client, period),
  ]);
  const drivers = buildDrivers({ metric, period, baseline, totals: data.totals, breakdowns: data.breakdowns, focus, today: todayUtc() });
  return { drivers, ads, links, botRules: ctx.botRules, botFilterOn: !ctx.filters.noBots && ctx.botRules > 0 };
}

// A route's answer to a failure: our own errors as they are, GA4's in plain words.
export function explainFailure(err: unknown, signal: AbortSignal): { status: number; error: string } {
  if (signal.aborted) return { status: 499, error: "Request cancelled." };
  if (err instanceof ExplainError) return { status: err.status, error: err.message };
  if (err instanceof Ga4Error) {
    console.error("Ask AI: GA4 failed:", err.status, err.detail.slice(0, 300));
    return { status: err.status === 429 ? 429 : 502, error: ga4FailureMessage(err) };
  }
  console.error("Ask AI: failed:", err instanceof Error ? err.message : "unknown");
  return { status: 500, error: "Something went wrong. Try again shortly." };
}
