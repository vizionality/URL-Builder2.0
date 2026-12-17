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

// ---------- Donorbox ----------

// One Donorbox donation (GET /api/v1/donations, field names from Donorbox's
// API docs): `refunded` when it was refunded in full, failed or cancelled (to
// take it out); a partial refund counts what's left.
export function parseDonorbox(raw: unknown, key: Buffer | null): { donation: Donation | null; refunded: string | null } {
  if (!raw || typeof raw !== "object") return { donation: null, refunded: null };
  const r = raw as Record<string, unknown>;
  const id = text(r.id, 200);
  if (!id) return { donation: null, refunded: null };
  const amount = readAmount(r.amount);
  const back = readAmount(r.amount_refunded) ?? 0;
  const dead = typeof r.status === "string" && /refund|fail|cancel|pending|declin|disput|void/i.test(r.status);
  if (dead || (amount !== null && amount > 0 && back >= amount)) return { donation: null, refunded: id };
  const when = typeof r.donation_date === "string" && !Number.isNaN(Date.parse(r.donation_date)) ? r.donation_date : null;
  if (!when || amount === null) return { donation: null, refunded: null };
  const donor = r.donor && typeof r.donor === "object" ? (r.donor as Record<string, unknown>) : null;
  const campaign = r.campaign && typeof r.campaign === "object" ? (r.campaign as Record<string, unknown>) : null;
  return {
    donation: {
      externalId: id,
      donatedAt: new Date(Date.parse(when)).toISOString(),
      amount: Math.round((amount - back) * 100) / 100,
      currency: currencyOf(r.currency),
      recurring: r.recurring === true || yes(r.recurring),
      donorKey: donorKey(donor?.email, key),
      campaign: text(campaign?.name),
      utm: readUtm(r),
    },
    refunded: null,
  };
}

// ---------- Bloomerang ----------

// A donor code from a platform's own donor ID, for platforms whose gifts don't
// carry the email (Bloomerang's carry its constituent's ID): one-way like the
// email code, but a donor matches only within that platform.
export function donorKeyFromId(platform: string, id: unknown, key: Buffer | null): string | null {
  const v = text(id, 100);
  if (!key || !v) return null;
  return createHmac("sha256", key).update(`donor-id:${platform}:${v}`).digest("hex").slice(0, 32);
}

export type BloomerangNames = { campaigns: Map<string, string>; appeals: Map<string, string>; funds: Map<string, string> };

const nameOf = (v: unknown, ids: Map<string, string>, idField: unknown): string | null => {
  if (v && typeof v === "object") {
    const n = text((v as Record<string, unknown>).Name);
    if (n) return n;
  }
  const id = text(idField, 50);
  return id ? (ids.get(id) ?? null) : null;
};

// One Bloomerang transaction (GET /v2/transactions; field names from
// third-party clients of its API): money received (donations, recurring and
// pledge payments), not refunded. Bloomerang has no UTM fields, so the
// campaign is its appeal, else its campaign, else its fund (by name, from the
// first designation that has one).
export function parseBloomerang(raw: unknown, key: Buffer | null, names: BloomerangNames): { donation: Donation | null; refunded: string | null } {
  if (!raw || typeof raw !== "object") return { donation: null, refunded: null };
  const r = raw as Record<string, unknown>;
  const id = text(r.Id, 200);
  if (!id) return { donation: null, refunded: null };
  if (r.IsRefunded === true || (typeof r.IsRefunded === "string" && /^yes$/i.test(r.IsRefunded))) return { donation: null, refunded: id };
  const designations = (Array.isArray(r.Designations) ? r.Designations : []).filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === "object");
  const money = designations.filter((d) => typeof d.Type !== "string" || /^(Donation|RecurringDonationPayment|PledgePayment)$/i.test(d.Type));
  if (designations.length && !money.length) return { donation: null, refunded: null };
  const day = typeof r.Date === "string" ? r.Date.slice(0, 10) : "";
  const amount = readAmount(r.Amount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || amount === null) return { donation: null, refunded: null };
  let campaign: string | null = null;
  for (const d of money) {
    campaign = nameOf(d.Appeal, names.appeals, d.AppealId) ?? nameOf(d.Campaign, names.campaigns, d.CampaignId) ?? nameOf(d.Fund, names.funds, d.FundId);
    if (campaign) break;
  }
  return {
    donation: {
      externalId: id,
      donatedAt: `${day}T12:00:00.000Z`,
      amount,
      currency: null,
      recurring: money.some((d) => typeof d.Type === "string" && /^RecurringDonationPayment$/i.test(d.Type)),
      donorKey: donorKeyFromId("bloomerang", r.AccountId, key),
      campaign,
      utm: { source: null, medium: null, campaign: null, content: null, term: null },
    },
    refunded: null,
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
