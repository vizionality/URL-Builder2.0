// EveryAction (Bonterra) online form submissions, read-only, from its Changed
// Entity Export API (https://api.securevan.com/v4, HTTP Basic with the
// application name and the API key, from the server only). EveryAction builds
// an export in the background: a job is started (POST /changedEntityExportJobs,
// resource ContactsOnlineForms, everything changed since a time in the last 90
// days), checked (GET /changedEntityExportJobs/{id}) and, once complete, its
// CSV files are downloaded from the links it gives. The export's column names
// come from the account's own API (GET /changedEntityExportJobs/fields/...),
// so they're matched by name here (`EA_COLUMNS`). Contribution forms are left
// out (donations aren't read from EveryAction). EveryAction's error text isn't
// kept, and only a supporter code is kept for each person.
import { createHmac } from "node:crypto";
import { parseDelimited } from "@/lib/bulk-import";
import { PlatformError, type PlatformErrorKind } from "@/lib/donation-api";
import { donorKey } from "@/lib/donations-server";
import { delimiterOf, type FormKind, type Submission } from "@/lib/form-submissions";
import type { Credentials } from "@/lib/donations";

const BASE = "https://api.securevan.com/v4";
export const EA_RESOURCE = "ContactsOnlineForms";
// The furthest back an export reaches.
export const EA_MAX_DAYS = 90;
const MAX_BYTES = 40_000_000;

const auth = (c: Credentials) => `Basic ${Buffer.from(`${c.login ?? ""}:${c.apiKey}`).toString("base64")}`;

async function call(path: string, c: Credentials, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: init.method ?? "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: { Authorization: auth(c), Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new PlatformError("other", 0);
  }
  const kind: PlatformErrorKind | null = res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "rate" : res.ok ? null : "other";
  if (kind) throw new PlatformError(kind, res.status);
  return res.json().catch(() => null);
}

// ---------- The export's columns ----------

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

// The names each value may have in the export (compared without case or
// punctuation), first match wins.
export const EA_COLUMNS = {
  id: ["contactsonlineformid", "onlineformsubmissionid", "formsubmissionid", "submissionid"],
  vanId: ["vanid", "contactid"],
  email: ["email", "emailaddress", "primaryemail"],
  formId: ["onlineformid", "formid"],
  formName: ["onlineformname", "formname", "onlineformtitle", "formtitle"],
  formType: ["onlineformtype", "formtype", "onlineformtypename", "formtypename"],
  date: ["datesubmitted", "submitteddate", "datecreated", "createddate", "datecreatedutc", "submissiondate"],
  isNew: ["isnewcontact", "newcontact", "contactcreated", "iscontactcreated"],
  source: ["sourcecodename", "sourcecode", "marketsourcename", "marketsource"],
  utm: [
    ["utmsource", "utmsourcename"],
    ["utmmedium"],
    ["utmcampaign"],
    ["utmcontent"],
    ["utmterm"],
  ],
} as const;

type Wanted = Exclude<keyof typeof EA_COLUMNS, "utm">;

function findColumn(names: string[], options: readonly string[]): number {
  const keys = names.map(norm);
  for (const o of options) {
    const i = keys.indexOf(o);
    if (i >= 0) return i;
  }
  return -1;
}

// The fields to ask for beyond the core ones: any the account offers whose
// name is one this reader uses.
export function wantedFields(fields: { fieldName?: unknown; isCoreField?: unknown }[]): string[] {
  const known = new Set<string>([...Object.entries(EA_COLUMNS).flatMap(([k, v]) => (k === "utm" ? (v as readonly (readonly string[])[]).flat() : (v as readonly string[])))]);
  return fields
    .filter((f) => typeof f.fieldName === "string" && f.isCoreField !== true && known.has(norm(f.fieldName)))
    .map((f) => f.fieldName as string)
    .slice(0, 40);
}

// Which of the values this reader needs the account's export has, by the
// export's own names: for Test and connect to say what it reads.
export function columnReport(names: string[]): { found: Record<string, string>; utm: boolean; missing: string[] } {
  const found: Record<string, string> = {};
  for (const key of ["date", "formName", "formType", "vanId", "email", "source"] as Wanted[]) {
    const i = findColumn(names, EA_COLUMNS[key]);
    if (i >= 0) found[key] = names[i];
  }
  const utm = EA_COLUMNS.utm.some((o) => findColumn(names, o) >= 0);
  const missing = (["date", "formName"] as const).filter((k) => !found[k]).map((k) => (k === "date" ? "a submission date" : "a form name"));
  return { found, utm, missing };
}

// The kind of form, from EveryAction's form type (or name); null for
// contribution forms, which aren't read as submissions.
export function eaKind(type: string, name: string): FormKind | null {
  const t = `${type} ${name}`.toLowerCase();
  if (/contribution|donat|ticket|membership|payment/.test(type.toLowerCase())) return null;
  if (/petition/.test(t)) return "petition";
  if (/sign.?up|subscribe|newsletter|email list/.test(t)) return "signup";
  if (/survey|poll|questionnaire/.test(t)) return "survey";
  if (/\bcall\b|click.?to.?call|patch.?through/.test(t)) return "call";
  if (/advocacy|\bletters?\b|email.?target|message|targeted/.test(t)) return "message";
  if (/e.?card/.test(t)) return "ecard";
  return "form";
}

const cut = (v: string | undefined, max = 300) => {
  const s = (v ?? "").trim();
  return s ? s.slice(0, max) : null;
};

const yes = (v: string) => /^(true|yes|y|1)$/i.test(v.trim());

// A timestamp from the export: with its own offset, else read as UTC.
function iso(v: string): string | null {
  const s = v.trim().replace(" ", "T");
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) || s.length === 10 ? s : `${s}Z`;
  const t = Date.parse(withZone.length === 10 ? `${withZone}T12:00:00Z` : withZone);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export type EaParsed = { submissions: Submission[]; seen: number; utmColumns: boolean };

// One export file's submissions. Names, emails and addresses are dropped as
// it's read: the email (else the VAN ID) becomes a supporter code.
export function parseEaExport(text: string, secret: Buffer | null): EaParsed {
  const table = parseDelimited(text.replace(/^\uFEFF/, ""), delimiterOf(text));
  if (!table.length) return { submissions: [], seen: 0, utmColumns: false };
  const names = table[0].cells.map((c) => c.trim());
  const col = (key: Wanted) => findColumn(names, EA_COLUMNS[key]);
  const c = {
    id: col("id"),
    vanId: col("vanId"),
    email: col("email"),
    formId: col("formId"),
    formName: col("formName"),
    formType: col("formType"),
    date: col("date"),
    isNew: col("isNew"),
    source: col("source"),
    utm: EA_COLUMNS.utm.map((o) => findColumn(names, o)),
  };
  const out: Submission[] = [];
  for (const r of table.slice(1)) {
    const at = (i: number) => (i >= 0 ? (r.cells[i] ?? "") : "");
    const kind = eaKind(at(c.formType), at(c.formName));
    const submittedAt = iso(at(c.date));
    if (!kind || !submittedAt) continue;
    const vanId = cut(at(c.vanId), 40);
    const formId = cut(at(c.formId), 40);
    const [source, medium, campaign, content, term] = c.utm.map((i) => cut(at(i)));
    out.push({
      externalId: (cut(at(c.id), 100) ?? `${vanId ?? "0"}|${formId ?? "0"}|${submittedAt}`).slice(0, 200),
      submittedAt,
      kind,
      formType: (cut(at(c.formType), 40) ?? "form").replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40) || "form",
      pageId: formId,
      pageName: cut(at(c.formName)),
      supporterKey:
        donorKey(at(c.email), secret) ??
        (secret && vanId ? createHmac("sha256", secret).update(`donor-id:everyaction:${vanId}`).digest("hex").slice(0, 32) : null),
      newSupporter: c.isNew >= 0 ? yes(at(c.isNew)) : false,
      appealCode: cut(at(c.source)),
      utm: { source, medium, campaign, content, term },
    });
  }
  return { submissions: out, seen: table.length - 1, utmColumns: c.utm.some((i) => i >= 0) };
}

// ---------- The API ----------

// The export's available fields (also checks the key and its access).
export async function eaFields(c: Credentials): Promise<{ fieldName?: unknown; isCoreField?: unknown }[]> {
  const body = await call(`/changedEntityExportJobs/fields/${EA_RESOURCE}`, c);
  return Array.isArray(body) ? (body as { fieldName?: unknown; isCoreField?: unknown }[]) : [];
}

export type EaJob = { id: string; status: "Pending" | "InProcess" | "Error" | "Complete" | string; to: string | null; files: string[] };

function toJob(body: unknown): EaJob {
  const o = (body ?? {}) as Record<string, unknown>;
  const files = Array.isArray(o.files) ? (o.files as Record<string, unknown>[]).map((f) => f?.downloadUrl).filter((u): u is string => typeof u === "string") : [];
  return { id: String(o.exportJobId ?? ""), status: String(o.jobStatus ?? ""), to: typeof o.dateChangedTo === "string" ? o.dateChangedTo : null, files };
}

// Starts an export of everything changed since `from` (an ISO time in the
// last 90 days).
export async function startEaJob(c: Credentials, from: string, fields: string[]): Promise<EaJob> {
  const body = await call("/changedEntityExportJobs", c, {
    method: "POST",
    body: { dateChangedFrom: from, resourceType: EA_RESOURCE, requestedFields: fields, includeInactive: false, fileSizeKbLimit: 30000, excludeChangesFromSelf: false },
  });
  const job = toJob(body);
  if (!/^\d{1,20}$/.test(job.id)) throw new PlatformError("other", 502);
  return job;
}

export async function eaJob(c: Credentials, id: string): Promise<EaJob> {
  if (!/^\d{1,20}$/.test(id)) throw new PlatformError("other", 400);
  return toJob(await call(`/changedEntityExportJobs/${id}`, c));
}

// Downloads a finished job's files (links EveryAction gives, without the API
// key) and reads them.
export async function readEaFiles(urls: string[], secret: Buffer | null): Promise<EaParsed> {
  const out: EaParsed = { submissions: [], seen: 0, utmColumns: false };
  for (const url of urls.slice(0, 20)) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    if (u.protocol !== "https:") continue;
    let res: Response;
    try {
      res = await fetch(u, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new PlatformError("other", 0);
    }
    if (!res.ok) throw new PlatformError("other", res.status);
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new PlatformError("other", 413);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new PlatformError("other", 413);
    const p = parseEaExport(text, secret);
    out.seen += p.seen;
    out.utmColumns ||= p.utmColumns;
    out.submissions.push(...p.submissions);
  }
  return out;
}
