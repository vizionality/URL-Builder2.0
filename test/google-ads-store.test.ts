import { describe, it, expect, vi, beforeEach } from "vitest";
import type { DailyRow, SearchTermRow } from "@/lib/google-ads-core";

// A stand-in for the Supabase admin client that records each query's steps
// (upsert, delete, eq, lt, ...) in the order they run.
const h = vi.hoisted(() => {
  type Step = [string, ...unknown[]];
  const log: { table: string; steps: Step[] }[] = [];
  const state = { failUpserts: false };
  function builder(table: string): unknown {
    const entry = { table, steps: [] as Step[] };
    log.push(entry);
    const failed = () => state.failUpserts && entry.steps[0]?.[0] === "upsert";
    const query: unknown = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (v: unknown) => void) =>
              resolve({ error: failed() ? { code: "08006", message: "connection lost" } : null });
          }
          return (...args: unknown[]) => {
            entry.steps.push([String(prop), ...args]);
            return query;
          };
        },
      }
    );
    return query;
  }
  return { log, state, builder };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (table: string) => h.builder(table) }),
}));

import { replaceDailyRows, replaceSearchTermRows } from "@/lib/google-ads-store";

function daily(date: string, campaign: string): DailyRow {
  return {
    date,
    campaign_id: campaign,
    campaign_name: `Campaign ${campaign}`,
    campaign_status: "ENABLED",
    channel_type: "SEARCH",
    cost_micros: 1_000_000,
    impressions: 100,
    clicks: 5,
    conversions: 1,
    conversions_value: 10,
  };
}

function term(adGroup: string, text: string): SearchTermRow {
  return {
    date: "2026-12-01",
    campaign_id: "1",
    ad_group_id: adGroup,
    search_term: text,
    match_type: "BROAD",
    campaign_name: "Campaign 1",
    channel_type: adGroup ? "SEARCH" : "PERFORMANCE_MAX",
    term_status: "NONE",
    cost_micros: 1,
    impressions: 1,
    clicks: 1,
    conversions: 0,
    conversions_value: 0,
  };
}

const ops = () => h.log.map((q) => q.steps[0][0]);
const stepsOf = (i: number) => h.log[i].steps;
const written = () => h.log.filter((q) => q.steps[0][0] === "upsert").flatMap((q) => q.steps[0][1] as Record<string, unknown>[]);

beforeEach(() => {
  h.log.length = 0;
  h.state.failUpserts = false;
});

describe("replaceDailyRows", () => {
  it("writes the fresh rows before deleting anything", async () => {
    await replaceDailyRows("owner", "123", "2026-12-01", "2026-12-03", [daily("2026-12-01", "1"), daily("2026-12-02", "1")]);
    expect(ops()).toEqual(["upsert", "delete"]);
    const rows = written();
    expect(rows).toHaveLength(2);
    const at = rows[0].updated_at as string;
    expect(rows.every((r) => r.updated_at === at && r.owner_id === "owner" && r.customer_id === "123")).toBe(true);
    expect(stepsOf(0)[0][2]).toEqual({ onConflict: "owner_id,customer_id,date,campaign_id" });
    // Only the range's rows this run didn't write are deleted.
    expect(stepsOf(1)).toEqual([
      ["delete"],
      ["eq", "owner_id", "owner"],
      ["eq", "customer_id", "123"],
      ["gte", "date", "2026-12-01"],
      ["lte", "date", "2026-12-03"],
      ["lt", "updated_at", at],
    ]);
  });

  it("keeps the earlier rows when a write fails", async () => {
    h.state.failUpserts = true;
    await expect(replaceDailyRows("owner", "123", "2026-12-01", "2026-12-03", [daily("2026-12-01", "1")])).rejects.toBeTruthy();
    expect(ops()).toEqual(["upsert"]);
  });

  it("writes 500 rows at a time, all before the delete", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => daily("2026-12-01", String(i)));
    await replaceDailyRows("owner", "123", "2026-12-01", "2026-12-01", rows);
    expect(ops()).toEqual(["upsert", "upsert", "upsert", "delete"]);
    expect(h.log.slice(0, 3).map((q) => (q.steps[0][1] as unknown[]).length)).toEqual([500, 500, 200]);
  });

  it("clears the range when Google reports no rows for it", async () => {
    await replaceDailyRows("owner", "123", "2026-12-01", "2026-12-03", []);
    expect(ops()).toEqual(["delete"]);
    expect(stepsOf(0).some((s) => s[0] === "lt" && s[1] === "updated_at")).toBe(true);
  });
});

describe("replaceSearchTermRows", () => {
  it("writes and prunes only its own part", async () => {
    await replaceSearchTermRows("owner", "123", "2026-12-01", "2026-12-01", "pmax", [term("", "shoes"), term("9", "boots")]);
    expect(ops()).toEqual(["upsert", "delete"]);
    const rows = written();
    expect(rows.map((r) => r.search_term)).toEqual(["shoes"]);
    const del = stepsOf(1);
    expect(del).toContainEqual(["lt", "updated_at", rows[0].updated_at]);
    expect(del[del.length - 1]).toEqual(["eq", "ad_group_id", ""]);
  });

  it("the search part leaves Performance Max rows alone", async () => {
    await replaceSearchTermRows("owner", "123", "2026-12-01", "2026-12-01", "search", [term("", "shoes"), term("9", "boots")]);
    expect(written().map((r) => r.search_term)).toEqual(["boots"]);
    const del = stepsOf(1);
    expect(del[del.length - 1]).toEqual(["neq", "ad_group_id", ""]);
  });
});
