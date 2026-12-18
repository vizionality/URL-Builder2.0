import { describe, expect, it } from "vitest";
import {
  billingAccess,
  billingRow,
  GRACE_DAYS,
  isLiveStatus,
  lockedGate,
  nextPastDueSince,
  openPlan,
  canSelfServe,
  parsePlanChoice,
  planForPrice,
  priceFor,
  priceInfo,
  shouldApply,
  statusLabel,
  subscriptionIdOfEvent,
  trialDaysFor,
} from "@/lib/billing";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const DAY = 86_400_000;
const state = (status: string | null, extra: Partial<{ comped: boolean; pastDueSince: string | null }> = {}) => ({
  status,
  comped: false,
  pastDueSince: null,
  currentPeriodEnd: null,
  ...extra,
});

describe("billingAccess", () => {
  it("opens paid, trial and comped accounts", () => {
    expect(billingAccess(state("active"), NOW).level).toBe("full");
    expect(billingAccess(state("trialing"), NOW).level).toBe("full");
    expect(billingAccess(state(null, { comped: true }), NOW).level).toBe("full");
    expect(billingAccess(state("canceled", { comped: true }), NOW).level).toBe("full");
  });

  it("locks accounts that never subscribed or whose subscription ended", () => {
    expect(billingAccess(null, NOW).level).toBe("locked");
    for (const s of [null, "canceled", "unpaid", "incomplete", "incomplete_expired", "paused", "something_new"]) {
      expect(billingAccess(state(s), NOW).level).toBe("locked");
    }
  });

  it("gives a failed card a grace period, then locks", () => {
    const since = new Date(NOW - 2 * DAY).toISOString();
    const a = billingAccess(state("past_due", { pastDueSince: since }), NOW);
    expect(a.level).toBe("grace");
    expect(a.graceEndsAt).toBe(new Date(NOW - 2 * DAY + GRACE_DAYS * DAY).toISOString());
    const old = new Date(NOW - (GRACE_DAYS + 1) * DAY).toISOString();
    expect(billingAccess(state("past_due", { pastDueSince: old }), NOW).level).toBe("locked");
    // Without a start date, the grace period starts now.
    expect(billingAccess(state("past_due"), NOW).level).toBe("grace");
  });
});

describe("nextPastDueSince", () => {
  it("starts, keeps and clears the grace start", () => {
    const iso = new Date(NOW).toISOString();
    expect(nextPastDueSince("active", null, "past_due", NOW)).toBe(iso);
    expect(nextPastDueSince("past_due", "2027-01-01T00:00:00.000Z", "past_due", NOW)).toBe("2027-01-01T00:00:00.000Z");
    expect(nextPastDueSince("past_due", null, "past_due", NOW)).toBe(iso);
    expect(nextPastDueSince("past_due", "2027-01-01T00:00:00.000Z", "active", NOW)).toBeNull();
  });
});

describe("plans and prices", () => {
  const prices = { essentials_month: "price_em", essentials_year: "price_ey", pro_month: "price_pm", pro_year: "price_py" };
  it("maps each price to its plan and billing interval", () => {
    expect(planForPrice("price_em", prices)).toBe("essentials");
    expect(planForPrice("price_ey", prices)).toBe("essentials");
    expect(planForPrice("price_pm", prices)).toBe("pro");
    expect(priceInfo("price_py", prices)).toEqual({ plan: "pro", interval: "year" });
    expect(priceInfo("price_em", prices)).toEqual({ plan: "essentials", interval: "month" });
    expect(planForPrice("price_x", prices)).toBeNull();
    expect(planForPrice(null, prices)).toBeNull();
    expect(planForPrice("price_pm", {})).toBeNull();
  });
  it("finds the price for a plan and interval", () => {
    expect(priceFor("pro", "year", prices)).toBe("price_py");
    expect(priceFor("essentials", "month", prices)).toBe("price_em");
    expect(priceFor("pro", "month", {})).toBeNull();
  });
  it("accepts only the two plans paid in the app", () => {
    expect(parsePlanChoice("pro")).toBe("pro");
    expect(parsePlanChoice("essentials")).toBe("essentials");
    for (const v of ["managed", "agency", "business", "trial", undefined]) expect(parsePlanChoice(v)).toBeNull();
  });
});

describe("shouldApply", () => {
  it("applies news about the stored subscription or a first one", () => {
    expect(shouldApply(null, null, "sub_1", "canceled")).toBe(true);
    expect(shouldApply("sub_1", "active", "sub_1", "canceled")).toBe(true);
  });
  it("lets a running subscription replace an ended one, never the other way", () => {
    expect(shouldApply("sub_old", "canceled", "sub_new", "active")).toBe(true);
    expect(shouldApply("sub_new", "active", "sub_old", "canceled")).toBe(false);
    expect(shouldApply("sub_old", "canceled", "sub_other", "incomplete_expired")).toBe(true);
  });
  it("knows which statuses are running", () => {
    expect(isLiveStatus("active")).toBe(true);
    expect(isLiveStatus("trialing")).toBe(true);
    expect(isLiveStatus("past_due")).toBe(true);
    expect(isLiveStatus("canceled")).toBe(false);
    expect(isLiveStatus(null)).toBe(false);
  });
});

describe("trialDaysFor", () => {
  it("gives a trial only to accounts that never subscribed", () => {
    expect(trialDaysFor("14", false)).toBe(14);
    expect(trialDaysFor("14", true)).toBeNull();
    expect(trialDaysFor(undefined, false)).toBeNull();
    expect(trialDaysFor("0", false)).toBeNull();
    expect(trialDaysFor("abc", false)).toBeNull();
    expect(trialDaysFor("5000", false)).toBe(730);
  });
});

describe("billingRow", () => {
  it("stores what Stripe sends", () => {
    const row = billingRow(
      {
        id: "sub_1",
        customerId: "cus_1",
        status: "past_due",
        priceId: "price_py",
        periodEnds: [1_800_000_000, 1_800_000_500],
        cancelAtPeriodEnd: true,
        trialEnd: null,
      },
      { pro_year: "price_py" },
      { status: "active", pastDueSince: null },
      NOW
    );
    expect(row).toEqual({
      stripe_customer_id: "cus_1",
      stripe_subscription_id: "sub_1",
      status: "past_due",
      price_id: "price_py",
      plan: "pro",
      current_period_end: new Date(1_800_000_500 * 1000).toISOString(),
      cancel_at_period_end: true,
      trial_end: null,
      past_due_since: new Date(NOW).toISOString(),
    });
  });
  it("leaves the period empty without items", () => {
    const row = billingRow(
      { id: "s", customerId: "c", status: "active", priceId: null, periodEnds: [], cancelAtPeriodEnd: false, trialEnd: 1_800_000_000 },
      {},
      null,
      NOW
    );
    expect(row.current_period_end).toBeNull();
    expect(row.plan).toBeNull();
    expect(row.trial_end).toBe(new Date(1_800_000_000 * 1000).toISOString());
  });
});

describe("subscriptionIdOfEvent", () => {
  const ev = (type: string, object: object) => ({ type, data: { object } });
  it("finds the subscription each event names", () => {
    expect(subscriptionIdOfEvent(ev("checkout.session.completed", { mode: "subscription", subscription: "sub_1" }))).toBe("sub_1");
    expect(subscriptionIdOfEvent(ev("checkout.session.completed", { mode: "payment", subscription: null }))).toBeNull();
    expect(subscriptionIdOfEvent(ev("customer.subscription.updated", { id: "sub_2" }))).toBe("sub_2");
    expect(subscriptionIdOfEvent(ev("customer.subscription.deleted", { id: "sub_3" }))).toBe("sub_3");
    expect(
      subscriptionIdOfEvent(ev("invoice.payment_failed", { parent: { subscription_details: { subscription: "sub_4" } } }))
    ).toBe("sub_4");
    expect(subscriptionIdOfEvent(ev("invoice.paid", { parent: { subscription_details: { subscription: { id: "sub_5" } } } }))).toBe(
      "sub_5"
    );
    expect(subscriptionIdOfEvent(ev("invoice.paid", { parent: null }))).toBeNull();
    expect(subscriptionIdOfEvent(ev("customer.created", { id: "cus_1" }))).toBeNull();
  });
});

describe("lockedGate", () => {
  it("sends a locked account's pages to Billing, except its account pages", () => {
    expect(lockedGate("GET", "/c/acme/dashboard")).toBe("page");
    expect(lockedGate("GET", "/clients")).toBe("page");
    expect(lockedGate("GET", "/account")).toBeNull();
    expect(lockedGate("GET", "/account/billing")).toBeNull();
    expect(lockedGate("GET", "/welcome")).toBeNull();
    expect(lockedGate("GET", "/invite/abc")).toBeNull();
    expect(lockedGate("GET", "/accounting")).toBe("page");
  });
  it("refuses API writes, but not reads or paying", () => {
    expect(lockedGate("POST", "/api/clients")).toBe("api");
    expect(lockedGate("delete", "/api/goals")).toBe("api");
    expect(lockedGate("POST", "/api/ai/explain")).toBe("api");
    expect(lockedGate("GET", "/api/clients")).toBeNull();
    expect(lockedGate("POST", "/api/billing/checkout")).toBeNull();
    expect(lockedGate("POST", "/api/billing/portal")).toBeNull();
    expect(lockedGate("POST", "/api/team/accept")).toBeNull();
    expect(lockedGate("POST", "/api/billingx")).toBe("api");
  });
});

describe("statusLabel", () => {
  it("says each status in plain words", () => {
    expect(statusLabel("active", false)).toBe("Active");
    expect(statusLabel("past_due", false)).toBe("Payment failed");
    expect(statusLabel(null, false)).toBe("No subscription");
    expect(statusLabel("canceled", true)).toBe("Free (included)");
  });
});

describe("openPlan", () => {
  const prices = { essentials_month: "price_em", essentials_year: "price_ey", pro_month: "price_pm", pro_year: "price_py" };
  it("opens nothing until a plan is agreed in a demo", () => {
    expect(openPlan(null, null, prices)).toBeNull();
    expect(openPlan("trial", null, prices)).toBeNull();
    expect(openPlan("business", null, prices)).toBeNull();
  });
  it("opens the agreed plan, ahead of one paid for before", () => {
    expect(openPlan("essentials", null, prices)).toBe("essentials");
    expect(openPlan("pro", "price_em", prices)).toBe("pro");
  });
  it("lets a lapsed customer start the same plan again, either interval", () => {
    expect(openPlan(null, "price_ey", prices)).toBe("essentials");
    expect(openPlan(null, "price_old", prices)).toBeNull();
  });
});

describe("canSelfServe", () => {
  it("lets a trial, Essentials or Pro account subscribe", () => {
    for (const p of ["trial", "essentials", "pro"]) expect(canSelfServe(p, false)).toBe(true);
  });
  it("keeps free accounts and plans set up by hand out", () => {
    expect(canSelfServe("trial", true)).toBe(false);
    for (const p of ["managed", "business", "agency", null, undefined]) expect(canSelfServe(p, false)).toBe(false);
  });
});
