import { describe, expect, it, vi } from "vitest";

// Plans by owner: "ended" is a trial that has ended, "trial" one still running, "full" a paying account, and
// "broken" a plan read that fails.
vi.mock("@/lib/google-accounts", () => ({
  getPlanInfo: vi.fn(async (id: string) => {
    if (id === "broken") throw new Error("database down");
    if (id === "ended") return { plan: "trial", trial: { endsAt: "2027-01-01T00:00:00Z", expired: true, daysLeft: 0 } };
    if (id === "trial") return { plan: "trial", trial: { endsAt: "2027-02-01T00:00:00Z", expired: false, daysLeft: 9 } };
    return { plan: "business", trial: null };
  }),
}));

describe("nightly syncs after a trial", () => {
  it("skips only the accounts whose trial has ended", async () => {
    const { withoutEndedTrials } = await import("@/lib/trial-syncs");
    const rows = [
      { owner: "ended", id: 1 },
      { owner: "trial", id: 2 },
      { owner: "full", id: 3 },
      { owner: "ended", id: 4 },
      { owner: "broken", id: 5 },
    ];
    const { rows: kept, paused } = await withoutEndedTrials(rows, (r) => r.owner);
    expect(kept.map((r) => r.id)).toEqual([2, 3, 5]);
    expect(paused).toBe(2);
  });

  it("reads each owner's plan once", async () => {
    const { getPlanInfo } = await import("@/lib/google-accounts");
    const { endedTrialOwners } = await import("@/lib/trial-syncs");
    vi.mocked(getPlanInfo).mockClear();
    await endedTrialOwners(["full", "full", "trial"]);
    expect(vi.mocked(getPlanInfo)).toHaveBeenCalledTimes(2);
  });
});
