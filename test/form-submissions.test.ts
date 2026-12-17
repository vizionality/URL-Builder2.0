import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { asRoiRows, readEnRows, summarizeSubmissions, type StoredSubmission } from "@/lib/form-submissions";
import { formsReport } from "@/lib/form-report";
import { easternToIso, enSubmission, findEnRegion, parseEnExport, readEngagingNetworks } from "@/lib/engaging-networks";

const KEY = randomBytes(32);
afterEach(() => vi.unstubAllGlobals());

const HEADER = [
  "Account ID", "Supporter ID", "Supporter Email", "Date Created", "Date Modified", "Campaign Number", "Campaign Type", "Campaign ID",
  "Campaign Date", "Campaign Time", "Campaign Status", "Campaign Data 35",
  "External Reference 1", "External Reference 2", "External Reference 3", "External Reference 4", "External Reference 5",
  "Email Address", "First Name", "Last Name", "Address 1", "City",
];
const row = (o: Record<string, string>) => HEADER.map((h) => o[h] ?? "").map((v) => (v.includes(",") ? `"${v}"` : v)).join(",");
const csv = [
  HEADER.join(","),
  row({ "Supporter ID": "212200", "Supporter Email": "Pat@Example.org", "Date Created": "2026-12-10", "Campaign Number": "10122", "Campaign Type": "PET",
    "Campaign ID": "Save the River", "Campaign Date": "2026-12-10", "Campaign Time": "13:53:02", "Campaign Status": "P", "Campaign Data 35": "EOY",
    "External Reference 1": "facebook", "External Reference 2": "paid_social", "External Reference 3": "river_petition",
    "Email Address": "Pat@Example.org", "First Name": "Pat", "Last Name": "Doe", "Address 1": "1 Main St, Apt 2", City: "Springfield" }),
  row({ "Supporter ID": "300", "Supporter Email": "sam@example.org", "Date Created": "2025-01-01", "Campaign Number": "77", "Campaign Type": "EMS",
    "Campaign ID": "Newsletter", "Campaign Date": "2026-12-11", "Campaign Time": "08:00:00" }),
  row({ "Supporter ID": "300", "Supporter Email": "sam@example.org", "Campaign Type": "EBC", "Campaign ID": "December email", "Campaign Date": "2026-12-11" }),
].join("\n");

describe("Engaging Networks", () => {
  it("turns Eastern times into UTC, summer and winter", () => {
    expect(easternToIso("2026-12-10", "13:53:02")).toBe("2026-12-10T18:53:02.000Z");
    expect(easternToIso("2026-07-01", "09:00:00")).toBe("2026-07-01T13:00:00.000Z");
    expect(easternToIso("not a day", "09:00")).toBeNull();
  });

  it("reads form submissions with their UTMs and keeps no personal details", () => {
    const r = parseEnExport(csv, KEY);
    expect(r.seen).toBe(3);
    expect(r.utmColumns).toBe(true);
    expect(r.submissions).toHaveLength(2);
    const [pet, ems] = r.submissions;
    expect(pet).toMatchObject({
      kind: "petition",
      formType: "PET",
      pageName: "Save the River",
      newSupporter: true,
      appealCode: "EOY",
      submittedAt: "2026-12-10T18:53:02.000Z",
      utm: { source: "facebook", medium: "paid_social", campaign: "river_petition", content: null, term: null },
    });
    expect(pet.supporterKey).toMatch(/^[0-9a-f]{32}$/);
    expect(ems).toMatchObject({ kind: "signup", newSupporter: false });
    expect(JSON.stringify(r.submissions)).not.toMatch(/Pat|Doe|Main St|Springfield|example\.org/i);
  });

  it("says when the export has no UTM columns, and reads other delimiters", () => {
    const tabs = ["Supporter ID\tSupporter Email\tCampaign Type\tCampaign ID\tCampaign Date\tCampaign Time", "1\ta@b.org\tPET\tP\t2026-12-10\t10:00:00"].join("\n");
    const r = parseEnExport(tabs, KEY);
    expect(r.utmColumns).toBe(false);
    expect(r.submissions).toHaveLength(1);
  });

  it("asks for the form types only, with the token, and treats an ERROR line as a refusal", async () => {
    const calls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        const u = new URL(url);
        calls.push(u);
        expect(init.method).toBe("GET");
        if (u.host === "us.engagingnetworks.app") return new Response("ERROR: Token parameter not found or is invalid", { headers: { "content-type": "text/html" } });
        return new Response(csv, { headers: { "content-type": "text/csv" } });
      })
    );
    expect(await findEnRegion("tok_1234567890abcdef")).toBe("us2");
    expect(calls.map((c) => c.host)).toEqual(["us.engagingnetworks.app", "us2.engagingnetworks.app"]);
    const r = await readEngagingNetworks("us2", "tok_1234567890abcdef", "2020-01-01", KEY);
    const last = calls[calls.length - 1];
    expect(last.pathname).toBe("/ea-dataservice/export.service");
    expect(last.searchParams.get("type")).toBe("standardcsv");
    expect(last.searchParams.get("configTypes")).toBe("PET,ETT,TWT,CTT,SVY,EMS,DCF,ECF");
    expect(last.searchParams.get("startDate")).toMatch(/^\d{8}$/);
    expect(r).toMatchObject({ seen: 3, withUtm: 1, truncated: false });
  });

  it("never passes on a network error, whose text could hold the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => Promise.reject(new Error(`failed ${String(url)}`))));
    await expect(readEngagingNetworks("us", "secret_token_123456", "2026-12-01", KEY)).rejects.toMatchObject({ kind: "other", status: 0 });
    await expect(readEngagingNetworks("us", "secret_token_123456", "2026-12-01", KEY)).rejects.not.toHaveProperty("message", expect.stringContaining("secret_token"));
  });
});

describe("the Form submissions page", () => {
  const s = (o: Partial<StoredSubmission>): StoredSubmission => ({
    submitted_at: "2026-12-10T12:00:00.000Z",
    form_kind: "petition",
    page_name: "Save the River",
    supporter_key: null,
    new_supporter: false,
    appeal_code: null,
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    ...o,
  });
  const rows = [
    s({ supporter_key: "a", new_supporter: true, utm_source: "google", utm_medium: "cpc", utm_campaign: "river" }),
    s({ supporter_key: "a", form_kind: "signup", page_name: "Newsletter" }),
    s({ supporter_key: "b" }),
    s({ supporter_key: "c", submitted_at: "2026-11-20T12:00:00.000Z" }),
  ];

  it("counts submissions, supporters and new supporters by kind, page and campaign", () => {
    const r = summarizeSubmissions(rows, { start: "2026-12-01", end: "2026-12-31", prevStart: "2026-10-31", prevEnd: "2026-11-30" });
    expect(r.totals).toEqual({ submissions: 3, supporters: 2, newSupporters: 1 });
    expect(r.previous).toEqual({ submissions: 1, supporters: 1, newSupporters: 0 });
    expect(r.kinds.map((k) => [k.label, k.submissions])).toEqual([["Petitions", 2], ["Email sign-ups", 1]]);
    expect(r.pages.map((p) => [p.label, p.supporters])).toEqual([["Save the River", 2], ["Newsletter", 1]]);
    expect(r.campaigns.map((c) => [c.label, c.tagged])).toEqual([["Newsletter", false], ["river", true], ["Save the River", false]]);
  });

  it("hands cost per sign-up each submission, its supporter first seen when new", () => {
    const { rows: roi, firstSeen } = asRoiRows(rows);
    expect(roi[0]).toMatchObject({ amount: 0, donor_key: "a", utm_source: "google", utm_campaign: "river" });
    expect(firstSeen.get("a")).toBe("2026-12-10");
    expect(firstSeen.has("b")).toBe(false);
  });
});

describe("importing an export file", () => {
  it("keeps only form rows' needed cells in the browser, and the server makes the same IDs as the nightly read", () => {
    const read = readEnRows(csv);
    expect(read).toMatchObject({ seen: 3, utmColumns: true, missing: [], tooMany: false });
    expect(read.rows).toHaveLength(2);
    expect(Object.keys(read.rows[0]).sort()).toEqual(["appeal", "created", "date", "email", "page", "pageId", "supporterId", "time", "type", "utm"]);
    expect(JSON.stringify(read.rows)).not.toMatch(/Doe|Main St|Springfield/);
    const fromImport = enSubmission(read.rows[0], KEY);
    const fromApi = parseEnExport(csv, KEY).submissions[0];
    expect(fromImport).toEqual(fromApi);
  });

  it("says which columns a file lacks", () => {
    expect(readEnRows("Supporter ID,Campaign ID\n1,Page").missing).toEqual(["Campaign Type", "Campaign Date"]);
  });
});

describe("form submissions on the report", () => {
  const p = {
    current: { start: "2026-11-01", end: "2026-11-30" },
    previous: { start: "2026-10-01", end: "2026-10-31" },
    lastYear: { start: "2025-11-01", end: "2025-11-30" },
  };
  const s = (day: string, o: Partial<StoredSubmission> = {}): StoredSubmission => ({
    submitted_at: `${day}T12:00:00.000Z`,
    form_kind: "petition",
    page_name: "Save the River",
    supporter_key: null,
    new_supporter: false,
    appeal_code: null,
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    ...o,
  });
  const rows = [
    s("2026-11-05", { supporter_key: "a", new_supporter: true, utm_source: "facebook", utm_medium: "paid_social", utm_campaign: "river" }),
    s("2026-11-06", { supporter_key: "b", form_kind: "signup", page_name: "Newsletter" }),
    s("2026-10-10", { supporter_key: "c" }),
  ];

  it("compares the month and works out cost per new supporter", () => {
    const r = formsReport(rows, p, { current: [{ platform: "meta", grant: false, campaign: "River", spend: 50 }], previous: [], notes: [], currency: "USD" });
    expect(r.current).toEqual({ submissions: 2, supporters: 2, newSupporters: 1 });
    expect(r.previous).toEqual({ submissions: 1, supporters: 1, newSupporters: 0 });
    expect(r.lastYear).toBeNull();
    expect(r.kinds.map((k) => [k.label, k.submissions, k.previous])).toEqual([
      ["Email sign-ups", 1, null],
      ["Petitions", 1, 1],
    ]);
    expect(r.ads!.channels[0]).toMatchObject({ channel: "meta", spend: 50, donations: 1, costPerFirstTime: 50 });
  });
});
