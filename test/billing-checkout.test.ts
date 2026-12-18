import { beforeEach, describe, expect, it, vi } from "vitest";

// Starting Checkout (api/billing/checkout): Essentials or Pro, for a trial or an Essentials or Pro account.
let account: object | null = null;
let plan = "trial";
const create = vi.fn(async (args: { line_items: { price: string }[] }) => ({ url: `https://checkout.example/${args.line_items[0].price}` }));
vi.mock("@/lib/team", () => ({ getAppUser: async () => ({ id: "u1", role: "owner" }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/stripe", () => ({
  billingConfigured: () => true,
  planPrices: () => ({ essentials_month: "price_em", essentials_year: "price_ey", pro_month: "price_pm", pro_year: "price_py" }),
  stripe: () => ({ checkout: { sessions: { create } } }),
}));
vi.mock("@/lib/google-accounts", () => ({ getPlan: async () => plan }));
vi.mock("@/lib/billing-store", () => ({
  BillingSetupError: class extends Error {},
  ensureCustomer: async () => "cus_1",
  getBilling: async () => account,
}));

async function checkout(plan: string, interval?: string) {
  const { POST } = await import("@/app/api/billing/checkout/route");
  const res = await POST(
    new Request("https://app.example.com/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan, interval }) })
  );
  return { status: res.status, body: (await res.json()) as { url?: string; code?: string } };
}
const row = (over: object) => ({ status: null, priceId: null, offeredPlan: null, subscriptionId: null, comped: false, ...over });

describe("starting checkout", () => {
  beforeEach(() => {
    create.mockClear();
    account = null;
    plan = "trial";
  });

  it("lets a trial start Essentials or Pro, monthly or yearly, with no plan offered", async () => {
    for (const a of [null, row({})]) {
      account = a;
      expect(await checkout("essentials")).toMatchObject({ status: 200, body: { url: "https://checkout.example/price_em" } });
      expect(await checkout("pro", "year")).toMatchObject({ status: 200, body: { url: "https://checkout.example/price_py" } });
    }
  });

  it("refuses a second subscription", async () => {
    account = row({ status: "active", subscriptionId: "sub_1", priceId: "price_em" });
    plan = "essentials";
    expect(await checkout("pro")).toMatchObject({ status: 409, body: { code: "subscribed" } });
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses free accounts and plans set up by hand", async () => {
    account = row({ comped: true });
    expect(await checkout("essentials")).toMatchObject({ status: 409, body: { code: "set_by_hand" } });
    account = row({});
    for (const p of ["managed", "business", "agency"]) {
      plan = p;
      expect(await checkout("pro")).toMatchObject({ status: 409, body: { code: "set_by_hand" } });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("doesn't sell the old plans or Managed", async () => {
    for (const p of ["business", "agency", "managed"]) expect((await checkout(p)).status).toBe(400);
  });

  it("lets a lapsed customer start the same plan again", async () => {
    account = row({ status: "canceled", subscriptionId: "sub_1", priceId: "price_pm" });
    plan = "pro";
    expect((await checkout("pro", "year")).status).toBe(200);
  });
});
