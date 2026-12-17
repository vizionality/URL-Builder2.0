import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_KEY_RE, guessColumns, readAmount, readCsv, readUtm, rowsToImport, summarizeDonations, type StoredDonation } from "@/lib/donations";
import { KEY_LINK_TOKEN_RE, donorKey, importedDonation, keyLinkHash, keyLinkState, newKeyLinkToken, parseGivebutter } from "@/lib/donations-server";
import { hasNextPage, readGivebutter } from "@/lib/givebutter";
import { describeActivity } from "@/lib/activity";

const KEY = randomBytes(32);

afterEach(() => vi.unstubAllGlobals());

describe("the donor code", () => {
  it("is the same for the same email in any case, and never the email", () => {
    const a = donorKey("Pat@Example.org ", KEY);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(donorKey("pat@example.org", KEY)).toBe(a);
    expect(donorKey("other@example.org", KEY)).not.toBe(a);
    expect(donorKey("pat@example.org", randomBytes(32))).not.toBe(a);
    expect(donorKey("not an email", KEY)).toBeNull();
    expect(donorKey("pat@example.org", null)).toBeNull();
  });
});

describe("readers", () => {
  it("reads amounts and UTMs in their usual shapes", () => {
    expect(readAmount("$1,234.50")).toBe(1234.5);
    expect(readAmount(25)).toBe(25);
    expect(readAmount("(5)")).toBeNull();
    expect(readAmount("abc")).toBeNull();
    expect(readUtm({ utm_source: "facebook", utm_campaign: "GivingTuesday" })).toMatchObject({ source: "facebook", campaign: "GivingTuesday", medium: null });
    expect(readUtm("utm_source=google&utm_medium=cpc&utm_campaign=Year_End")).toMatchObject({ source: "google", medium: "cpc", campaign: "Year_End" });
    expect(readUtm("https://give.org/donate?utm_campaign=spring#form")).toMatchObject({ campaign: "spring" });
    expect(readUtm(null).campaign).toBeNull();
  });
});

describe("Givebutter", () => {
  it("reads a succeeded transaction without keeping the email", () => {
    const d = parseGivebutter(
      {
        id: 123,
        donated: "50.00",
        currency: "usd",
        status: "succeeded",
        captured_at: "2026-12-01T15:00:00Z",
        plan_id: 9,
        email: "pat@example.org",
        campaign_title: "Year End",
        utm_parameters: { utm_source: "google", utm_campaign: "YE_Search" },
      },
      KEY
    );
    expect(d).toMatchObject({ externalId: "123", amount: 50, currency: "USD", recurring: true, campaign: "Year End", utm: { source: "google", campaign: "YE_Search" } });
    expect(d?.donorKey).toBe(donorKey("pat@example.org", KEY));
    expect(JSON.stringify(d)).not.toContain("pat@");
  });

  it("leaves out refunded and failed ones", () => {
    expect(parseGivebutter({ id: 1, donated: 5, captured_at: "2026-12-01T00:00:00Z", refunded_at: "2026-12-02T00:00:00Z" }, KEY)).toBeNull();
    expect(parseGivebutter({ id: 1, donated: 5, status: "failed", captured_at: "2026-12-01T00:00:00Z" }, KEY)).toBeNull();
    expect(parseGivebutter({ donated: 5, captured_at: "2026-12-01T00:00:00Z" }, KEY)).toBeNull();
  });

  it("pages through transactions with GET and a bearer key, noting refunds", async () => {
    const calls: { url: URL; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        calls.push({ url: new URL(url), init });
        const page = Number(new URL(url).searchParams.get("page"));
        const data =
          page === 1
            ? [
                { id: 1, donated: 20, status: "succeeded", captured_at: "2026-12-10T00:00:00Z", utm_parameters: "utm_source=facebook&utm_campaign=Spring" },
                { id: 2, donated: 5, captured_at: "2026-12-09T00:00:00Z", refunded_at: "2026-12-11T00:00:00Z" },
              ]
            : [{ id: 3, donated: 10, status: "succeeded", captured_at: "2020-01-01T00:00:00Z" }];
        return new Response(JSON.stringify({ data, meta: { current_page: page, last_page: 2 } }));
      })
    );
    const r = await readGivebutter("gb_key_123456789012345", "2026-01-01", KEY);
    expect(calls.map((c) => c.init.method)).toEqual(["GET", "GET"]);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer gb_key_123456789012345");
    expect(calls[0].url.origin + calls[0].url.pathname).toBe("https://api.givebutter.com/v1/transactions");
    expect(r).toMatchObject({ seen: 3, withUtm: 1, refunded: ["2"], truncated: false });
    expect(r.donations.map((d) => d.externalId)).toEqual(["1"]);
    expect(hasNextPage({ links: { next: "https://api.givebutter.com/v1/transactions?page=2" } }, 1)).toBe(true);
    expect(hasNextPage({}, 1)).toBe(false);
  });

  it("calls a refused key a reconnect", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await expect(readGivebutter("bad_key_1234567890123", "2026-01-01", KEY)).rejects.toMatchObject({ kind: "auth" });
  });
});

describe("CSV import", () => {
  it("guesses Givebutter, Donorbox and Bloomerang columns", () => {
    expect(guessColumns(["Transaction ID", "Date", "Amount", "Email", "Campaign Title", "UTM Source", "UTM Campaign"])).toMatchObject({
      id: 0,
      date: 1,
      amount: 2,
      email: 3,
      campaign: 4,
      utm_source: 5,
      utm_campaign: 6,
    });
    expect(guessColumns(["Donation Date", "Amount", "Currency", "Donor Email", "Recurring Donation"])).toMatchObject({ date: 0, amount: 1, currency: 2, email: 3, recurring: 4 });
    expect(guessColumns(["Date", "Amount", "Fund", "Campaign", "Appeal"])).toMatchObject({ date: 0, amount: 1, campaign: 3 });
  });

  it("reads a file and turns rows into donations, the email into a code", () => {
    const read = readCsv('\uFEFFDate,Amount,Email,Landing page\n12/01/2026,"$1,000.00",pat@example.org,https://give.org/?utm_campaign=YE\n,5,,\n');
    expect(read.error).toBeNull();
    const rows = rowsToImport(read, guessColumns(read.header));
    const a = importedDonation(rows[0], KEY);
    expect(a).toMatchObject({ amount: 1000, donatedAt: "2026-12-01T12:00:00.000Z", utm: { campaign: "YE" } });
    expect("donorKey" in a && a.donorKey).toBe(donorKey("pat@example.org", KEY));
    // Without an ID, the same row gets the same ID, so a second import updates it.
    expect(importedDonation(rows[0], KEY)).toEqual(a);
    expect(importedDonation(rows[1], KEY)).toEqual({ error: "no date" });
    expect(readCsv("Date,Amount\n").error).toMatch(/header row/);
  });
});

describe("the Donations page", () => {
  const row = (day: string, amount: number, o: Partial<StoredDonation> = {}): StoredDonation => ({
    donated_at: `${day}T12:00:00Z`,
    amount,
    currency: "USD",
    recurring: false,
    donor_key: null,
    campaign: null,
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    ...o,
  });

  it("sums the range, the period before, donors and first-timers, by campaign", () => {
    const s = summarizeDonations(
      [
        row("2026-11-25", 10, { donor_key: "a" }),
        row("2026-12-02", 50, { donor_key: "a", utm_campaign: "YE_Search", utm_source: "google" }),
        row("2026-12-03", 25, { donor_key: "b", utm_campaign: "ye_search", recurring: true }),
        row("2026-12-04", 15, { campaign: "Gala" }),
        row("2026-12-05", 99, { currency: "CAD" }),
      ],
      { start: "2026-12-01", end: "2026-12-07", prevStart: "2026-11-24", prevEnd: "2026-11-30", firstSeen: new Map([["a", "2026-11-25"], ["b", "2026-12-03"]]) }
    );
    expect(s.currency).toBe("USD");
    expect(s.totals).toEqual({ donations: 3, raised: 90, donors: 2, firstTime: 1, recurring: 1 });
    expect(s.previous).toEqual({ donations: 1, raised: 10, donors: 1, firstTime: 1, recurring: 0 });
    expect(s.otherCurrencies).toBe(1);
    expect(s.campaigns.map((c) => [c.label, c.raised, c.tagged])).toEqual([
      ["YE_Search", 75, true],
      ["Gala", 15, false],
    ]);
    expect(s.daily).toHaveLength(7);
  });

  it("describes donation changes in the Activity log", () => {
    expect(describeActivity("sources.donations_connected", { platform: "Givebutter", again: false }, null)).toBe("Connected Givebutter for donations (read-only)");
    expect(describeActivity("sources.donations_imported", { file: "gifts.csv", rows: 12 }, null)).toBe("Imported 12 donations from gifts.csv");
  });
});

describe("key request links", () => {
  it("makes random tokens of the shape the routes check, stored only as a hash", () => {
    const a = newKeyLinkToken();
    const b = newKeyLinkToken();
    expect(a).toMatch(KEY_LINK_TOKEN_RE);
    expect(a).not.toBe(b);
    expect(keyLinkHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(keyLinkHash(a)).toBe(keyLinkHash(a));
    expect(keyLinkHash(a)).not.toContain(a);
    expect(KEY_LINK_TOKEN_RE.test("short")).toBe(false);
    expect(KEY_LINK_TOKEN_RE.test(`${a}x`)).toBe(false);
  });

  it("works once, until it expires or is cancelled", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const base = { expiresAt: "2026-12-25T12:00:00Z", usedAt: null, revokedAt: null };
    expect(keyLinkState(base, now)).toBe("active");
    expect(keyLinkState({ ...base, expiresAt: "2026-12-18T11:59:59Z" }, now)).toBe("expired");
    expect(keyLinkState({ ...base, revokedAt: "2026-12-18T10:00:00Z" }, now)).toBe("cancelled");
    expect(keyLinkState({ ...base, usedAt: "2026-12-18T10:00:00Z", revokedAt: "2026-12-18T11:00:00Z" }, now)).toBe("used");
  });

  it("checks the pasted key's shape", () => {
    expect(API_KEY_RE.test("a".repeat(40))).toBe(true);
    expect(API_KEY_RE.test("123|abcDEF_ghi-jkl.mnopqrstu")).toBe(true);
    expect(API_KEY_RE.test("too short")).toBe(false);
    expect(API_KEY_RE.test("has spaces in it which is wrong")).toBe(false);
  });

  it("says in the Activity log when the client connected through a link", () => {
    expect(describeActivity("sources.donations_connected", { platform: "Givebutter", again: false, viaLink: true }, null)).toContain("the client pasted the key");
    expect(describeActivity("sources.donations_key_link", { platform: "Givebutter", action: "created" }, null)).toContain("key request link");
    expect(describeActivity("sources.donations_key_link", { platform: "Givebutter", action: "cancelled" }, null)).toContain("Cancelled");
  });
});
