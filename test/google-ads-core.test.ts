import { describe, it, expect } from "vitest";
import {
  ADS_CALL_RETENTION_DAYS,
  BACKFILL_DAYS,
  DEFAULT_DAILY_OPS,
  addDaysIso,
  adsCallsCutoff,
  adsStatusMessage,
  backoffMs,
  callBudget,
  campaignDailyQuery,
  classifyAdsError,
  dailyOpsLimit,
  discoverAccounts,
  formatCustomerId,
  isIsoDate,
  isLinkable,
  isTimeZone,
  normalizeCustomerId,
  parseCustomerClients,
  parseRetryDelay,
  statusForKind,
  streamHasError,
  streamRequestId,
  streamResults,
  syncOrder,
  syncWindow,
  toDailyRows,
  todayIn,
  withinBudget,
  type AdsErrorKind,
  type CustomerClient,
} from "@/lib/google-ads-core";

describe("customer IDs", () => {
  it("normalizes the forms Google and people write", () => {
    expect(normalizeCustomerId("388-193-2458")).toBe("3881932458");
    expect(normalizeCustomerId("customers/3881932458")).toBe("3881932458");
    expect(normalizeCustomerId(" 388 193 2458 ")).toBe("3881932458");
    expect(normalizeCustomerId(3881932458)).toBe("3881932458");
    expect(normalizeCustomerId("388-193-245")).toBeNull();
    expect(normalizeCustomerId("3881932458; drop")).toBeNull();
    expect(normalizeCustomerId(null)).toBeNull();
  });

  it("formats an ID the way Google Ads shows it", () => {
    expect(formatCustomerId("3881932458")).toBe("388-193-2458");
    expect(formatCustomerId("abc")).toBe("abc");
  });
});

describe("dates", () => {
  it("accepts only real calendar dates", () => {
    expect(isIsoDate("2026-12-11")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-1-1")).toBe(false);
    expect(isIsoDate(20261211)).toBe(false);
  });

  it("adds days across month and year ends", () => {
    expect(addDaysIso("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDaysIso("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("checks time zones", () => {
    expect(isTimeZone("America/New_York")).toBe(true);
    expect(isTimeZone("Not/AZone")).toBe(false);
    expect(isTimeZone("")).toBe(false);
    expect(isTimeZone(5)).toBe(false);
  });

  it("gives today's date in the account's time zone", () => {
    const now = new Date("2026-12-11T03:00:00Z");
    expect(todayIn("America/Los_Angeles", now)).toBe("2026-12-10");
    expect(todayIn("Asia/Tokyo", now)).toBe("2026-12-11");
    expect(todayIn(null, now)).toBe("2026-12-11");
    expect(todayIn("Not/AZone", now)).toBe("2026-12-11");
  });
});

describe("sync windows", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();

  it("fills 90 days the first time", () => {
    expect(syncWindow({ timeZone: "UTC", backfilledAt: null, deepSyncedAt: null }, now)).toEqual({
      mode: "backfill",
      start: addDaysIso("2026-12-11", -BACKFILL_DAYS),
      end: "2026-12-11",
    });
  });

  it("re-pulls 30 days once a week for late conversions", () => {
    expect(syncWindow({ timeZone: "UTC", backfilledAt: daysAgo(20), deepSyncedAt: daysAgo(8) }, now)).toEqual({
      mode: "deep",
      start: "2026-11-11",
      end: "2026-12-11",
    });
    expect(syncWindow({ timeZone: "UTC", backfilledAt: daysAgo(20), deepSyncedAt: null }, now).mode).toBe("deep");
  });

  it("otherwise pulls the last 3 days, ending today in the account's zone", () => {
    expect(syncWindow({ timeZone: "Pacific/Honolulu", backfilledAt: daysAgo(20), deepSyncedAt: daysAgo(2) }, now)).toEqual({
      mode: "nightly",
      start: "2026-12-08",
      end: "2026-12-11",
    });
    const early = new Date("2026-12-11T05:00:00Z");
    expect(syncWindow({ timeZone: "America/New_York", backfilledAt: daysAgo(20), deepSyncedAt: daysAgo(1) }, early).end).toBe("2026-12-11");
    expect(syncWindow({ timeZone: "America/Los_Angeles", backfilledAt: daysAgo(20), deepSyncedAt: daysAgo(1) }, early).end).toBe("2026-12-10");
  });

  it("syncs never-filled accounts first, then the longest waiting", () => {
    const rows = [
      { id: "a", backfilled_at: "2026-12-01T00:00:00Z", last_synced_at: "2026-12-10T00:00:00Z" },
      { id: "b", backfilled_at: null, last_synced_at: null },
      { id: "c", backfilled_at: "2026-12-01T00:00:00Z", last_synced_at: "2026-12-09T00:00:00Z" },
    ];
    expect(syncOrder(rows).map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
});

describe("queries", () => {
  it("builds the daily campaign query for a valid range only", () => {
    const q = campaignDailyQuery("2026-12-01", "2026-12-11");
    expect(q).toContain("FROM campaign");
    expect(q).toContain("WHERE segments.date BETWEEN '2026-12-01' AND '2026-12-11'");
    expect(q).toContain("metrics.cost_micros");
    expect(() => campaignDailyQuery("2026-12-11", "2026-12-01")).toThrow();
    expect(() => campaignDailyQuery("2026-12-01' OR '1'='1", "2026-12-11")).toThrow();
  });
});

describe("responses", () => {
  const stream = [
    { results: [{ a: 1 }, { a: 2 }], fieldMask: "x", requestId: "req-1" },
    { results: [{ a: 3 }] },
  ];

  it("flattens searchStream batches", () => {
    expect(streamResults(stream)).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    expect(streamResults({ results: [{ a: 1 }] })).toEqual([{ a: 1 }]);
    expect(streamResults([{ fieldMask: "x" }])).toEqual([]);
    expect(streamResults(null)).toEqual([]);
    expect(streamResults("oops")).toEqual([]);
  });

  it("reads the request id and spots an error part way through a stream", () => {
    expect(streamRequestId(stream)).toBe("req-1");
    expect(streamRequestId(null)).toBeNull();
    expect(streamHasError(stream)).toBe(false);
    expect(streamHasError([{ results: [] }, { error: { code: 500 } }])).toBe(true);
    expect(streamHasError({ error: {} })).toBe(false);
  });

  it("turns REST rows (camelCase, int64 as strings) into daily rows and merges duplicates", () => {
    const rows = toDailyRows([
      {
        segments: { date: "2026-12-10" },
        campaign: { id: "111", name: "Brand", status: "ENABLED", advertisingChannelType: "SEARCH" },
        metrics: { costMicros: "1500000", impressions: "100", clicks: "7", conversions: 1.5, conversionsValue: 30 },
      },
      {
        segments: { date: "2026-12-10" },
        campaign: { id: "111", name: "Brand" },
        metrics: { costMicros: "500000", clicks: "3" },
      },
      { segments: { date: "2026-12-11" }, campaign: { id: 222 }, metrics: {} },
      { segments: { date: "bad" }, campaign: { id: "333" }, metrics: {} },
      { segments: { date: "2026-12-11" }, metrics: {} },
    ]);
    expect(rows).toEqual([
      {
        date: "2026-12-10",
        campaign_id: "111",
        campaign_name: "Brand",
        campaign_status: "ENABLED",
        channel_type: "SEARCH",
        cost_micros: 2_000_000,
        impressions: 100,
        clicks: 10,
        conversions: 1.5,
        conversions_value: 30,
      },
      {
        date: "2026-12-11",
        campaign_id: "222",
        campaign_name: "222",
        campaign_status: null,
        channel_type: null,
        cost_micros: 0,
        impressions: 0,
        clicks: 0,
        conversions: 0,
        conversions_value: 0,
      },
    ]);
  });

  it("parses customer_client rows", () => {
    expect(
      parseCustomerClients([
        {
          customerClient: {
            id: "1316286942",
            descriptiveName: "Vizionality",
            manager: true,
            level: "0",
            status: "ENABLED",
            currencyCode: "USD",
            timeZone: "America/New_York",
          },
        },
        { customerClient: { id: "3881932458", level: "1", testAccount: true } },
        { customerClient: { id: "nope" } },
        { other: {} },
      ])
    ).toEqual([
      {
        id: "1316286942",
        name: "Vizionality",
        manager: true,
        level: 0,
        status: "ENABLED",
        currencyCode: "USD",
        timeZone: "America/New_York",
        testAccount: false,
      },
      {
        id: "3881932458",
        name: "388-193-2458",
        manager: false,
        level: 1,
        status: "UNKNOWN",
        currencyCode: null,
        timeZone: null,
        testAccount: true,
      },
    ]);
  });
});

describe("account discovery", () => {
  const c = (id: string, name: string, level: number, manager = false, status = "ENABLED"): CustomerClient => ({
    id,
    name,
    manager,
    level,
    status,
    currencyCode: "USD",
    timeZone: "America/New_York",
    testAccount: false,
  });
  const M1 = "1000000001";
  const N = "1000000002";
  const A = "2000000001";
  const B = "2000000002";
  const C = "2000000003";
  const D = "2000000004";
  const X = "9000000001";

  // M1 manages A, B and the nested manager N, which manages C. D is a
  // standalone account. X can't be read.
  const tree: Record<string, CustomerClient[]> = {
    [M1]: [c(M1, "Agency MCC", 0, true), c(A, "Alpha", 1), c(B, "Beta", 1, false, "CANCELED"), c(N, "Sub MCC", 1, true)],
    [N]: [c(N, "Sub MCC", 0, true), c(C, "Gamma", 1)],
    [A]: [c(A, "Alpha", 0)],
    [D]: [c(D, "Delta", 0)],
  };

  function fakeQuery() {
    const calls: { id: string; login: string }[] = [];
    const query = async (id: string, login: string) => {
      calls.push({ id, login });
      if (id === X) throw Object.assign(new Error("denied"), { kind: "no_access" });
      return tree[id] ?? [];
    };
    return { calls, query };
  }

  it("walks managers through the top manager and lists every ad account once", async () => {
    const { calls, query } = fakeQuery();
    const result = await discoverAccounts([M1, A, D, X], query);
    expect(result.accounts.map((a) => [a.name, a.loginCustomerId, a.via])).toEqual([
      ["Alpha", M1, ["Agency MCC"]],
      ["Beta", M1, ["Agency MCC"]],
      ["Delta", null, []],
      ["Gamma", M1, ["Agency MCC", "Sub MCC"]],
    ]);
    expect(result.managers).toEqual([{ id: M1, name: "Agency MCC" }]);
    expect(result.skipped).toEqual([X]);
    expect(result.truncated).toBe(false);
    // A was already listed under M1, so it isn't read again; N is read with M1 as the login.
    expect(calls).toEqual([
      { id: M1, login: M1 },
      { id: D, login: D },
      { id: X, login: X },
      { id: N, login: M1 },
    ]);
  });

  it("keeps direct access when an account read directly also shows up under a manager", async () => {
    const { query } = fakeQuery();
    const result = await discoverAccounts([A, M1], query);
    expect(result.accounts.find((a) => a.id === A)?.loginCustomerId).toBeNull();
  });

  it("stops at the query cap and says so", async () => {
    const { calls, query } = fakeQuery();
    const result = await discoverAccounts([D, A, M1], query, 2);
    expect(calls).toHaveLength(2);
    expect(result.truncated).toBe(true);
    expect(result.accounts.map((a) => a.id)).toEqual([A, D]);
  });

  it("skips accounts that return no row for themselves", async () => {
    const result = await discoverAccounts(["3000000001"], async () => []);
    expect(result).toEqual({ accounts: [], managers: [], skipped: ["3000000001"], truncated: false });
  });

  it("stops on problems every other request would hit too", async () => {
    for (const kind of ["quota", "auth", "scope", "api_disabled", "not_approved", "setup"]) {
      const query = async () => {
        throw Object.assign(new Error(kind), { kind });
      };
      await expect(discoverAccounts([A, D], query)).rejects.toThrow(kind);
    }
  });

  it("only offers active accounts for linking", () => {
    expect(isLinkable({ status: "ENABLED" })).toBe(true);
    expect(isLinkable({ status: "CANCELED" })).toBe(false);
    expect(isLinkable({ status: "SUSPENDED" })).toBe(false);
  });
});

describe("classifyAdsError", () => {
  const adsFailure = (errorCode: Record<string, string>, extra: Record<string, unknown> = {}) => ({
    error: {
      code: 403,
      message: "The caller does not have permission",
      status: "PERMISSION_DENIED",
      details: [
        {
          "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure",
          errors: [{ errorCode, message: "detail" }],
          requestId: "req-9",
        },
        ...((extra.details as unknown[] | undefined) ?? []),
      ],
    },
  });

  it("reads Google Ads failure codes and the request id", () => {
    const e = classifyAdsError(403, adsFailure({ authorizationError: "USER_PERMISSION_DENIED" }));
    expect(e).toEqual({
      kind: "no_access",
      code: "USER_PERMISSION_DENIED",
      message: "The caller does not have permission",
      retryAfterMs: null,
      requestId: "req-9",
    });
  });

  it("sorts each kind of failure", () => {
    const cases: [number, unknown, AdsErrorKind][] = [
      [403, adsFailure({ authorizationError: "CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION" }), "not_approved"],
      [403, adsFailure({ authorizationError: "ACTION_NOT_PERMITTED" }), "not_approved"],
      [403, adsFailure({ authorizationError: "CUSTOMER_NOT_ENABLED" }), "not_enabled"],
      [403, adsFailure({ authorizationError: "USER_PERMISSION_DENIED" }), "no_access"],
      [403, adsFailure({ authenticationError: "NOT_ADS_USER" }), "no_access"],
      [401, adsFailure({ authenticationError: "OAUTH_TOKEN_EXPIRED" }), "auth"],
      [401, { error: { code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." } }, "auth"],
      [400, adsFailure({ queryError: "UNRECOGNIZED_FIELD" }), "bad_request"],
      [429, adsFailure({ quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }), "rate_limited"],
      [429, {}, "rate_limited"],
      [500, adsFailure({ internalError: "INTERNAL_ERROR" }), "transient"],
      [503, null, "transient"],
      [404, {}, "other"],
    ];
    for (const [status, body, kind] of cases) expect(classifyAdsError(status, body).kind).toBe(kind);
  });

  it("tells a scope problem and a disabled API apart from other 403s", () => {
    const scope = {
      error: {
        code: 403,
        message: "Request had insufficient authentication scopes.",
        status: "PERMISSION_DENIED",
        details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
      },
    };
    expect(classifyAdsError(403, scope).kind).toBe("scope");
    expect(classifyAdsError(403, { error: { message: "Request had insufficient authentication scopes." } }).kind).toBe("scope");

    const disabled = {
      error: {
        code: 403,
        message: "Google Ads API has not been used in project 123 before or it is disabled.",
        status: "PERMISSION_DENIED",
        details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" }],
      },
    };
    expect(classifyAdsError(403, disabled)).toMatchObject({ kind: "api_disabled", code: "SERVICE_DISABLED" });
  });

  it("treats a long RESOURCE_EXHAUSTED wait as the daily limit and a short one as a rate limit", () => {
    const exhausted = (delay: string) =>
      adsFailure({ quotaError: "RESOURCE_EXHAUSTED" }, { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: delay }] });
    expect(classifyAdsError(429, exhausted("3600s"))).toMatchObject({ kind: "quota", retryAfterMs: 3_600_000 });
    expect(classifyAdsError(429, exhausted("30s"))).toMatchObject({ kind: "rate_limited", retryAfterMs: 30_000 });
    expect(classifyAdsError(429, adsFailure({ quotaError: "RESOURCE_EXHAUSTED" })).kind).toBe("quota");
  });

  it("reads an error that arrives inside a stream", () => {
    const body = [{ results: [] }, adsFailure({ authorizationError: "USER_PERMISSION_DENIED" })];
    expect(classifyAdsError(200, body)).toMatchObject({ kind: "no_access", requestId: "req-9" });
  });

  it("falls back to a generic message", () => {
    expect(classifyAdsError(502, "<html>").message).toBe("Google Ads answered with HTTP 502.");
  });

  it("parses RetryInfo delays", () => {
    expect(parseRetryDelay("30s")).toBe(30_000);
    expect(parseRetryDelay("1.5s")).toBe(1500);
    expect(parseRetryDelay("soon")).toBeNull();
    expect(parseRetryDelay(undefined)).toBeNull();
  });
});

describe("retries and the daily limit", () => {
  it("backs off 1s, 2s, 4s, capped at 8s, plus jitter, or Google's own delay", () => {
    const none = () => 0;
    expect([0, 1, 2, 3, 6].map((a) => backoffMs(a, null, none))).toEqual([1000, 2000, 4000, 8000, 8000]);
    expect(backoffMs(0, null, () => 0.5)).toBe(1125);
    expect(backoffMs(0, 5000, none)).toBe(5000);
    expect(backoffMs(0, 600_000, none)).toBe(30_000);
  });

  it("reads the daily operation limit from the environment", () => {
    expect(dailyOpsLimit(undefined)).toBe(DEFAULT_DAILY_OPS);
    expect(DEFAULT_DAILY_OPS).toBe(2880);
    expect(dailyOpsLimit("15000")).toBe(15000);
    expect(dailyOpsLimit("15000.7")).toBe(15000);
    expect(dailyOpsLimit("50")).toBe(DEFAULT_DAILY_OPS);
    expect(dailyOpsLimit("lots")).toBe(DEFAULT_DAILY_OPS);
  });

  it("keeps 30 days of the request log", () => {
    expect(ADS_CALL_RETENTION_DAYS).toBe(30);
    expect(adsCallsCutoff(Date.parse("2026-12-11T10:00:00Z"))).toBe("2026-11-11T10:00:00.000Z");
  });

  it("keeps headroom: the nightly sync stops first, setup screens later", () => {
    expect(callBudget(2880, "sync")).toBe(2400);
    expect(callBudget(2880, "interactive")).toBe(2800);
    expect(callBudget(100, "sync")).toBe(0);
    expect(withinBudget(2399, 2880, "sync")).toBe(true);
    expect(withinBudget(2400, 2880, "sync")).toBe(false);
    expect(withinBudget(2400, 2880, "interactive")).toBe(true);
    expect(withinBudget(2800, 2880, "interactive")).toBe(false);
  });
});

describe("account status", () => {
  it("maps error kinds to a stored status", () => {
    const map: [AdsErrorKind, string][] = [
      ["auth", "needs_reconnect"],
      ["scope", "missing_scope"],
      ["no_access", "no_access"],
      ["not_enabled", "not_enabled"],
      ["not_approved", "not_approved"],
      ["api_disabled", "api_disabled"],
      ["quota", "quota"],
      ["rate_limited", "quota"],
      ["transient", "error"],
      ["bad_request", "error"],
      ["setup", "error"],
      ["other", "error"],
    ];
    for (const [kind, status] of map) expect(statusForKind(kind)).toBe(status);
  });

  it("explains each status in plain words, naming the login", () => {
    const statuses = ["ok", "needs_reconnect", "missing_scope", "no_access", "not_enabled", "not_approved", "api_disabled", "quota", "error"];
    for (const s of statuses) {
      const text = adsStatusMessage(s, "ads@example.com");
      expect(text.length).toBeGreaterThan(5);
      expect(text).not.toMatch(/[\u2014\u2013]/);
    }
    expect(adsStatusMessage("needs_reconnect", "ads@example.com")).toContain("ads@example.com");
    expect(adsStatusMessage("missing_scope", null)).toContain("This Google login");
    expect(adsStatusMessage("needs_reconnect", null)).toContain("Google access for this Google login");
    expect(adsStatusMessage("something_new")).toBe(adsStatusMessage("error"));
  });
});
