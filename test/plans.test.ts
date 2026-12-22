import { describe, expect, it } from "vitest";
import { canAddClient, canAddGoogleAccount, parsePlan } from "@/lib/plans";

describe("plans", () => {
  it("defaults to business", () => {
    expect(parsePlan(undefined)).toBe("business");
    expect(parsePlan("agency")).toBe("agency");
    expect(parsePlan("trial")).toBe("trial");
    expect(parsePlan("gold")).toBe("business");
  });

  it("limits a trial to one client and one Google login", () => {
    expect(canAddClient("trial", 0)).toBe(true);
    expect(canAddClient("trial", 1)).toBe(false);
    expect(canAddGoogleAccount("trial", ["a@x.com"], "b@x.com")).toBe(false);
  });

  it("limits business to one client and one Google login", () => {
    expect(canAddClient("business", 0)).toBe(true);
    expect(canAddClient("business", 1)).toBe(false);
    expect(canAddClient("agency", 500)).toBe(true);
    expect(canAddGoogleAccount("business", [], "a@x.com")).toBe(true);
    expect(canAddGoogleAccount("business", ["a@x.com"], "a@x.com")).toBe(true);
    expect(canAddGoogleAccount("business", ["a@x.com"], "b@x.com")).toBe(false);
    expect(canAddGoogleAccount("agency", ["a@x.com"], "b@x.com")).toBe(true);
  });
});

describe("trial AI budget", () => {
  it("defaults to $5 and reads AI_TRIAL_BUDGET_USD", async () => {
    const { trialBudget, DEFAULT_TRIAL_BUDGET_USD } = await import("@/lib/ai-budget");
    expect(DEFAULT_TRIAL_BUDGET_USD).toBe(5);
    expect(trialBudget(undefined)).toBe(5);
    expect(trialBudget("")).toBe(5);
    expect(trialBudget("2.5")).toBe(2.5);
    expect(trialBudget("0")).toBe(0);
    expect(trialBudget("-1")).toBe(5);
    expect(trialBudget("lots")).toBe(5);
  });
});

describe("tiers", () => {
  it("reads every plan, and an unknown one as business", async () => {
    const { parsePlan } = await import("@/lib/plans");
    for (const p of ["trial", "essentials", "pro", "managed", "business", "agency"]) expect(parsePlan(p)).toBe(p);
    expect(parsePlan("enterprise")).toBe("business");
  });

  it("limits clients by tier", async () => {
    const { canAddClient, canAddGoogleAccount } = await import("@/lib/plans");
    expect(canAddClient("essentials", 0)).toBe(true);
    expect(canAddClient("essentials", 1)).toBe(false);
    expect(canAddClient("pro", 2)).toBe(true);
    expect(canAddClient("pro", 3)).toBe(false);
    expect(canAddClient("managed", 500)).toBe(true);
    expect(canAddGoogleAccount("pro", ["a@x.com", "b@x.com"], "c@x.com")).toBe(true);
    expect(canAddGoogleAccount("pro", ["a@x.com", "b@x.com", "c@x.com"], "d@x.com")).toBe(false);
  });

  it("gives a team to Pro, Managed and Agency only", async () => {
    const { canHaveTeam } = await import("@/lib/plans");
    expect(["trial", "essentials", "pro", "managed", "business", "agency"].filter((p) => canHaveTeam(p as never))).toEqual(["pro", "managed", "agency"]);
  });

  it("prices a year at ten months", async () => {
    const { PLAN_PRICES, priceLabel } = await import("@/lib/plans");
    expect(PLAN_PRICES.essentials).toEqual({ month: 50, year: 500 });
    expect(PLAN_PRICES.pro).toEqual({ month: 150, year: 1500 });
    for (const p of ["essentials", "pro"] as const) expect(PLAN_PRICES[p].year).toBe(PLAN_PRICES[p].month * 10);
    expect(priceLabel("pro", "year")).toBe("$1,500 a year");
    expect(priceLabel("essentials", "month")).toBe("$50 a month");
  });
});

describe("the plan cards", () => {
  const words = /ad grant|donation|form submission|nonprofit/i;

  it("name the nonprofit tools only for an account with a nonprofit", async () => {
    const { tiersFor } = await import("@/lib/plans");
    expect(JSON.stringify(tiersFor(false))).not.toMatch(words);
    const essentials = tiersFor(true).find((t) => t.id === "essentials")!;
    expect(essentials.blurb).toMatch(/nonprofit/);
    expect(essentials.features).toContain("Ad Grants Health and Search Terms");
    expect(essentials.features).toContain("Donations and form submissions");
    expect(essentials.features).not.toContain("Search Terms");
  });

  it("are otherwise the same for everyone", async () => {
    const { tiersFor } = await import("@/lib/plans");
    expect(tiersFor(true).filter((t) => t.id !== "essentials")).toEqual(tiersFor(false).filter((t) => t.id !== "essentials"));
  });
});
