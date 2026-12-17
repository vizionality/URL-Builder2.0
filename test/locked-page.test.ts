import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The trial-ended page (app/(app)/locked/page.tsx): a rep covers pricing, so it offers a demo and never a way to pay.
vi.mock("@/components/Header", () => ({ Header: () => null }));
vi.mock("@/lib/team", () => ({ getAppUser: async () => ({ id: "u1", role: "owner" }) }));
vi.mock("@/lib/google-accounts", () => ({
  getPlanInfo: async () => ({ plan: "trial", trial: { endsAt: "2027-01-01T00:00:00Z", expired: true, daysLeft: 0 } }),
}));

describe("the trial-ended page", () => {
  it("offers a demo, not Billing", async () => {
    const { default: LockedPage } = await import("@/app/(app)/locked/page");
    const html = renderToStaticMarkup(await LockedPage({ searchParams: Promise.resolve({ f: "Donations" }) }));
    expect(html).toContain("Book a demo");
    expect(html).not.toContain("/account/billing");
    expect(html).not.toContain("Subscribe");
  });
});
