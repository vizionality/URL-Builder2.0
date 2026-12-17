import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnClient, anCheck, anId, anSubmission, readActionNetwork } from "@/lib/action-network";

const KEY = randomBytes(32);
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/hal+json" } });

describe("Action Network", () => {
  it("finds the Action Network ID among a resource's identifiers", () => {
    expect(anId({ identifiers: ["foreign:1", "action_network:abc-123"] })).toBe("abc-123");
    expect(anId({ identifiers: [] })).toBeNull();
  });

  it("makes a submission from a signature, with its source code and no personal details", () => {
    const s = anSubmission(
      {
        identifiers: ["action_network:sig-1"],
        created_date: "2026-12-10T18:53:02Z",
        "action_network:person_id": "person-9",
        "action_network:referrer_data": { source: "fb_ads", website: "facebook.com" },
        given_name: "Pat",
      },
      { id: "pet-1", title: "Save the River", kind: "petition", type: "petition" },
      new Map([["person-9", "2026-12-10"]]),
      KEY
    );
    expect(s).toMatchObject({
      externalId: "petition:sig-1",
      kind: "petition",
      formType: "petition",
      pageId: "pet-1",
      pageName: "Save the River",
      submittedAt: "2026-12-10T18:53:02.000Z",
      newSupporter: true,
      appealCode: "fb_ads",
      utm: { source: null, campaign: null },
    });
    expect(s!.supporterKey).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(s)).not.toContain("Pat");
  });

  it("reads people, then each kind of action and its items since the date, with the key in its header", async () => {
    const calls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        const u = new URL(url);
        calls.push(u);
        expect(init.method).toBe("GET");
        expect((init.headers as Record<string, string>)["OSDI-API-Token"]).toBe("an_key_1234567890abcdef");
        const p = u.pathname.replace("/api/v2/", "");
        if (p === "people") return json({ total_pages: 1, _embedded: { "osdi:people": [{ identifiers: ["action_network:person-9"], created_date: "2026-12-10T09:00:00Z" }] } });
        if (p === "petitions") return json({ total_pages: 1, _embedded: { "osdi:petitions": [{ identifiers: ["action_network:pet-1"], title: "Save the River", modified_date: "2026-12-10T00:00:00Z" }] } });
        if (p === "petitions/pet-1/signatures")
          return json({
            total_pages: 1,
            _embedded: { "osdi:signatures": [{ identifiers: ["action_network:sig-1"], created_date: "2026-12-10T18:53:02Z", "action_network:person_id": "person-9" }] },
          });
        return json({ total_pages: 1, _embedded: {} });
      })
    );
    const r = await readActionNetwork("an_key_1234567890abcdef", "2026-12-01", KEY, new AnClient("an_key_1234567890abcdef", 0));
    expect(r).toMatchObject({ seen: 1, truncated: false });
    expect(r.submissions[0]).toMatchObject({ kind: "petition", newSupporter: true });
    expect(calls.map((c) => c.pathname)).toEqual([
      "/api/v2/people",
      "/api/v2/forms",
      "/api/v2/petitions",
      "/api/v2/petitions/pet-1/signatures",
      "/api/v2/advocacy_campaigns",
      "/api/v2/surveys",
    ]);
    expect(calls[3].searchParams.get("filter")).toBe("created_date gt '2026-12-01'");
  });

  it("stops at its request cap and says the read was cut short", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) => {
        const p = new URL(url).pathname;
        if (p.endsWith("/forms")) return json({ total_pages: 1, _embedded: { "osdi:forms": Array.from({ length: 25 }, (_, i) => ({ identifiers: [`action_network:f${i}`] })) } });
        return json({ total_pages: 99, _embedded: {} });
      })
    );
    const r = await readActionNetwork("an_key_1234567890abcdef", "2026-12-01", KEY, new AnClient("an_key_1234567890abcdef", 0));
    expect(r.truncated).toBe(true);
  });

  it("calls a refused key a reconnect", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await expect(anCheck("bad_key_1234567890abcdef")).rejects.toMatchObject({ kind: "auth" });
  });
});
