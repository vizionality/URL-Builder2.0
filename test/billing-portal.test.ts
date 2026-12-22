import { afterEach, describe, expect, it, vi } from "vitest";

// Opening the Customer Portal (api/billing/portal): with VizionIQ's own settings when they're set.
const create = vi.hoisted(() => vi.fn<(args: object) => Promise<{ url: string }>>(async () => ({ url: "https://portal.example" })));
vi.mock("stripe", () => ({
  default: class {
    billingPortal = { sessions: { create } };
  },
}));
vi.mock("@/lib/team", () => ({ getAppUser: async () => ({ id: "u1", role: "owner" }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/billing-store", () => ({ BillingSetupError: class extends Error {}, getBilling: async () => ({ customerId: "cus_1" }) }));

async function open(configuration: string) {
  vi.stubEnv("STRIPE_SECRET_KEY", "test-only");
  vi.stubEnv("STRIPE_PORTAL_CONFIGURATION", configuration);
  create.mockClear();
  const { POST } = await import("@/app/api/billing/portal/route");
  const res = await POST(
    new Request("https://app.example.com/api/billing/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
  );
  expect(await res.json()).toEqual({ url: "https://portal.example" });
  return create.mock.calls[0][0];
}

describe("opening the customer portal", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses VizionIQ's own portal settings when they're set", async () => {
    expect(await open(" bpc_test ")).toMatchObject({ customer: "cus_1", configuration: "bpc_test" });
  });

  it("uses the account's default portal when they're blank", async () => {
    expect(await open("")).not.toHaveProperty("configuration");
  });
});
