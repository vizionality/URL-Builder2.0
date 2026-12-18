import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { cleanPlan } from "@/lib/campaign-plans";

// Create in Google Ads (api/campaign-plans/google-ads): admins only, never EU
// political ads, never a campaign twice, nothing sent for a campaign the plan
// blocks, and nothing made unless Google's check passes for every campaign.
// Google is mocked: no request leaves the test.
let role = "admin";
let created: { planCampaignId: string; customerId: string; googleCampaignId: string; name: string; createdBy: null; createdAt: string }[] = [];
const sends: unknown[] = [];
let answer: { ok: true; json: unknown } | { ok: false; problem: string; message: string; body: unknown } = {
  ok: true,
  json: { mutateOperationResponses: [{ campaignResult: { resourceName: "customers/1234567890/campaigns/777" } }] },
};
const activity = vi.fn((...args: unknown[]) => void args);
const ticks = vi.fn(async (...args: unknown[]) => (args.length ? null : null));

const plan = cleanPlan({
  title: "Search Q1",
  startDate: "2026-12-21",
  endDate: "2027-03-21",
  campaigns: [
    {
      id: "c1",
      platform: "google",
      type: "search",
      name: "Dashboard_US_Search",
      budget: 20,
      budgetPeriod: "daily",
      bidding: "Maximize clicks with a $4 max CPC",
      locations: "United States",
      finalUrl: "https://example.com/lp",
      groups: [{ id: "g1", name: "Dashboards", keywords: ['"nonprofit dashboard"'] }],
    },
    { id: "c2", platform: "google", type: "search", name: "Boston_Search", budget: 10, budgetPeriod: "daily", bidding: "Maximize clicks", locations: "Boston" },
  ],
});

// The first campaign alone: nothing in it is blocked.
const ready = cleanPlan({ ...plan, campaigns: [plan.campaigns[0]] });
let planNow = plan;

vi.mock("@/lib/content-api", () => ({
  contentContext: async (req: Request, access: string) => ({
    me: { id: "owner1", sessionUserId: "u1", email: "admin@example.com", role },
    client: { id: "client1", slug: "my-client" },
    body: access === "read" ? {} : await req.json(),
  }),
}));
vi.mock("@/lib/team", () => ({
  forbidUnless: (me: { role: string }, min: string) =>
    min === "admin" && me.role !== "admin" && me.role !== "owner" ? NextResponse.json({ error: "Only an admin can do that." }, { status: 403 }) : null,
}));
vi.mock("@/lib/activity-store", () => ({ recordActivity: (...args: unknown[]) => activity(...args) }));
vi.mock("@/lib/campaign-plan-store", () => ({
  CampaignPlansSetupError: class extends Error {},
  getPlan: async () => ({ id: "00000000-0000-0000-0000-000000000001", title: "Search Q1", status: "draft", plan: planNow }),
}));
vi.mock("@/lib/campaign-plan-google-ads-store", () => ({
  createdCampaigns: async () => created,
  saveCreated: async (_o: string, _p: string, c: { planCampaignId: string; customerId: string; googleCampaignId: string; name: string }) => {
    created.push({ ...c, createdBy: null, createdAt: "2026-12-17T00:00:00Z" });
    return true;
  },
  forgetCreated: async () => true,
}));
vi.mock("@/lib/campaign-plan-launch-store", () => ({ tickStep: (...args: unknown[]) => ticks(...args) }));
vi.mock("@/lib/google-ads-store", () => ({
  AdsSetupError: class extends Error {},
  linkedAccounts: async () => [{ customer_id: "1234567890", name: "Vizionality", time_zone: "America/Los_Angeles", ad_grants: false }],
}));
vi.mock("@/lib/google-ads", () => ({
  createWithGoogleAds: async (_a: unknown, body: unknown) => {
    sends.push(body);
    return answer;
  },
}));

async function post(body: object) {
  const { POST } = await import("@/app/api/campaign-plans/google-ads/route");
  const res = await POST(
    new Request("https://app.example.com/api/campaign-plans/google-ads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "00000000-0000-0000-0000-000000000001", customerId: "1234567890", language: "en", euPolitical: false, ...body }),
    }),
  );
  return {
    status: res.status,
    body: (await res.json()) as { results?: { campaignId: string; status: string; errors: string[] }[]; passed?: boolean; error?: string },
  };
}

describe("Create in Google Ads: the route", () => {
  beforeEach(() => {
    role = "admin";
    planNow = plan;
    created = [];
    sends.length = 0;
    activity.mockClear();
    ticks.mockClear();
    answer = { ok: true, json: { mutateOperationResponses: [{ campaignResult: { resourceName: "customers/1234567890/campaigns/777" } }] } };
  });

  it("is for admins only", async () => {
    role = "analyst";
    expect((await post({ action: "create" })).status).toBe(403);
    expect(sends).toEqual([]);
  });

  it("never creates EU political ads", async () => {
    expect((await post({ action: "create", euPolitical: true })).status).toBe(400);
    expect((await post({ action: "create", euPolitical: undefined })).status).toBe(400);
    expect(sends).toEqual([]);
  });

  it("checks with Google without keeping anything", async () => {
    const r = await post({ action: "check" });
    expect(r.body.results?.map((x) => [x.campaignId, x.status])).toEqual([
      ["c1", "ok"],
      ["c2", "blocked"],
    ]);
    // Only the campaign the plan doesn't block is sent, as a check.
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({ validateOnly: true, partialFailure: false });
    expect(created).toEqual([]);
    expect(activity).not.toHaveBeenCalled();
  });

  it("makes nothing while a campaign in the plan is blocked", async () => {
    const r = await post({ action: "create" });
    expect(r.body.passed).toBe(false);
    expect(r.body.results?.map((x) => x.status)).toEqual(["ok", "blocked"]);
    // Only the check went out.
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({ validateOnly: true });
    expect(created).toEqual([]);
    expect(activity).not.toHaveBeenCalled();
  });

  it("checks first, then creates, keeps, ticks the step and logs it; never twice", async () => {
    planNow = ready;
    const r = await post({ action: "create" });
    expect(r.body.passed).toBe(true);
    expect(r.body.results?.[0]).toMatchObject({ campaignId: "c1", status: "ok", googleCampaignId: "777" });
    expect(sends.map((b) => (b as { validateOnly: boolean }).validateOnly)).toEqual([true, false]);
    expect(created.map((c) => c.googleCampaignId)).toEqual(["777"]);
    expect(ticks).toHaveBeenCalledWith("owner1", "00000000-0000-0000-0000-000000000001", "setup:c1", true, { id: "u1", email: "admin@example.com" });
    expect(activity).toHaveBeenCalledWith(
      expect.anything(),
      "plans.ads_created",
      { title: "Search Q1", account: { id: "1234567890", name: "Vizionality" }, campaigns: ["Dashboard_US_Search"] },
      expect.anything(),
    );
    const again = await post({ action: "create" });
    expect(again.body.results?.[0]).toMatchObject({ campaignId: "c1", status: "made" });
    expect(sends).toHaveLength(2);
    expect(activity).toHaveBeenCalledTimes(1);
  });

  it("says what Google turned down in its check, and makes nothing", async () => {
    planNow = ready;
    answer = {
      ok: false,
      problem: "other",
      message: "Google Ads didn't accept the campaign.",
      body: { error: { details: [{ errors: [{ message: "Duplicate name.", location: { fieldPathElements: [{ fieldName: "mutate_operations", index: 1 }] } }] }] } },
    };
    const r = await post({ action: "create" });
    expect(r.body.results?.[0]).toEqual({ campaignId: "c1", name: "Dashboard_US_Search", status: "error", errors: ["The campaign: Duplicate name."] });
    expect(r.body.passed).toBe(false);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({ validateOnly: true });
    expect(created).toEqual([]);
  });

  it("refuses an account the client doesn't have", async () => {
    expect((await post({ action: "create", customerId: "9999999999" })).status).toBe(404);
    expect(sends).toEqual([]);
  });
});
