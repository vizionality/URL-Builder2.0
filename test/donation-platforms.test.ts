import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanCredentials, credentialsProblem, isLogin, packCredentials, unpackCredentials } from "@/lib/donations";
import { donorKeyFromId, parseBloomerang, parseDonorbox } from "@/lib/donations-server";
import { readDonorbox } from "@/lib/donorbox";
import { readBloomerang } from "@/lib/bloomerang";

const KEY = randomBytes(32);
const NO_NAMES = { campaigns: new Map<string, string>(), appeals: new Map<string, string>(), funds: new Map<string, string>() };

afterEach(() => vi.unstubAllGlobals());

describe("credentials", () => {
  it("needs a login email for Donorbox only", () => {
    expect(credentialsProblem("givebutter", { apiKey: "a".repeat(30) })).toBeNull();
    expect(credentialsProblem("donorbox", { apiKey: "a".repeat(30) })).toContain("email");
    expect(credentialsProblem("donorbox", { apiKey: "a".repeat(30), login: "team@example.org" })).toBeNull();
    expect(credentialsProblem("bloomerang", { apiKey: "short" })).toContain("Bloomerang");
    expect(cleanCredentials("givebutter", { apiKey: " k ", login: "x@y.org" })).toEqual({ apiKey: "k", login: null });
  });

  it("stores the login and key together and reads them back", () => {
    const c = { apiKey: "key_1234567890123456", login: "team@example.org" };
    expect(unpackCredentials(packCredentials(c))).toEqual(c);
    expect(unpackCredentials(packCredentials({ apiKey: "k", login: null }))).toEqual({ apiKey: "k", login: null });
  });

  it("checks a login in one pass, even a long crafted one", () => {
    expect(isLogin("a@b.org")).toBe(true);
    expect(isLogin("a@borg")).toBe(false);
    expect(isLogin("a:b@c.org")).toBe(false);
    const t = Date.now();
    expect(isLogin(`a@${"b".repeat(100_000)}`)).toBe(false);
    expect(Date.now() - t).toBeLessThan(200);
  });
});

describe("Donorbox", () => {
  const base = {
    id: 77,
    amount: "100.0",
    amount_refunded: "0.0",
    currency: "USD",
    status: "paid",
    recurring: true,
    donation_date: "2026-12-10T17:54:13.432Z",
    campaign: { id: 1, name: "Year End" },
    donor: { id: 9, email: "Pat@Example.org", name: "Pat" },
    utm_source: "facebook",
    utm_medium: "paid_social",
    utm_campaign: "year_end",
  };

  it("reads a paid donation with its UTMs and no personal details", () => {
    const { donation } = parseDonorbox(base, KEY);
    expect(donation).toMatchObject({
      externalId: "77",
      amount: 100,
      currency: "USD",
      recurring: true,
      campaign: "Year End",
      utm: { source: "facebook", medium: "paid_social", campaign: "year_end" },
    });
    expect(donation!.donorKey).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(donation)).not.toMatch(/Pat|Example/i);
  });

  it("counts what's left of a partial refund and takes out full refunds", () => {
    expect(parseDonorbox({ ...base, amount_refunded: "40.0" }, KEY).donation!.amount).toBe(60);
    expect(parseDonorbox({ ...base, amount_refunded: "100.0" }, KEY)).toEqual({ donation: null, refunded: "77" });
    expect(parseDonorbox({ ...base, status: "refunded" }, KEY)).toEqual({ donation: null, refunded: "77" });
  });

  it("signs in with the login and key and stops at older donations", async () => {
    const calls: { url: URL; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        calls.push({ url: new URL(url), init });
        return new Response(JSON.stringify([base, { ...base, id: 78, donation_date: "2020-01-01T00:00:00Z" }]));
      })
    );
    const r = await readDonorbox({ apiKey: "dbx_key_12345678901", login: "team@example.org" }, "2026-01-01", KEY);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].url.origin + calls[0].url.pathname).toBe("https://donorbox.org/api/v1/donations");
    expect(calls[0].url.searchParams.get("date_from")).toBe("2026-01-01");
    const auth = (calls[0].init.headers as Record<string, string>).Authorization;
    expect(Buffer.from(auth.replace("Basic ", ""), "base64").toString()).toBe("team@example.org:dbx_key_12345678901");
    expect(r).toMatchObject({ seen: 2, withUtm: 1, truncated: false });
    expect(r.donations.map((d) => d.externalId)).toEqual(["77"]);
  });

  it("calls refused credentials a reconnect", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await expect(readDonorbox({ apiKey: "bad_key_1234567890", login: "a@b.org" }, "2026-01-01", KEY)).rejects.toMatchObject({ kind: "auth" });
  });
});

describe("Bloomerang", () => {
  const gift = {
    Id: 501,
    AccountId: 3001,
    Date: "2026-12-12",
    Amount: 250,
    IsRefunded: "No",
    Designations: [{ Type: "Donation", Amount: 250, AppealId: 11, CampaignId: 21, FundId: 31 }],
  };

  it("reads a gift, naming it by its appeal, with a donor code from the account ID", () => {
    const names = { appeals: new Map([["11", "Year-end email"]]), campaigns: new Map([["21", "Annual Fund"]]), funds: new Map() };
    const { donation } = parseBloomerang(gift, KEY, names);
    expect(donation).toMatchObject({ externalId: "501", amount: 250, currency: null, recurring: false, campaign: "Year-end email", donatedAt: "2026-12-12T12:00:00.000Z" });
    expect(donation!.donorKey).toBe(donorKeyFromId("bloomerang", 3001, KEY));
    expect(donation!.donorKey).not.toBe(donorKeyFromId("donorbox", 3001, KEY));
  });

  it("uses names carried on the designation, and marks recurring payments", () => {
    const d = { ...gift, Designations: [{ Type: "RecurringDonationPayment", Campaign: { Id: 21, Name: "Monthly givers" } }] };
    expect(parseBloomerang(d, KEY, NO_NAMES).donation).toMatchObject({ campaign: "Monthly givers", recurring: true });
  });

  it("takes out refunded gifts and skips pledges themselves", () => {
    expect(parseBloomerang({ ...gift, IsRefunded: "Yes" }, KEY, NO_NAMES)).toEqual({ donation: null, refunded: "501" });
    expect(parseBloomerang({ ...gift, Designations: [{ Type: "Pledge" }] }, KEY, NO_NAMES).donation).toBeNull();
  });

  it("reads gifts with the API key header and looks up appeal names it needs", async () => {
    const calls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        const u = new URL(url);
        calls.push(u);
        expect(init.method).toBe("GET");
        expect((init.headers as Record<string, string>)["X-API-Key"]).toBe("blm_key_1234567890123");
        if (u.pathname.endsWith("/transactions")) return new Response(JSON.stringify({ Total: 1, TotalFiltered: 1, ResultCount: 1, Results: [gift] }));
        if (u.pathname.endsWith("/appeals")) return new Response(JSON.stringify({ Results: [{ Id: 11, Name: "Year-end email" }] }));
        return new Response(JSON.stringify({ Results: [] }));
      })
    );
    const r = await readBloomerang("blm_key_1234567890123", "2026-01-01", KEY);
    expect(calls[0].origin + calls[0].pathname).toBe("https://api.bloomerang.co/v2/transactions");
    expect(calls[0].searchParams.get("type")).toBe("Donation|RecurringDonationPayment|PledgePayment");
    expect(r).toMatchObject({ seen: 1, withUtm: 0, truncated: false });
    expect(r.donations[0].campaign).toBe("Year-end email");
  });
});
