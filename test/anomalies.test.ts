import { describe, it, expect } from "vitest";
import { addDays, weekdayOf } from "@/lib/indicators/dates";
import type { AdsStoredRow } from "@/lib/google-ads-report";
import {
  ADS_READ_DAYS,
  adsAnomalies,
  adsEvaluationDay,
  adsReadRange,
  connectionAnomalies,
  dedupeGa4,
  denseGa4Daily,
  ga4BreakAnomalies,
  ga4Indicators,
  ga4TrackingAnomalies,
  money,
  settledSignals,
  type AdsAccountInput,
  type AdsAccountState,
  type Ga4Daily,
} from "@/lib/anomaly-detect";
import {
  activeCount,
  anomalyPill,
  anomalyWhen,
  filterAnomalies,
  isAckableId,
  parseGa4BreakId,
  sortAnomalies,
  type Anomaly,
} from "@/lib/anomalies";

// ---------- Fixtures ----------

// Deterministic noise in [-1, 1).
function noise(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return (s / 4294967296) * 2 - 1;
  };
}

function ga4Series(end: string, days: number, value: (i: number, date: string) => { sessions: number; conversions: number }): Ga4Daily[] {
  const start = addDays(end, -(days - 1));
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(start, i);
    return { date, ...value(i, date) };
  });
}

function anomaly(fields: Partial<Anomaly>): Anomaly {
  return {
    id: "ads_overspend:1234567890:1:2026-12-10",
    kind: "ads_overspend",
    source: "google_ads",
    platform: "google_ads",
    severity: "warning",
    status: "active",
    title: "",
    detail: "",
    account: null,
    subject: null,
    figure: null,
    figureNote: null,
    startedOn: "2026-12-10",
    lastSeenOn: "2026-12-10",
    link: { kind: "path", path: "/dashboard/ads", label: "Open Google Ads" },
    ackable: true,
    acknowledgedAt: null,
    acknowledgedBy: null,
    ...fields,
  };
}

// An account synced at 10:00 UTC on Dec 11, so its latest complete day is
// Thursday Dec 10 (2026).
const ACC: AdsAccountInput = {
  customerId: "1234567890",
  name: "Hearth Search",
  currencyCode: "USD",
  timeZone: "UTC",
  backfilledAt: "2026-10-01T10:00:00Z",
  lastSyncedAt: "2026-12-11T10:00:00Z",
};
const D = "2026-12-10";

type Day = { cost?: number; impressions?: number; clicks?: number; conversions?: number; status?: string } | null;

// One campaign's daily rows from Sep 1 to Dec 10: $100, 10,000 impressions,
// 300 clicks and 10 conversions a day unless `day` says otherwise (null: no row).
function rows(campaign: string, day: (date: string) => Day = () => ({})): AdsStoredRow[] {
  const out: AdsStoredRow[] = [];
  for (let d = "2026-09-01"; d <= D; d = addDays(d, 1)) {
    const v = day(d);
    if (!v) continue;
    out.push({
      customer_id: ACC.customerId,
      date: d,
      campaign_id: campaign,
      campaign_name: `Campaign ${campaign}`,
      campaign_status: v.status ?? "ENABLED",
      channel_type: "SEARCH",
      cost_micros: Math.round((v.cost ?? 100) * 1e6),
      impressions: v.impressions ?? 10000,
      clicks: v.clicks ?? 300,
      conversions: v.conversions ?? 10,
      conversions_value: 0,
    });
  }
  return out;
}

const kinds = (list: Anomaly[]) => list.map((a) => a.kind).sort();

// ---------- Shared helpers ----------

describe("anomaly ids", () => {
  it("accepts the ids the detectors make and nothing else", () => {
    expect(isAckableId("ads_overspend:1234567890:987:2026-12-08")).toBe(true);
    expect(isAckableId("ga4:sessions:down:2026-12-01")).toBe(true);
    expect(isAckableId("ga4_tracking:2026-12-08")).toBe(true);
    expect(isAckableId("connection_ads:quota")).toBe(false);
    expect(isAckableId("ads_overspend:1;drop table")).toBe(false);
    expect(isAckableId("unknown_kind:1")).toBe(false);
    expect(isAckableId(`ads_overspend:${"1".repeat(64)}:${"2".repeat(64)}:${"3".repeat(64)}:4`)).toBe(false);
    expect(isAckableId(42)).toBe(false);
  });

  it("parses a GA4 shift id", () => {
    expect(parseGa4BreakId("ga4:conversionRate:up:2026-11-30")).toEqual({ metric: "conversionRate", direction: "up", startedOn: "2026-11-30" });
    expect(parseGa4BreakId("ga4:bounceRate:up:2026-11-30")).toBeNull();
    expect(parseGa4BreakId("ga4_tracking:2026-11-30")).toBeNull();
  });
});

describe("sorting, filters and labels", () => {
  const list = [
    anomaly({ id: "a", severity: "info", lastSeenOn: "2026-12-10" }),
    anomaly({ id: "b", severity: "critical", lastSeenOn: "2026-12-01" }),
    anomaly({ id: "c", severity: "critical", status: "resolved", lastSeenOn: "2026-12-10" }),
    anomaly({ id: "d", severity: "critical", acknowledgedAt: "2026-12-10T10:00:00Z" }),
    anomaly({ id: "e", severity: "warning", lastSeenOn: "2026-12-09", source: "ga4" }),
  ];

  it("puts open before acknowledged, active before resolved, then severity and recency", () => {
    expect(sortAnomalies(list).map((a) => a.id)).toEqual(["b", "e", "a", "c", "d"]);
  });

  it("filters by view and source and counts what is still active", () => {
    expect(filterAnomalies(list, "open").map((a) => a.id)).toEqual(["a", "b", "c", "e"]);
    expect(filterAnomalies(list, "acknowledged").map((a) => a.id)).toEqual(["d"]);
    expect(filterAnomalies(list, "all", "ga4").map((a) => a.id)).toEqual(["e"]);
    expect(activeCount(list)).toBe(3);
  });

  it("labels the pill and the dates", () => {
    expect(anomalyPill({ kind: "ads_cpc_jump", status: "active" })).toBe("Cost jump");
    expect(anomalyPill({ kind: "ads_cpc_jump", status: "resolved" })).toBe("Resolved");
    expect(anomalyWhen({ status: "active", startedOn: "2026-12-08", lastSeenOn: "2026-12-10" })).toBe("Since Dec 8");
    expect(anomalyWhen({ status: "resolved", startedOn: "2026-12-04", lastSeenOn: "2026-12-06" })).toBe("Dec 4 to Dec 6");
    expect(anomalyWhen({ status: "resolved", startedOn: "2026-12-04", lastSeenOn: "2026-12-04" })).toBe("Dec 4");
  });

  it("formats money from micros", () => {
    expect(money(2_140_000_000, "USD")).toBe("$2,140");
    expect(money(3_104_000, "USD")).toBe("$3.10");
    expect(money(0, "USD")).toBe("$0");
    expect(money(40_000_000, "USD")).toBe("$40");
    expect(money(40_004_000, "USD")).toBe("$40");
    expect(money(2_140_000_000, "not-a-code")).toBe("2,140");
  });
});

// ---------- GA4 ----------

describe("GA4 conversion tracking and missing data", () => {
  const end = "2026-12-10";
  const steady = () => ({ sessions: 500, conversions: 10 });

  it("flags conversions at zero while sessions keep coming", () => {
    const series = ga4Series(end, 120, (_, d) => (d >= "2026-12-08" ? { sessions: 500, conversions: 0 } : steady()));
    const [a, ...rest] = ga4TrackingAnomalies(series, "2026-12-09");
    expect(rest).toHaveLength(0);
    expect(a).toMatchObject({ id: "ga4_tracking:2026-12-08", kind: "ga4_tracking", status: "active", severity: "critical", figureNote: "vs ~20 expected" });
    expect(a.detail).toContain("since Dec 8 (2 days) from 1,000 sessions");
  });

  it("lists a gap that has ended as resolved", () => {
    const series = ga4Series(end, 120, (_, d) => (d === "2026-12-03" || d === "2026-12-04" ? { sessions: 500, conversions: 0 } : steady()));
    const [a] = ga4TrackingAnomalies(series, "2026-12-09");
    expect(a).toMatchObject({ status: "resolved", startedOn: "2026-12-03", lastSeenOn: "2026-12-04" });
    expect(a.detail).toContain("They came back on Dec 5");
  });

  it("ignores a zero day when only a conversion or two were expected", () => {
    const series = ga4Series(end, 120, (_, d) => (d === "2026-12-09" ? { sessions: 500, conversions: 0 } : { sessions: 500, conversions: 1 }));
    expect(ga4TrackingAnomalies(series, "2026-12-09")).toEqual([]);
  });

  it("expects weekend conversions only where weekends usually convert", () => {
    // A B2B site: leads on weekdays only, and the last complete day is a Sunday.
    const series = ga4Series("2026-12-07", 120, (_, d) => {
      const weekend = weekdayOf(d) === 0 || weekdayOf(d) === 6;
      return weekend ? { sessions: 300, conversions: 0 } : { sessions: 500, conversions: 10 };
    });
    expect(weekdayOf("2026-12-06")).toBe(0);
    expect(ga4TrackingAnomalies(series, "2026-12-06")).toEqual([]);
  });

  it("flags a day without any data, not as a tracking break", () => {
    const series = ga4Series(end, 120, (_, d) => (d === "2026-12-09" ? { sessions: 0, conversions: 0 } : steady()));
    const list = ga4TrackingAnomalies(series, "2026-12-09");
    expect(kinds(list)).toEqual(["ga4_no_data"]);
    expect(list[0].detail).toContain("No sessions on Dec 9, against about 500 a day before");
  });

  it("fills the days GA4 leaves out", () => {
    const byDate = new Map([["2026-12-02", { sessions: 5, conversions: 1 }]]);
    expect(denseGa4Daily("2026-12-01", "2026-12-03", byDate)).toEqual([
      { date: "2026-12-01", sessions: 0, conversions: 0 },
      { date: "2026-12-02", sessions: 5, conversions: 1 },
      { date: "2026-12-03", sessions: 0, conversions: 0 },
    ]);
  });
});

describe("GA4 level shifts", () => {
  const end = "2026-12-10";
  // 400 days of about 1,000 sessions a day (no conversions, so only sessions can fire).
  function series(level: (i: number) => number): Ga4Daily[] {
    const n = noise(7);
    return ga4Series(end, 400, (i) => ({ sessions: Math.round(level(i) * (1 + 0.05 * n())), conversions: 0 }));
  }

  it("groups a sustained drop's signals into one active episode", () => {
    const s = series((i) => (i >= 378 ? 600 : 1000));
    const payloads = ga4Indicators(s);
    const list = ga4BreakAnomalies(s, payloads);
    expect(list).toHaveLength(1);
    const [a] = list;
    expect(a).toMatchObject({ kind: "ga4_drop", severity: "warning", status: "active", startedOn: s[378].date, link: { kind: "metric", metric: "sessions" } });
    expect(a.id).toBe(`ga4:sessions:down:${s[378].date}`);
    expect(a.signalDates!.length).toBeGreaterThan(1);
    expect(a.detail).toMatch(/^Sessions average \d+ a day over the last 7 days, \d+% below the usual [\d,]+\. Check for site problems/);
    // Signals on the two provisional days are never part of an alert or stored.
    expect(settledSignals(payloads.sessions).every((x) => x.date < addDays(end, -1))).toBe(true);
  });

  it("resolves once the level is back", () => {
    const s = series((i) => (i >= 370 && i < 380 ? 600 : 1000));
    const [a] = ga4BreakAnomalies(s, ga4Indicators(s));
    expect(a).toMatchObject({ kind: "ga4_drop", status: "resolved" });
    expect(a.detail).toMatch(/^Flagged from .+\. The last 7 days average .+ a day, back near the usual/);
  });

  it("reports a jump as information with a bot hint", () => {
    const s = series((i) => (i >= 385 ? 1600 : 1000));
    const [a] = ga4BreakAnomalies(s, ga4Indicators(s));
    expect(a).toMatchObject({ kind: "ga4_spike", severity: "info", title: "Sessions jumped" });
    expect(a.detail).toContain("Bot Detection");
  });

  it("finds nothing in a steady series", () => {
    const s = series(() => 1000);
    expect(ga4BreakAnomalies(s, ga4Indicators(s))).toEqual([]);
  });

  it("drops a drop alert a no-data run or tracking break already explains", () => {
    const list = [
      anomaly({ id: "n", kind: "ga4_no_data", startedOn: "2026-12-08" }),
      anomaly({ id: "s", kind: "ga4_drop", startedOn: "2026-12-08", link: { kind: "metric", metric: "sessions" } }),
      anomaly({ id: "old", kind: "ga4_drop", startedOn: "2026-11-20", link: { kind: "metric", metric: "sessions" } }),
    ];
    expect(dedupeGa4(list).map((a) => a.id)).toEqual(["n", "old"]);
    const tracking = [
      anomaly({ id: "t", kind: "ga4_tracking", startedOn: "2026-12-08" }),
      anomaly({ id: "c", kind: "ga4_drop", startedOn: "2026-12-09", link: { kind: "metric", metric: "conversions" } }),
      anomaly({ id: "s", kind: "ga4_drop", startedOn: "2026-12-09", link: { kind: "metric", metric: "sessions" } }),
    ];
    expect(dedupeGa4(tracking).map((a) => a.id)).toEqual(["t", "s"]);
  });
});

// ---------- Google Ads ----------

describe("Google Ads windows", () => {
  it("evaluates the latest complete day in the account's time zone at its last sync", () => {
    expect(adsEvaluationDay(ACC)).toBe(D);
    // 03:00 UTC on Dec 11 is still Dec 10 in Los Angeles.
    expect(adsEvaluationDay({ ...ACC, timeZone: "America/Los_Angeles", lastSyncedAt: "2026-12-11T03:00:00Z" })).toBe("2026-12-09");
    expect(adsEvaluationDay({ ...ACC, backfilledAt: null })).toBeNull();
    expect(adsReadRange([ACC])).toEqual({ start: addDays(D, -(ADS_READ_DAYS - 1)), end: D });
    expect(adsReadRange([{ ...ACC, lastSyncedAt: null }])).toBeNull();
  });
});

describe("Google Ads checks", () => {
  it("finds nothing in a steady or mildly noisy account", () => {
    expect(adsAnomalies([ACC], rows("1"))).toEqual([]);
    const n = noise(3);
    const noisy = rows("1", () => ({ cost: 100 * (1 + 0.15 * n()), clicks: Math.round(300 * (1 + 0.1 * n())), conversions: Math.round(10 * (1 + 0.3 * n())) }));
    expect(adsAnomalies([ACC], noisy)).toEqual([]);
  });

  it("flags a day spent well above the usual weekday", () => {
    const [a, ...rest] = adsAnomalies([ACC], rows("1", (d) => (d === D ? { cost: 200 } : {})));
    expect(rest).toHaveLength(0);
    expect(a).toMatchObject({
      id: "ads_overspend:1234567890:1:2026-12-10",
      status: "active",
      account: "Hearth Search",
      subject: "Campaign 1",
      figure: "$200",
      figureNote: "vs $100 usual",
      link: { kind: "path", path: "/dashboard/ads?account=1234567890" },
    });
    expect(a.detail).toBe("Spent $200 on Thursday, Dec 10, 100% above the usual $100 for a Thursday. Check for budget, bid or targeting changes.");
  });

  it("keeps an overspend that has ended as resolved for a week", () => {
    const [a] = adsAnomalies([ACC], rows("1", (d) => (d === "2026-12-06" ? { cost: 180 } : {})));
    expect(a).toMatchObject({ kind: "ads_overspend", status: "resolved", startedOn: "2026-12-06" });
    expect(a.detail).toContain("Within the usual range since Dec 7.");
    expect(adsAnomalies([ACC], rows("1", (d) => (d === "2026-11-20" ? { cost: 180 } : {})))).toEqual([]);
  });

  it("flags a campaign that stopped spending, unless it was paused", () => {
    const stopped = [...rows("1"), ...rows("2", (d) => (d >= "2026-12-08" ? null : {}))];
    const [a, ...rest] = adsAnomalies([ACC], stopped);
    expect(rest).toHaveLength(0);
    expect(a).toMatchObject({ kind: "ads_campaign_stopped", status: "active", startedOn: "2026-12-08", subject: "Campaign 2", figure: "$0" });
    expect(a.detail).toContain("The campaign has spent nothing since Dec 8 (3 days), against about $100 a day usually.");

    const paused = [...rows("1"), ...rows("2", (d) => (d >= "2026-12-08" ? null : d === "2026-12-07" ? { status: "PAUSED" } : {}))];
    expect(adsAnomalies([ACC], paused)).toEqual([]);
  });

  it("flags the whole account stopping once, not every campaign", () => {
    const off = (d: string): Day => (d >= "2026-12-09" ? null : {});
    const list = adsAnomalies([ACC], [...rows("1", off), ...rows("2", off)]);
    expect(kinds(list)).toEqual(["ads_account_stopped"]);
    expect(list[0]).toMatchObject({ severity: "critical", startedOn: "2026-12-09" });
    expect(list[0].detail).toContain("Check billing");

    const pausedAll = (d: string): Day => (d >= "2026-12-09" ? null : d === "2026-12-08" ? { status: "PAUSED" } : {});
    expect(adsAnomalies([ACC], [...rows("1", pausedAll), ...rows("2", pausedAll)])).toEqual([]);
  });

  it("flags a click-through rate that keeps falling", () => {
    // Half the clicks (and spend) from Dec 4, same impressions.
    const list = adsAnomalies([ACC], rows("1", (d) => (d >= "2026-12-04" ? { clicks: 150, cost: 50 } : {})));
    expect(kinds(list)).toEqual(["ads_ctr_drop"]);
    expect(list[0]).toMatchObject({ status: "active", startedOn: "2026-12-07", figure: "1.50%", figureNote: "vs 3.00% usual" });
    expect(list[0].detail).toContain("down 50% from 3.00% in the 4 weeks before (70,000 impressions)");
  });

  it("flags cost per click jumping", () => {
    const list = adsAnomalies([ACC], rows("1", (d) => (d >= "2026-12-04" ? { clicks: 120, impressions: 4000 } : {})));
    expect(kinds(list)).toEqual(["ads_cpc_jump"]);
    expect(list[0]).toMatchObject({ status: "active", startedOn: "2026-12-07" });
  });

  it("checks cost per conversion two days short of the latest day", () => {
    const list = adsAnomalies([ACC], rows("1", (d) => (d >= "2026-12-02" ? { conversions: 4 } : {})));
    expect(kinds(list)).toEqual(["ads_cpa_jump"]);
    expect(list[0]).toMatchObject({ status: "active", startedOn: "2026-12-05", lastSeenOn: "2026-12-08" });
    expect(list[0].detail).toContain("over the 7 days to Dec 8");
  });

  it("flags conversions at zero for days while clicks continue", () => {
    const list = adsAnomalies([ACC], rows("1", (d) => (d >= "2026-12-07" ? { conversions: 0 } : {})));
    expect(kinds(list)).toEqual(["ads_tracking"]);
    expect(list[0]).toMatchObject({ severity: "critical", startedOn: "2026-12-07", figureNote: "vs ~40 expected" });
    expect(list[0].detail).toContain("No conversions since Dec 7 (4 days) from 1,200 clicks");
    // Two days at zero is still within normal conversion lag.
    expect(adsAnomalies([ACC], rows("1", (d) => (d >= "2026-12-09" ? { conversions: 0 } : {})))).toEqual([]);
  });

  it("skips accounts that haven't synced", () => {
    expect(adsAnomalies([{ ...ACC, backfilledAt: null }], rows("1", (d) => (d === D ? { cost: 500 } : {})))).toEqual([]);
  });
});

// ---------- Connections ----------

describe("connection alerts", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const ads = (fields: Partial<AdsAccountState>): AdsAccountState => ({
    ...ACC,
    status: "ok",
    loginId: "login-1",
    loginEmail: "ads@example.com",
    createdAt: "2026-10-01T10:00:00Z",
    ...fields,
  });

  it("asks to reconnect a login once, covering its Ads accounts", () => {
    const list = connectionAnomalies({
      logins: [{ id: "login-1", email: "me@example.com", needsReconnectSince: "2026-12-09T10:00:00Z", uses: ["Google Analytics", "Google Ads"] }],
      ads: [ads({ status: "needs_reconnect" })],
      now,
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: "connection_login",
      platform: "ga4",
      ackable: false,
      startedOn: "2026-12-09",
      link: { kind: "path", path: "/integrations/google-analytics", label: "Reconnect" },
    });
    expect(list[0].detail).toContain("so Google Analytics and Google Ads can't update");
  });

  it("groups Ads accounts by problem and flags stale data", () => {
    const list = connectionAnomalies({
      logins: [],
      ads: [
        ads({ customerId: "1111111111", name: "A", status: "quota" }),
        ads({ customerId: "2222222222", name: "B", status: "quota" }),
        ads({ customerId: "3333333333", name: "C", status: "not_approved" }),
        ads({ customerId: "4444444444", name: "D", lastSyncedAt: "2026-12-09T10:00:00Z" }),
        ads({ customerId: "5555555555", name: "E", lastSyncedAt: null, backfilledAt: null, createdAt: "2026-12-08T10:00:00Z" }),
        ads({ customerId: "6666666666", name: "F", lastSyncedAt: "2026-12-11T10:00:00Z" }),
      ],
      now,
    });
    expect(kinds(list)).toEqual(["connection_ads", "connection_ads", "connection_ads_stale"]);
    const quota = list.find((a) => a.id === "connection_ads:quota")!;
    expect(quota).toMatchObject({ account: "A, B", severity: "warning" });
    expect(list.find((a) => a.id === "connection_ads:not_approved")!.severity).toBe("critical");
    const stale = list.find((a) => a.kind === "connection_ads_stale")!;
    expect(stale.detail).toContain("D was last updated Dec 9. E hasn't loaded yet.");
  });

  it("says when the GA4 property can't be read", () => {
    const [a] = connectionAnomalies({ logins: [], ga4AccessLost: { email: "me@example.com" }, ads: [], now });
    expect(a).toMatchObject({ kind: "connection_ga4", ackable: false });
    expect(a.detail).toContain("me@example.com no longer has access");
  });
});
