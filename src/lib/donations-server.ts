// Donations, server side: the donor code (HMAC, node:crypto), Givebutter's
// transactions and imported CSV rows as donations. Pure, unit-tested.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { readDate, dateOrder } from "@/lib/bulk-import";
import { currencyOf, readAmount, readUtm, text, yes, type Donation, type ImportRow } from "@/lib/donations";

// ---------- The donor code ----------

// A one-way code of the donor's email (HMAC-SHA256 keyed with DONATIONS_KEY,
// 32 hex characters): the same email always gives the same code, and the code
// can't be turned back into the email. Null without an email or a key.
export function donorKey(email: unknown, key: Buffer | null): string | null {
  if (!key || typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(e) || e.length > 320) return null;
  return createHmac("sha256", key).update(`donor:${e}`).digest("hex").slice(0, 32);
}

// ---------- Givebutter ----------

// One Givebutter transaction (field names as Givebutter's API documents them,
// with the alternatives seen in its exports and older responses). Only
// succeeded, not refunded donations; the amount donated (not fees or tips).
export function parseGivebutter(raw: unknown, key: Buffer | null): Donation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = text(r.id, 200);
  if (!id) return null;
  if (r.refunded_at || (typeof r.status === "string" && !/^(succeeded|completed|paid|authorized)$/i.test(r.status))) return null;
  const when = [r.captured_at, r.transacted_at, r.created_at].find((v) => typeof v === "string" && !Number.isNaN(Date.parse(v as string))) as string | undefined;
  const amount = readAmount(r.donated ?? r.amount);
  if (!when || amount === null) return null;
  const contact = r.contact && typeof r.contact === "object" ? (r.contact as Record<string, unknown>) : null;
  const email = r.email ?? contact?.email ?? (Array.isArray(contact?.emails) ? (contact!.emails as Record<string, unknown>[])[0]?.value : null);
  return {
    externalId: id,
    donatedAt: new Date(Date.parse(when)).toISOString(),
    amount,
    currency: currencyOf(r.currency),
    recurring: Boolean(r.plan_id) || yes(r.recurring),
    donorKey: donorKey(email, key),
    campaign: text(r.campaign_title ?? r.campaign_code ?? r.campaign_name),
    utm: readUtm(r.utm_parameters),
  };
}

// An imported row as a donation; null (with why) when it can't be one. A row
// without an ID gets one from its date, amount and donor, so importing the
// same file twice doesn't count it twice.
export function importedDonation(r: ImportRow, key: Buffer | null, order: "mdy" | "dmy" = "mdy"): Donation | { error: string } {
  const amount = readAmount(r.amount);
  if (amount === null) return { error: "no amount" };
  const day = r.date ? (readDate(r.date, order) ?? (Number.isNaN(Date.parse(r.date)) ? null : new Date(Date.parse(r.date)).toISOString().slice(0, 10))) : null;
  if (!day) return { error: "no date" };
  const donor = donorKey(r.email, key);
  const fromUrl = readUtm(r.url ?? "");
  const utm = {
    source: text(r.utm_source) ?? fromUrl.source,
    medium: text(r.utm_medium) ?? fromUrl.medium,
    campaign: text(r.utm_campaign) ?? fromUrl.campaign,
    content: text(r.utm_content) ?? fromUrl.content,
    term: text(r.utm_term) ?? fromUrl.term,
  };
  const id = text(r.id, 200) ?? `${day}|${amount.toFixed(2)}|${donor ?? ""}|${utm.campaign ?? ""}`;
  return {
    externalId: id,
    donatedAt: `${day}T12:00:00.000Z`,
    amount,
    currency: currencyOf(r.currency),
    recurring: yes(r.recurring) || /month|week|year|quarter/i.test(r.recurring ?? ""),
    donorKey: donor,
    campaign: text(r.campaign),
    utm,
  };
}

// Day-first or month-first, from the date column's values.
export function importDateOrder(rows: ImportRow[]): "mdy" | "dmy" {
  const o = dateOrder(rows.map((r) => r.date ?? "").filter(Boolean));
  return o === "dmy" ? "dmy" : "mdy";
}


// ---------- Key request links ----------

// A link's token: 32 random bytes in base64url (43 characters). Only its
// SHA-256 hash is stored, so the link can't be read back from the database.
export const KEY_LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const KEY_LINK_DAYS = 7;

export function newKeyLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

export function keyLinkHash(token: string): string {
  return createHash("sha256").update(`donation-key-link:${token}`).digest("hex");
}

export type KeyLinkState = "active" | "used" | "cancelled" | "expired";

export function keyLinkState(link: { expiresAt: string; usedAt: string | null; revokedAt: string | null }, now = new Date()): KeyLinkState {
  if (link.usedAt) return "used";
  if (link.revokedAt) return "cancelled";
  return Date.parse(link.expiresAt) > now.getTime() ? "active" : "expired";
}
