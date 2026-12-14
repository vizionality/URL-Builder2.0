import { getAppUser } from "@/lib/team";
import { NextResponse } from "next/server";
import { listClients } from "@/lib/clients";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { batchRunReports, currentKeyEvents, detectKeyMetric, limitAll } from "@/lib/ga4-api";
import { searchAnalytics } from "@/lib/gsc";
import { totalsOf } from "@/lib/gsc-report";
import { healthFlags, last28, type Metric } from "@/lib/client-health";
import { todayUtc } from "@/lib/dates";
import { goalsAround, hasGoals, monthOf, type GoalRow, type GoalsView, type Unavailable } from "@/lib/goals";
import { goalsView, type Ga4Access } from "@/lib/goals-progress";
import { GoalsSetupError, goalRowsByClient } from "@/lib/goals-store";

// Clients overview: per client, 28-day sessions, key events (leads) and
// Search Console clicks with the previous 28 days, a daily sessions line,
// health flags, and this month's goals with their pacing. Computed on read;
// clients load a few at a time.
export async function GET() {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const clients = await listClients(user.id).catch(() => null);
  if (!clients) return NextResponse.json({ error: "Couldn't load clients." }, { status: 500 });

  const w = last28(todayUtc());
  const both = [{ startDate: w.start, endDate: w.end }, { startDate: w.prevStart, endDate: w.prevEnd }];
  // Goals are optional: without their table (or if it can't be read), the
  // cards show none.
  const goalRows = await goalRowsByClient(
    user.id,
    clients.map((c) => c.id)
  ).catch((err) => {
    if (!(err instanceof GoalsSetupError)) console.error("clients overview: goals failed:", err);
    return new Map<string, GoalRow[]>();
  });
  const thisMonth = monthOf(todayUtc());

  const results = await limitAll(
    clients.map((c) => async () => {
      const conn = await getGa4Connection(user.id, c.slug).catch(() => null);
      let googleError = !conn;
      let sessions: Metric | null = null;
      let leads: Metric | null = null;
      let clicks: Metric | null = null;
      let daily: number[] = [];
      let keyEventCount: number | null = null;
      let gscError = false;
      // This month's goals, alongside the reports (with their token once there is one).
      const rows = goalRows.get(c.id) ?? [];
      const wantsGoals = goalsAround(rows, thisMonth).some(hasGoals);
      let goals: Promise<GoalsView | null> | null = null;
      const loadGoals = (ga4?: Ga4Access | Unavailable) =>
        goalsView({ ownerId: user.id, client: c, rows, month: null, ga4 }).catch((err) => {
          console.error(`clients overview: goals failed for ${c.slug}:`, err);
          return null;
        });

      if (conn && c.property_id) {
        try {
          const token = await getAccessToken(conn.refresh_token);
          const pid = c.property_id;
          if (wantsGoals) goals = loadGoals({ propertyId: pid, token });
          const [keyMetric, marked] = await Promise.all([detectKeyMetric(pid, token), currentKeyEvents(pid, token)]);
          keyEventCount = marked ? marked.size : null;
          const [totals, days] = await batchRunReports(pid, token, [
            { dateRanges: both, metrics: [{ name: "sessions" }, { name: keyMetric }] },
            {
              dateRanges: [both[0]],
              dimensions: [{ name: "date" }],
              metrics: [{ name: "sessions" }],
              orderBys: [{ dimension: { dimensionName: "date" } }],
              limit: 60,
            },
          ]);
          const byRange = (range: string, i: number) =>
            Number(totals.find((r) => r.dimensionValues?.[0]?.value === range)?.metricValues?.[i]?.value ?? 0);
          sessions = { current: byRange("date_range_0", 0), previous: byRange("date_range_1", 0) };
          leads = { current: byRange("date_range_0", 1), previous: byRange("date_range_1", 1) };
          daily = days.map((r) => Number(r.metricValues?.[0]?.value ?? 0));
        } catch (err) {
          console.error(`clients overview: GA4 failed for ${c.slug}:`, err);
          googleError = true;
        }
      }

      if (wantsGoals && !goals) {
        goals = loadGoals(conn && c.property_id ? { note: "Google access expired. Reconnect Google Analytics.", reason: "error" } : undefined);
      }

      if (conn && c.gsc_site_url) {
        try {
          const token = await getAccessToken(conn.gsc_refresh_token ?? conn.refresh_token);
          const [cur, prev] = await Promise.all([
            searchAnalytics(token, c.gsc_site_url, { startDate: w.start, endDate: w.end }),
            searchAnalytics(token, c.gsc_site_url, { startDate: w.prevStart, endDate: w.prevEnd }),
          ]);
          clicks = { current: totalsOf(cur).clicks, previous: totalsOf(prev).clicks };
        } catch (err) {
          console.error(`clients overview: Search Console failed for ${c.slug}:`, err);
          gscError = true;
        }
      }

      return {
        slug: c.slug,
        name: c.name,
        domain: c.domain,
        propertyName: c.property_name,
        gscSiteUrl: c.gsc_site_url,
        sessions,
        leads,
        clicks,
        daily,
        goals: goals ? await goals : null,
        flags: healthFlags({
          hasProperty: Boolean(c.property_id),
          hasSite: Boolean(c.gsc_site_url),
          googleError,
          keyEventCount,
          sessions,
          gscError,
        }),
      };
    }),
    3
  );

  return NextResponse.json({ range: w, clients: results });
}
