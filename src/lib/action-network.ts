// Action Network form submissions, read-only, from its API (OSDI v2,
// https://actionnetwork.org/api/v2, the API key in the OSDI-API-Token header,
// from the server only). For each of the list's forms, petitions, letter
// campaigns and surveys (newest changed first), the submissions, signatures,
// outreaches and responses created since a date (25 a page, filtered with
// `created_date gt`). Action Network keeps no UTM fields: its source code
// (`?source=` on the link) is kept as the appeal code. A supporter is new when
// their person record was created the same day (people created in the window).
// The person's ID becomes the supporter code (no email is read). Its error text
// isn't kept. Requests are spaced and capped (60 a read) to stay inside its rate
// limit and the server's time limit: with many actions, the most recently
// changed come first and a read says it was cut short.
import { createHmac } from "node:crypto";
import { PlatformError, type PlatformErrorKind } from "@/lib/donation-api";
import type { FormKind, Submission } from "@/lib/form-submissions";

const BASE = "https://actionnetwork.org/api/v2";
// The kinds of action read, with the collection of what people did on each.
export const AN_ACTIONS: { path: string; key: string; items: string; itemsKey: string; kind: FormKind; type: string }[] = [
  { path: "forms", key: "osdi:forms", items: "submissions", itemsKey: "osdi:submissions", kind: "form", type: "form" },
  { path: "petitions", key: "osdi:petitions", items: "signatures", itemsKey: "osdi:signatures", kind: "petition", type: "petition" },
  { path: "advocacy_campaigns", key: "osdi:advocacy_campaigns", items: "outreaches", itemsKey: "osdi:outreaches", kind: "message", type: "letter" },
  { path: "surveys", key: "osdi:surveys", items: "responses", itemsKey: "osdi:responses", kind: "survey", type: "survey" },
];
// Requests one read makes at most, and the gap between them.
export const AN_MAX_REQUESTS = 60;
const GAP_MS = 200;
const MAX_ACTIONS_PER_KIND = 100;
const MAX_PAGES_PER_ACTION = 20;
const MAX_PEOPLE_PAGES = 40;

type Doc = Record<string, unknown>;

export class AnClient {
  requests = 0;
  constructor(
    private apiKey: string,
    private gapMs = GAP_MS
  ) {}

  get spent(): boolean {
    return this.requests >= AN_MAX_REQUESTS;
  }

  async get(path: string, params: Record<string, string> = {}): Promise<Doc> {
    if (this.spent) throw new PlatformError("other", 0);
    if (this.requests > 0 && this.gapMs) await new Promise((r) => setTimeout(r, this.gapMs));
    this.requests++;
    const u = new URL(`${BASE}/${path}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    let res: Response;
    try {
      res = await fetch(u, {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
        headers: { "OSDI-API-Token": this.apiKey, Accept: "application/hal+json, application/json" },
      });
    } catch {
      throw new PlatformError("other", 0);
    }
    const kind: PlatformErrorKind | null = res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "rate" : res.ok ? null : "other";
    if (kind) throw new PlatformError(kind, res.status);
    const body = await res.json().catch(() => null);
    return body && typeof body === "object" ? (body as Doc) : {};
  }
}

const embedded = (d: Doc, key: string): Doc[] => {
  const e = d._embedded as Record<string, unknown> | undefined;
  const list = e?.[key];
  return Array.isArray(list) ? (list.filter((x) => x && typeof x === "object") as Doc[]) : [];
};

// The Action Network ID of a resource (`action_network:<id>` in its identifiers).
export function anId(d: Doc): string | null {
  const ids = Array.isArray(d.identifiers) ? d.identifiers : [];
  for (const i of ids) if (typeof i === "string" && i.startsWith("action_network:")) return i.slice("action_network:".length).slice(0, 80) || null;
  return null;
}

const pages = (d: Doc) => (typeof d.total_pages === "number" ? d.total_pages : 1);
const text = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

// Checks the key: one page of one form.
export async function anCheck(apiKey: string): Promise<void> {
  await new AnClient(apiKey, 0).get("forms", { per_page: "1" });
}

// One submission (or signature, outreach, response) as a form submission.
export function anSubmission(item: Doc, action: { id: string; title: string | null; kind: FormKind; type: string }, newPeople: Map<string, string>, secret: Buffer | null): Submission | null {
  const id = anId(item);
  const when = typeof item.created_date === "string" ? Date.parse(item.created_date) : NaN;
  if (!id || Number.isNaN(when)) return null;
  const submittedAt = new Date(when).toISOString();
  const person = text(item["action_network:person_id"], 80);
  const ref = (item["action_network:referrer_data"] ?? {}) as Doc;
  return {
    externalId: `${action.type}:${id}`.slice(0, 200),
    submittedAt,
    kind: action.kind,
    formType: action.type,
    pageId: action.id.slice(0, 40),
    pageName: action.title,
    supporterKey: secret && person ? createHmac("sha256", secret).update(`donor-id:actionnetwork:${person}`).digest("hex").slice(0, 32) : null,
    newSupporter: !!person && newPeople.get(person) === submittedAt.slice(0, 10),
    appealCode: text(ref.source),
    utm: { source: null, medium: null, campaign: null, content: null, term: null },
  };
}

export type AnRead = { submissions: Submission[]; seen: number; truncated: boolean };

// The submissions created on or after `since` (YYYY-MM-DD).
export async function readActionNetwork(apiKey: string, since: string, secret: Buffer | null, client = new AnClient(apiKey)): Promise<AnRead> {
  const out: AnRead = { submissions: [], seen: 0, truncated: false };
  const filter = `created_date gt '${since}'`;
  // People created in the window, to tell new supporters (person ID to the day).
  const newPeople = new Map<string, string>();
  for (let page = 1; page <= MAX_PEOPLE_PAGES; page++) {
    const d = await client.get("people", { filter, per_page: "25", page: String(page) });
    for (const p of embedded(d, "osdi:people")) {
      const id = anId(p);
      if (id && typeof p.created_date === "string") newPeople.set(id, p.created_date.slice(0, 10));
    }
    if (page >= pages(d)) break;
    if (page === MAX_PEOPLE_PAGES) out.truncated = true;
  }
  for (const a of AN_ACTIONS) {
    // The actions, most recently changed first.
    const actions: { id: string; title: string | null; modified: string }[] = [];
    for (let page = 1; page <= Math.ceil(MAX_ACTIONS_PER_KIND / 25) && !client.spent; page++) {
      const d = await client.get(a.path, { per_page: "25", page: String(page) });
      for (const x of embedded(d, a.key)) {
        const id = anId(x);
        if (id) actions.push({ id, title: text(x.title) ?? text(x.name), modified: typeof x.modified_date === "string" ? x.modified_date : "" });
      }
      if (page >= pages(d)) break;
    }
    actions.sort((x, y) => y.modified.localeCompare(x.modified));
    for (const action of actions) {
      for (let page = 1; page <= MAX_PAGES_PER_ACTION; page++) {
        if (client.spent) {
          out.truncated = true;
          return out;
        }
        const d = await client.get(`${a.path}/${action.id}/${a.items}`, { filter, per_page: "25", page: String(page) });
        for (const item of embedded(d, a.itemsKey)) {
          out.seen++;
          const s = anSubmission(item, { ...action, kind: a.kind, type: a.type }, newPeople, secret);
          if (s) out.submissions.push(s);
        }
        if (page >= pages(d)) break;
      }
    }
  }
  return out;
}
