// Engaging Networks' Bulk Export API, read-only: a client's form submissions
// with its private token (a query parameter, as the API documents), from the
// server only. One GET per window of whole days (US/Eastern), standardcsv
// format, only the form types read here (`configTypes`). Data for a day is
// staged by 3am Eastern the next day, and the service reaches back 31 days.
// Its error text isn't kept. Names, emails and addresses in the file are
// dropped as it's read: only a supporter code is kept.
import { createHmac } from "node:crypto";
import { addDays, todayIn } from "@/lib/dates";
import { parseDelimited } from "@/lib/bulk-import";
import { PlatformError, type PlatformErrorKind } from "@/lib/donation-api";
import { donorKey } from "@/lib/donations-server";
import type { FormKind, Submission } from "@/lib/form-submissions";

export const EN_REGIONS = { us: "https://us.engagingnetworks.app", us2: "https://us2.engagingnetworks.app", ca: "https://ca.engagingnetworks.app" } as const;
export type EnRegion = keyof typeof EN_REGIONS;
export const isEnRegion = (v: unknown): v is EnRegion => typeof v === "string" && v in EN_REGIONS;

// Engaging Networks' form codes read here, and the shared kind each one is.
export const EN_FORM_TYPES: Record<string, FormKind> = {
  PET: "petition",
  ETT: "message",
  TWT: "message",
  CTT: "call",
  SVY: "survey",
  EMS: "signup",
  DCF: "form",
  ECF: "ecard",
};

export const EN_ZONE = "America/New_York";
// The furthest back the service reaches, and the days in one request (only
// the form types are asked for, which keeps the file small).
export const EN_MAX_DAYS = 31;
const WINDOW_DAYS = 31;
const MAX_BYTES = 40_000_000;

const mdy = (day: string) => `${day.slice(5, 7)}${day.slice(8, 10)}${day.slice(0, 4)}`;

// The service's day ends at midnight Eastern; yesterday there is the last full one.
export const enYesterday = (now = new Date()) => addDays(todayIn(EN_ZONE, now), -1);

// An Eastern wall-clock time as an ISO timestamp (UTC).
export function easternToIso(day: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const t = /^\d{2}:\d{2}(:\d{2})?$/.test(time) ? (time.length === 5 ? `${time}:00` : time) : "12:00:00";
  const guess = Date.parse(`${day}T${t}Z`);
  if (Number.isNaN(guess)) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: EN_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(guess))
      .map((p) => [p.type, p.value])
  );
  const asIfUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return new Date(guess - (asIfUtc - guess)).toISOString();
}

// The delimiter the header line uses most (comma unless the account changed it).
function delimiterOf(text: string): string {
  const nl = text.indexOf("\n");
  const head = nl < 0 ? text : text.slice(0, nl);
  let best = ",";
  let most = 0;
  for (const d of [",", "\t", "|", ";"]) {
    const n = head.split(d).length - 1;
    if (n > most) {
      best = d;
      most = n;
    }
  }
  return best;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");
const cut = (v: string | undefined, max = 300) => {
  const s = (v ?? "").trim();
  return s ? s.slice(0, max) : null;
};

export type EnRead = { submissions: Submission[]; seen: number; withUtm: number; utmColumns: boolean; truncated: boolean };

// The submissions in an export file. A row's ID is its supporter, page, form
// code and time, so reading the same days again updates rather than adds.
export function parseEnExport(text: string, secret: Buffer | null): { submissions: Submission[]; seen: number; utmColumns: boolean } {
  const rows = parseDelimited(text.replace(/^\uFEFF/, ""), delimiterOf(text));
  if (!rows.length) return { submissions: [], seen: 0, utmColumns: false };
  const header = rows[0].cells.map(norm);
  const col = (name: string) => header.indexOf(norm(name));
  const c = {
    supporterId: col("Supporter ID"),
    email: col("Supporter Email"),
    created: col("Date Created"),
    pageId: col("Campaign Number"),
    type: col("Campaign Type"),
    page: col("Campaign ID"),
    date: col("Campaign Date"),
    time: col("Campaign Time"),
    appeal: col("Campaign Data 35"),
    utm: [1, 2, 3, 4, 5].map((n) => col(`External Reference ${n}`)),
  };
  const out: Submission[] = [];
  let seen = 0;
  for (const r of rows.slice(1)) {
    seen++;
    const at = (i: number) => (i >= 0 ? r.cells[i] : undefined);
    const type = (at(c.type) ?? "").trim().toUpperCase();
    const kind = EN_FORM_TYPES[type];
    if (!kind) continue;
    const day = (at(c.date) ?? "").trim().slice(0, 10);
    const time = (at(c.time) ?? "").trim();
    const submittedAt = easternToIso(day, time);
    if (!submittedAt) continue;
    const supporterId = cut(at(c.supporterId), 40);
    const pageId = cut(at(c.pageId), 40);
    const email = at(c.email);
    const [source, medium, campaign, content, term] = c.utm.map((i) => cut(at(i)));
    out.push({
      externalId: `${supporterId ?? "0"}|${pageId ?? "0"}|${type}|${day} ${time}`.slice(0, 200),
      submittedAt,
      kind,
      formType: type,
      pageId,
      pageName: cut(at(c.page)),
      supporterKey: donorKey(email, secret) ?? (secret && supporterId && supporterId !== "0" ? createHmac("sha256", secret).update(`donor-id:engagingnetworks:${supporterId}`).digest("hex").slice(0, 32) : null),
      newSupporter: (at(c.created) ?? "").trim().slice(0, 10) === day,
      appealCode: cut(at(c.appeal)),
      utm: { source, medium, campaign, content, term },
    });
  }
  return { submissions: out, seen, utmColumns: c.utm.some((i) => i >= 0) };
}

async function exportDays(region: EnRegion, token: string, from: string, to: string, types: string[]): Promise<string> {
  const u = new URL(`${EN_REGIONS[region]}/ea-dataservice/export.service`);
  u.searchParams.set("token", token);
  u.searchParams.set("startDate", mdy(from));
  u.searchParams.set("endDate", mdy(to));
  u.searchParams.set("type", "standardcsv");
  u.searchParams.set("configTypes", types.join(","));
  // The token is in the address: a network error's text is never passed on.
  let res: Response;
  try {
    res = await fetch(u, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(40_000), headers: { Accept: "text/csv" } });
  } catch {
    throw new PlatformError("other", 0);
  }
  const kind: PlatformErrorKind | null = res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "rate" : res.ok ? null : "other";
  if (kind) throw new PlatformError(kind, res.status);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) throw new PlatformError("other", 413);
  const text = await res.text().catch(() => {
    throw new PlatformError("other", 0);
  });
  if (text.length > MAX_BYTES) throw new PlatformError("other", 413);
  // Errors come back as a 200 with a line of text.
  const head = text.slice(0, 300).trim();
  if (/^ERROR/i.test(head) || /text\/html/i.test(res.headers.get("content-type") ?? "")) {
    throw new PlatformError(/token/i.test(head) ? "auth" : "other", /token/i.test(head) ? 401 : 400);
  }
  return text;
}

// Which of Engaging Networks' data centres holds the account: the first
// that accepts the token for a one-day read.
export async function findEnRegion(token: string): Promise<EnRegion> {
  const day = enYesterday();
  for (const region of Object.keys(EN_REGIONS) as EnRegion[]) {
    try {
      await exportDays(region, token, day, day, ["PET"]);
      return region;
    } catch (e) {
      if (!(e instanceof PlatformError) || e.kind !== "auth") throw e;
    }
  }
  throw new PlatformError("auth", 401);
}

// The submissions from `since` (YYYY-MM-DD, at most 31 days back) through
// yesterday Eastern, in one request.
export async function readEngagingNetworks(region: EnRegion, token: string, since: string, secret: Buffer | null, maxWindows = 2): Promise<EnRead> {
  const last = enYesterday();
  const earliest = addDays(last, -(EN_MAX_DAYS - 1));
  const out: EnRead = { submissions: [], seen: 0, withUtm: 0, utmColumns: false, truncated: false };
  let from = since > earliest ? since : earliest;
  for (let n = 0; from <= last; n++) {
    if (n >= maxWindows) {
      out.truncated = true;
      break;
    }
    const to = addDays(from, WINDOW_DAYS - 1) < last ? addDays(from, WINDOW_DAYS - 1) : last;
    const parsed = parseEnExport(await exportDays(region, token, from, to, Object.keys(EN_FORM_TYPES)), secret);
    out.seen += parsed.seen;
    out.utmColumns ||= parsed.utmColumns;
    for (const s of parsed.submissions) {
      if (s.utm.campaign || s.utm.source) out.withUtm++;
      out.submissions.push(s);
    }
    from = addDays(to, 1);
  }
  return out;
}
