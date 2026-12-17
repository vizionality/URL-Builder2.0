import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The trial-ended page (app/(app)/locked/page.tsx): who sees Subscribe next to Book a demo.
const now = { role: "owner", expired: true, billing: true };
vi.mock("@/components/Header", () => ({ Header: () => null }));
vi.mock("@/lib/team", () => ({ getAppUser: async () => ({ id: "u1", role: now.role }) }));
vi.mock("@/lib/stripe", () => ({ billingConfigured: () => now.billing }));
vi.mock("@/lib/google-accounts", () => ({
  getPlanInfo: async () => ({ plan: "trial", trial: { endsAt: "2027-01-01T00:00:00Z", expired: now.expired, daysLeft: now.expired ? 0 : 9 } }),
}));

async function page(): Promise<string> {
  const { default: LockedPage } = await import("@/app/(app)/locked/page");
  return renderToStaticMarkup(await LockedPage({ searchParams: Promise.resolve({ f: "Donations" }) }));
}

describe("the trial-ended page", () => {
  beforeEach(() => Object.assign(now, { role: "owner", expired: true, billing: true }));

  it("offers the owner Subscribe, leading to Billing, and a demo", async () => {
    const html = await page();
    expect(html).toContain('href="/account/billing"');
    expect(html).toContain("Subscribe to open the rest again");
    expect(html).toContain("Book a demo");
  });

  it.each([
    ["a team member, who can't pay", { role: "admin" }],
    ["payments that aren't on", { billing: false }],
    ["a trial still running", { expired: false }],
  ])("offers only a demo for %s", async (_, change) => {
    Object.assign(now, change);
    const html = await page();
    expect(html).not.toContain("/account/billing");
    expect(html).toContain("Book a demo");
  });
});
