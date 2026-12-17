import { beforeEach, describe, expect, it, vi } from "vitest";

// Starting Checkout (api/billing/checkout): only for the plan opened after a demo.
let account: object | null = null;
const create = vi.fn(async (args: { line_items: { price: string }[] }) => ({ url: `https://checkout.example/${args.line_items[0].price}` }));
vi.mock("@/lib/team", () => ({ getAppUser: async () => ({ id: "u1", role: "owner" }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/stripe", () => ({
  billingConfigured: () => true,
  planPrices: () => ({ essentials_month: "price_em", essentials_year: "price_ey", pro_month: "price_pm", pro_year: "price_py" }),
  stripe: () => ({ checkout: { sessions: { create } } }),
}));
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
const row = (over: object) => ({ status: null, priceId: null, offeredPlan: null, subscriptionId: null, ...over });

describe("starting checkout", () => {
  beforeEach(() => {
    create.mockClear();
    account = null;
  });

  it("refuses anyone who hasn't had a plan opened", async () => {
    for (const a of [null, row({})]) {
      account = a;
      expect(await checkout("essentials")).toMatchObject({ status: 403, body: { code: "demo_first" } });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("starts the opened plan and no other", async () => {
    account = row({ offeredPlan: "essentials" });
    expect((await checkout("pro")).status).toBe(403);
    expect(await checkout("essentials")).toMatchObject({ status: 200, body: { url: "https://checkout.example/price_em" } });
    expect(await checkout("essentials", "year")).toMatchObject({ status: 200, body: { url: "https://checkout.example/price_ey" } });
  });

  it("refuses the old plans and Managed", async () => {
    account = row({ offeredPlan: "essentials" });
    for (const p of ["business", "agency", "managed"]) expect((await checkout(p)).status).toBe(400);
  });

  it("lets a lapsed customer start the same plan again", async () => {
    account = row({ status: "canceled", subscriptionId: "sub_1", priceId: "price_pm" });
    expect((await checkout("pro", "year")).status).toBe(200);
  });
});
