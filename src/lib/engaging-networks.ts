// Engaging Networks' Bulk Export API, read-only: a client's form submissions
// with its private token (a query parameter, as the API documents), from the
// server only. One GET per window of whole days (US/Eastern), standardcsv
// format, only the form types read here (`configTypes`). Data for a day is
// staged by 3am Eastern the next day, and the service reaches back 31 days.
// Its error text isn't kept. Names, emails and addresses in the file are
// dropped as it's read: only a supporter code is kept.
import { createHmac } from "node:crypto";
import { addDays, todayIn } from "@/lib/dates";
import { PlatformError, type PlatformErrorKind } from "@/lib/donation-api";
import { donorKey } from "@/lib/donations-server";
import { EN_FORM_TYPES, readEnRows, type EnRow, type Submission } from "@/lib/form-submissions";

export const EN_REGIONS = { us: "https://us.engagingnetworks.app", us2: "https://us2.engagingnetworks.app", ca: "https://ca.engagingnetworks.app" } as const;
export type EnRegion = keyof typeof EN_REGIONS;
export const isEnRegion = (v: unknown): v is EnRegion => typeof v === "string" && v in EN_REGIONS;

export { EN_FORM_TYPES };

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

const cut = (v: string | undefined, max = 300) => {
  const s = (v ?? "").trim();
  return s ? s.slice(0, max) : null;
};

export type EnRead = { submissions: Submission[]; seen: number; withUtm: number; utmColumns: boolean; truncated: boolean };

// One form row as a submission (null without a usable date). Its ID is its
// supporter, page, code and time, so reading the same days again (from the
// API or an imported file) updates rather than adds.
export function enSubmission(r: EnRow, secret: Buffer | null): Submission | null {
  const type = r.type.trim().toUpperCase();
  const kind = EN_FORM_TYPES[type];
  if (!kind) return null;
  const day = r.date.trim().slice(0, 10);
  const time = r.time.trim();
  const submittedAt = easternToIso(day, time);
  if (!submittedAt) return null;
  const supporterId = cut(r.supporterId, 40);
  const pageId = cut(r.pageId, 40);
  const [source, medium, campaign, content, term] = [0, 1, 2, 3, 4].map((i) => cut(r.utm[i]));
  return {
    externalId: `${supporterId ?? "0"}|${pageId ?? "0"}|${type}|${day} ${time}`.slice(0, 200),
    submittedAt,
    kind,
    formType: type,
    pageId,
    pageName: cut(r.page),
    supporterKey:
      donorKey(r.email, secret) ??
      (secret && supporterId && supporterId !== "0" ? createHmac("sha256", secret).update(`donor-id:engagingnetworks:${supporterId}`).digest("hex").slice(0, 32) : null),
    newSupporter: r.created.trim().slice(0, 10) === day,
    appealCode: cut(r.appeal),
    utm: { source, medium, campaign, content, term },
  };
}

// The submissions in an export file.
export function parseEnExport(text: string, secret: Buffer | null): { submissions: Submission[]; seen: number; utmColumns: boolean } {
  const read = readEnRows(text);
  const submissions = read.rows.map((r) => enSubmission(r, secret)).filter((s): s is Submission => s !== null);
  return { submissions, seen: read.seen, utmColumns: read.utmColumns };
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
