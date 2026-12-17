import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { columnReport, eaFields, eaJob, eaKind, parseEaExport, readEaFiles, startEaJob, wantedFields } from "@/lib/everyaction";
import { credentialsProblem } from "@/lib/donations";

const KEY = randomBytes(32);
const CREDS = { apiKey: "7c9e6679-7425-40de-944b-e07fc1f90ae7|1", login: "vizioniq" };
afterEach(() => vi.unstubAllGlobals());

const FILE = [
  "ContactsOnlineFormId,VanID,OnlineFormId,OnlineFormName,OnlineFormType,DateCreated,Email,FirstName,UtmSource,UtmMedium,UtmCampaign,SourceCodeName,IsNewContact",
  "9001,123,55,Save the River,Petition,2026-12-10T18:53:02Z,Pat@Example.org,Pat,facebook,paid_social,river,EOY,true",
  "9002,124,56,Year End Giving,Contribution Form,2026-12-10 19:00:00,sam@example.org,Sam,,,,,false",
  "9003,125,57,Newsletter,Signup Form,2026-12-11 08:00:00,,Lee,,,,,false",
].join("\n");

describe("EveryAction", () => {
  it("needs an application name and the API key", () => {
    expect(credentialsProblem("everyaction", { apiKey: CREDS.apiKey })).toContain("application name");
    expect(credentialsProblem("everyaction", CREDS)).toBeNull();
  });

  it("names the kind of form, and leaves contributions out", () => {
    expect(eaKind("Petition", "")).toBe("petition");
    expect(eaKind("Advocacy Form", "Write your senator")).toBe("message");
    expect(eaKind("Signup Form", "")).toBe("signup");
    expect(eaKind("Contribution Form", "Year end")).toBeNull();
    expect(eaKind("Event Signup", "Gala")).toBe("signup");
    expect(eaKind("", "Volunteer interest")).toBe("form");
  });

  it("reads submissions by column name, with UTMs, and keeps no personal details", () => {
    const r = parseEaExport(FILE, KEY);
    expect(r).toMatchObject({ seen: 3, utmColumns: true });
    expect(r.submissions).toHaveLength(2);
    expect(r.submissions[0]).toMatchObject({
      externalId: "9001",
      kind: "petition",
      pageId: "55",
      pageName: "Save the River",
      submittedAt: "2026-12-10T18:53:02.000Z",
      newSupporter: true,
      appealCode: "EOY",
      utm: { source: "facebook", medium: "paid_social", campaign: "river" },
    });
    expect(r.submissions[1]).toMatchObject({ kind: "signup", submittedAt: "2026-12-11T08:00:00.000Z", newSupporter: false });
    expect(r.submissions[1].supporterKey).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(r.submissions)).not.toMatch(/Pat|Lee|example\.org/i);
  });

  it("asks for the fields it reads and says which columns it found", () => {
    const fields = [
      { fieldName: "ContactsOnlineFormId", isCoreField: true },
      { fieldName: "VanID", isCoreField: true },
      { fieldName: "DateCreated", isCoreField: true },
      { fieldName: "OnlineFormName", isCoreField: false },
      { fieldName: "UtmCampaign", isCoreField: false },
      { fieldName: "HomePhone", isCoreField: false },
    ];
    expect(wantedFields(fields)).toEqual(["OnlineFormName", "UtmCampaign"]);
    expect(columnReport(fields.map((f) => f.fieldName))).toEqual({
      found: { date: "DateCreated", formName: "OnlineFormName", vanId: "VanID" },
      utm: true,
      missing: [],
    });
    expect(columnReport(["VanID"]).missing).toEqual(["a submission date", "a form name"]);
  });

  it("signs in with the application name and key, starts an export, checks it and reads its files without the key", async () => {
    const calls: { url: string; method: string; auth: string | undefined; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL | string, init: RequestInit) => {
        const u = String(url);
        const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
        calls.push({ url: u, method: init.method ?? "GET", auth, body: init.body ? JSON.parse(String(init.body)) : undefined });
        if (u.endsWith("/changedEntityExportJobs/fields/ContactsOnlineForms")) return new Response(JSON.stringify([{ fieldName: "VanID", isCoreField: true }]));
        if (u.endsWith("/changedEntityExportJobs") && init.method === "POST") return new Response(JSON.stringify({ exportJobId: 42, jobStatus: "Pending" }), { status: 201 });
        if (u.endsWith("/changedEntityExportJobs/42"))
          return new Response(JSON.stringify({ exportJobId: 42, jobStatus: "Complete", dateChangedTo: "2026-12-17T10:45:00Z", files: [{ downloadUrl: "https://files.example.com/a.csv" }] }));
        if (u === "https://files.example.com/a.csv") return new Response(FILE);
        return new Response("{}", { status: 404 });
      })
    );
    expect(await eaFields(CREDS)).toHaveLength(1);
    const job = await startEaJob(CREDS, "2026-12-01T00:00:00.000Z", ["OnlineFormName"]);
    expect(job).toMatchObject({ id: "42", status: "Pending" });
    const done = await eaJob(CREDS, "42");
    expect(done).toMatchObject({ status: "Complete", to: "2026-12-17T10:45:00Z" });
    const read = await readEaFiles(done.files, KEY);
    expect(read.submissions).toHaveLength(2);
    expect(calls[0].url).toBe("https://api.securevan.com/v4/changedEntityExportJobs/fields/ContactsOnlineForms");
    expect(Buffer.from(calls[0].auth!.replace("Basic ", ""), "base64").toString()).toBe(`vizioniq:${CREDS.apiKey}`);
    expect(calls[1].body).toMatchObject({ resourceType: "ContactsOnlineForms", dateChangedFrom: "2026-12-01T00:00:00.000Z", requestedFields: ["OnlineFormName"] });
    expect(calls.find((c) => c.url.startsWith("https://files.example.com"))!.auth).toBeUndefined();
  });

  it("calls a refused key a reconnect, and never passes on a network error's text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await expect(eaFields(CREDS)).rejects.toMatchObject({ kind: "auth" });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error(`failed ${CREDS.apiKey}`))));
    await expect(eaFields(CREDS)).rejects.toMatchObject({ kind: "other", status: 0 });
  });
});
