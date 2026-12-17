import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRIAL_START } from "@/lib/trial";

// Billing and the free trial together (lib/billing-store.ts): who the billing lock applies to. Plans by owner: "trial"
// and "ended" have never subscribed, "lapsed" subscribed and stopped, "asked" was set to business by hand with no
// subscription, "broken" is a plan read that fails.
vi.mock("@/lib/google-accounts", () => ({
  getPlanInfo: vi.fn(async (id: string) => {
    if (id === "broken") throw new Error("database down");
    if (id === "trial") return { plan: "trial", trial: { endsAt: "2027-02-01T00:00:00Z", expired: false, daysLeft: 9 } };
    if (id === "ended") return { plan: "trial", trial: { endsAt: "2027-01-01T00:00:00Z", expired: true, daysLeft: 0 } };
    return { plan: "business", trial: null };
  }),
}));
vi.mock("@/lib/stripe", () => ({ billingConfigured: () => true, planPrices: () => ({}), stripe: vi.fn() }));
const row = (user_id: string, status: string | null, comped = false) => ({ user_id, status, comped, past_due_since: null, current_period_end: null });
const ROWS = [row("paying", "active"), row("lapsed", "canceled"), row("comped", null, true), row("started", null)];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        limit: async () => ({ data: ROWS, error: null }),
        eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: ROWS.find((r) => r.user_id === id) ?? null, error: null }) }),
      }),
    }),
    rpc: async (_: string, { p_user }: { p_user: string }) => ({
      data: [{ account_id: p_user, ...(ROWS.find((r) => r.user_id === p_user) ?? row(p_user, null)) }],
      error: null,
    }),
  }),
}));

const store = () => import("@/lib/billing-store");

describe("billing and the free trial", () => {
  beforeEach(() => vi.clearAllMocks());

  it("never locks an account on the trial or the free plan after it", async () => {
    const { accessForSessionUser, accountPaused } = await store();
    for (const id of ["trial", "ended"]) {
      expect((await accessForSessionUser(id))?.level, id).toBe("full");
      expect(await accountPaused(id), id).toBe(false);
    }
  });

  it("locks a lapsed subscription, and a paid plan that never subscribed", async () => {
    const { accessForSessionUser, accountPaused } = await store();
    for (const id of ["lapsed", "asked"]) {
      expect((await accessForSessionUser(id))?.level, id).toBe("locked");
      expect(await accountPaused(id), id).toBe(true);
    }
  });

  it("keeps trials, paying, comped and unreadable accounts in the nightly jobs", async () => {
    const { billingFilter } = await store();
    const ids = ["trial", "paying", "comped", "broken", "lapsed", "asked"];
    const billed = await billingFilter(ids);
    expect(ids.filter(billed)).toEqual(["trial", "paying", "comped", "broken"]);
  });

  it("starts trials on the same date in the migration, which leaves trial accounts out of the free ones", () => {
    const sql = readFileSync("supabase/migrations/20270109_billing.sql", "utf8");
    expect(sql).toContain(`u.created_at < '${TRIAL_START}'`);
  });

  it("reads the plan only when billing would lock an account that never subscribed", async () => {
    const { getPlanInfo } = await import("@/lib/google-accounts");
    const { billingFilter } = await store();
    await billingFilter(["paying", "comped", "lapsed", "trial"]);
    expect(vi.mocked(getPlanInfo).mock.calls.map((c) => c[0])).toEqual(["trial"]);
  });
});
