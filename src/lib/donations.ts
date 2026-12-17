// Donations for nonprofit clients: reading CSV exports, the small readers the
// server's platform parsers share, and the Donations page's sums. Pure,
// unit-tested, and safe in the browser (the donor code and the platform
// parsers are in donations-server.ts).
import { addDays } from "@/lib/dates";
import { parseDelimited } from "@/lib/bulk-import";

// The donation platforms a client can connect (read-only, with an API key the
// client creates), and what each needs.
// Engaging Networks brings form submissions (petitions, sign-ups, ...), not
// donations: see lib/form-submissions.ts.
export const DONATION_PLATFORMS = ["givebutter", "donorbox", "bloomerang"] as const;
export const PLATFORMS = [...DONATION_PLATFORMS, "engagingnetworks", "everyaction", "actionnetwork"] as const;
export type Platform = (typeof PLATFORMS)[number];
export type DonationPlatform = (typeof DONATION_PLATFORMS)[number];
export const isPlatform = (v: unknown): v is Platform => typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);

export type DonationSource = DonationPlatform | "csv";

export type PlatformInfo = {
  name: string;
  // What it brings: donations, or form submissions.
  kind: "donations" | "forms";
  // Donorbox signs in with the organization's Donorbox login email as well,
  // EveryAction with the application name its API key was made for.
  needsLogin: boolean;
  // What the platform calls its key ("API key" unless set).
  keyLabel?: string;
  loginKind?: "email" | "name";
  loginLabel?: string;
  // Where the client creates the key.
  keySteps: string[];
  // Whether its donations carry the UTM fields of the link the donor came from.
  utms: boolean;
};

export const PLATFORM_INFO: Record<Platform, PlatformInfo> = {
  givebutter: {
    name: "Givebutter",
    kind: "donations",
    needsLogin: false,
    keySteps: ["Sign in to Givebutter.", "Go to Settings, then Integrations, then API.", "Create a new API key and copy it."],
    utms: true,
  },
  donorbox: {
    name: "Donorbox",
    kind: "donations",
    needsLogin: true,
    loginKind: "email",
    loginLabel: "The email you sign in to Donorbox with",
    keySteps: [
      "Sign in to Donorbox.",
      "Go to Account, then API & Zapier Integration (API access is a paid Donorbox add-on).",
      "Generate an API key and copy it. Donorbox shows it only once.",
    ],
    utms: true,
  },
  bloomerang: {
    name: "Bloomerang",
    kind: "donations",
    needsLogin: false,
    keySteps: ["Sign in to Bloomerang as an admin.", "Open your user settings (your name, then Settings), then API Key.", "Create a private API key and copy it."],
    utms: false,
  },
  engagingnetworks: {
    name: "Engaging Networks",
    kind: "forms",
    keyLabel: "private token",
    needsLogin: false,
    keySteps: [
      "Sign in to Engaging Networks as a Super Admin, in the admin dashboard.",
      "Open your name, then Account settings, then Tokens.",
      "Copy the private token (create one if there's none). Don't regenerate an existing one: anything using it would stop working.",
    ],
    utms: true,
  },
  everyaction: {
    name: "EveryAction",
    kind: "forms",
    needsLogin: true,
    loginKind: "name",
    loginLabel: "The application name the API key was made for",
    keySteps: [
      "Ask your EveryAction admin, or EveryAction support, for an API key for VizionIQ with access to Changed Entity Export (online forms).",
      "EveryAction gives an application name and an API key (it ends in |1). Copy both.",
    ],
    utms: true,
  },
  actionnetwork: {
    name: "Action Network",
    kind: "forms",
    needsLogin: false,
    keySteps: [
      "Sign in to Action Network.",
      "Open Start Organizing, then API & Sync (API keys are a partner feature: ask Action Network if the page is missing).",
      "Pick the group's list, generate an API key and copy it.",
    ],
    utms: false,
  },
};

// The shape of a platform's API key as pasted (letters, digits and a few
// separators), and of a Donorbox login email.
export const API_KEY_RE = /^[A-Za-z0-9|._-]{16,400}$/;
const LOGIN_RE = /^[^\s@:]+@[^\s@:]+$/;
export const isLogin = (v: string) => v.length <= 320 && LOGIN_RE.test(v) && v.slice(v.indexOf("@")).includes(".");

export type Credentials = { apiKey: string; login: string | null };

// What's wrong with pasted credentials, or null.
export function credentialsProblem(platform: Platform, c: { apiKey?: unknown; login?: unknown }): string | null {
  const info = PLATFORM_INFO[platform];
  const apiKey = typeof c.apiKey === "string" ? c.apiKey.trim() : "";
  if (!API_KEY_RE.test(apiKey)) return `That doesn't look like a ${info.name} API key. Copy the whole key and paste it again.`;
  if (info.needsLogin) {
    const login = typeof c.login === "string" ? c.login.trim() : "";
    if (info.loginKind === "name" ? !/^[A-Za-z0-9_.-]{1,100}$/.test(login) : !isLogin(login)) {
      return info.loginKind === "name" ? `Add the application name ${info.name} gave with the API key.` : `Add the email you sign in to ${info.name} with.`;
    }
  }
  return null;
}

export function cleanCredentials(platform: Platform, c: { apiKey?: unknown; login?: unknown }): Credentials {
  return {
    apiKey: typeof c.apiKey === "string" ? c.apiKey.trim() : "",
    login: PLATFORM_INFO[platform].needsLogin && typeof c.login === "string" ? c.login.trim() : null,
  };
}

// Stored as one encrypted string: the key, or the login and the key on two lines.
export const packCredentials = (c: Credentials) => (c.login ? `${c.login}\n${c.apiKey}` : c.apiKey);
export function unpackCredentials(stored: string): Credentials {
  const i = stored.indexOf("\n");
  return i < 0 ? { apiKey: stored, login: null } : { apiKey: stored.slice(i + 1), login: stored.slice(0, i) };
}

export type Donation = {
  externalId: string;
  donatedAt: string; // ISO timestamp
  amount: number;
  currency: string | null;
  recurring: boolean;
  donorKey: string | null;
  campaign: string | null;
  utm: { source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null };
};

// ---------- Small readers ----------

export const text = (v: unknown, max = 300): string | null => {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const t = String(v).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

// A money amount: "1,234.50", "$25", 25. Null when it isn't one.
export function readAmount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
  if (typeof v !== "string") return null;
  const t = v.replace(/[\s$€£,]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 ? Math.round(n * 100) / 100 : null;
}

export const currencyOf = (v: unknown): string | null => {
  const t = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(t) ? t : null;
};

export const yes = (v: unknown) => v === true || (typeof v === "string" && /^(yes|y|true|1|recurring|monthly|weekly|quarterly|annually|yearly)$/i.test(v.trim()));

// UTM fields from an object, a query string or a URL.
export function readUtm(v: unknown): Donation["utm"] {
  const out: Donation["utm"] = { source: null, medium: null, campaign: null, content: null, term: null };
  let params: URLSearchParams | null = null;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    params = new URLSearchParams();
    for (const k of ["source", "medium", "campaign", "content", "term"]) {
      const val = o[`utm_${k}`] ?? o[k];
      if (typeof val === "string") params.set(`utm_${k}`, val);
    }
  } else if (typeof v === "string" && v.trim()) {
    const s = v.trim();
    const q = s.includes("?") ? s.slice(s.indexOf("?") + 1) : s;
    try {
      params = new URLSearchParams(q.split("#")[0]);
    } catch {
      params = null;
    }
  }
  if (!params) return out;
  for (const k of ["source", "medium", "campaign", "content", "term"] as const) out[k] = text(params.get(`utm_${k}`));
  return out;
}

// ---------- CSV import ----------

export type CsvField = "id" | "date" | "amount" | "currency" | "recurring" | "email" | "campaign" | "utm_source" | "utm_medium" | "utm_campaign" | "utm_content" | "utm_term" | "url";

// Header names each field goes by in Givebutter, Donorbox and Bloomerang
// exports, and common ones (lowercased, spaces and punctuation dropped).
const HEADERS: Record<CsvField, string[]> = {
  id: ["transactionid", "id", "donationid", "transaction", "receiptnumber", "receiptid", "chargeid"],
  date: ["date", "donationdate", "transactiondate", "createdat", "captureddate", "donatedat", "giftdate"],
  amount: ["amount", "donationamount", "donated", "giftamount", "amountdonated", "total"],
  currency: ["currency", "donationcurrency"],
  recurring: ["recurring", "recurringdonation", "isrecurring", "frequency", "plan", "recurringplan"],
  email: ["email", "donoremail", "emailaddress", "contactemail"],
  campaign: ["campaign", "campaigntitle", "campaignname", "appeal", "form", "designation"],
  utm_source: ["utmsource", "source"],
  utm_medium: ["utmmedium", "medium"],
  utm_campaign: ["utmcampaign"],
  utm_content: ["utmcontent"],
  utm_term: ["utmterm"],
  url: ["url", "landingpage", "referrer", "referringurl", "pageurl", "donationpage"],
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

// Which column holds each field, from the header row (the first match wins).
export function guessColumns(header: string[]): Partial<Record<CsvField, number>> {
  const out: Partial<Record<CsvField, number>> = {};
  const names = header.map(norm);
  for (const field of Object.keys(HEADERS) as CsvField[]) {
    for (const alias of HEADERS[field]) {
      const i = names.indexOf(alias);
      if (i >= 0 && !Object.values(out).includes(i)) {
        out[field] = i;
        break;
      }
    }
  }
  return out;
}

export const MAX_IMPORT_ROWS = 20_000;

export type CsvRead = { header: string[]; rows: string[][]; error: string | null };

// The file's header and rows (comma, else tab, else semicolon separated).
export function readCsv(textIn: string): CsvRead {
  const firstLine = textIn.slice(0, textIn.indexOf("\n") >= 0 ? textIn.indexOf("\n") : textIn.length);
  const delimiter = [",", "\t", ";"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const table = parseDelimited(textIn.replace(/^\uFEFF/, ""), delimiter);
  if (table.length < 2) return { header: [], rows: [], error: "The file needs a header row and at least one donation." };
  if (table.length - 1 > MAX_IMPORT_ROWS) return { header: [], rows: [], error: `Import up to ${MAX_IMPORT_ROWS.toLocaleString("en-US")} donations at a time.` };
  return { header: table[0].cells.map((c) => c.trim()), rows: table.slice(1).map((r) => r.cells), error: null };
}

// What the browser sends for each row: the mapped cells, never the email
// itself (the server turns `email` into the donor code and drops it).
export type ImportRow = Partial<Record<CsvField, string>>;

export function rowsToImport(read: CsvRead, columns: Partial<Record<CsvField, number>>): ImportRow[] {
  return read.rows.map((cells) => {
    const r: ImportRow = {};
    for (const [field, i] of Object.entries(columns) as [CsvField, number][]) {
      const v = cells[i]?.trim();
      if (v) r[field] = v.slice(0, 2000);
    }
    return r;
  });
}

// ---------- The Donations page ----------

export type StoredDonation = {
  // Where it came from (a platform or csv); older cached reports lack it.
  source?: DonationSource;
  donated_at: string;
  amount: number | string;
  currency: string | null;
  recurring: boolean;
  donor_key: string | null;
  campaign: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
};

export type DonationTotals = { donations: number; raised: number; donors: number; firstTime: number; recurring: number };

export type CampaignRow = DonationTotals & { key: string; label: string; source: string | null; medium: string | null; tagged: boolean };

export type DonationSummary = {
  currency: string | null;
  totals: DonationTotals;
  previous: DonationTotals | null;
  daily: { date: string; donations: number; raised: number }[];
  campaigns: CampaignRow[];
  otherCurrencies: number;
};

const EMPTY = (): DonationTotals => ({ donations: 0, raised: 0, donors: 0, firstTime: 0, recurring: 0 });

// Sums for [start, end] (days in UTC) against the period before. A donor is
// first-time when their earliest donation in `firstSeen` (every donation the
// client has, by donor code) falls in the period. Totals keep to the currency
// most donations use; the rest are counted in otherCurrencies.
export function summarizeDonations(
  rows: StoredDonation[],
  o: { start: string; end: string; prevStart: string; prevEnd: string; firstSeen: Map<string, string> }
): DonationSummary {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.currency ?? "", (counts.get(r.currency ?? "") ?? 0) + 1);
  const currency = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
  let otherCurrencies = 0;
  const now = EMPTY();
  const before = EMPTY();
  const donorsNow = new Set<string>();
  const donorsBefore = new Set<string>();
  const firstNow = new Set<string>();
  const firstBefore = new Set<string>();
  const days = new Map<string, { date: string; donations: number; raised: number }>();
  for (let d = o.start; d <= o.end; d = addDays(d, 1)) days.set(d, { date: d, donations: 0, raised: 0 });
  const camps = new Map<string, CampaignRow & { donorSet: Set<string>; firstSet: Set<string> }>();
  const firstIn = (key: string | null, a: string, b: string) => {
    const f = key ? o.firstSeen.get(key) : undefined;
    return !!f && f >= a && f <= b;
  };
  for (const r of rows) {
    if ((r.currency ?? "") !== currency) {
      otherCurrencies++;
      continue;
    }
    const day = String(r.donated_at).slice(0, 10);
    const amount = Number(r.amount) || 0;
    if (day >= o.prevStart && day <= o.prevEnd) {
      before.donations++;
      before.raised += amount;
      if (r.recurring) before.recurring++;
      if (r.donor_key) {
        donorsBefore.add(r.donor_key);
        if (firstIn(r.donor_key, o.prevStart, o.prevEnd)) firstBefore.add(r.donor_key);
      }
    }
    if (day < o.start || day > o.end) continue;
    now.donations++;
    now.raised += amount;
    if (r.recurring) now.recurring++;
    const dd = days.get(day);
    if (dd) {
      dd.donations++;
      dd.raised += amount;
    }
    const first = firstIn(r.donor_key, o.start, o.end);
    if (r.donor_key) {
      donorsNow.add(r.donor_key);
      if (first) firstNow.add(r.donor_key);
    }
    const tagged = Boolean(r.utm_campaign);
    const label = r.utm_campaign || r.campaign || "Not from a tagged link";
    const key = `${tagged ? "u" : r.campaign ? "p" : "n"}:${label.toLowerCase()}`;
    let c = camps.get(key);
    if (!c) {
      c = { key, label, source: r.utm_source, medium: r.utm_medium, tagged, ...EMPTY(), donorSet: new Set(), firstSet: new Set() };
      camps.set(key, c);
    }
    c.donations++;
    c.raised += amount;
    if (r.recurring) c.recurring++;
    if (r.donor_key) {
      c.donorSet.add(r.donor_key);
      if (first) c.firstSet.add(r.donor_key);
    }
  }
  now.donors = donorsNow.size;
  now.firstTime = firstNow.size;
  before.donors = donorsBefore.size;
  before.firstTime = firstBefore.size;
  const round = (t: DonationTotals): DonationTotals => ({ ...t, raised: Math.round(t.raised * 100) / 100 });
  return {
    currency: currency || null,
    totals: round(now),
    previous: round(before),
    daily: [...days.values()].map((d) => ({ ...d, raised: Math.round(d.raised * 100) / 100 })),
    campaigns: [...camps.values()]
      .map(({ donorSet, firstSet, ...c }) => round({ ...c, donors: donorSet.size, firstTime: firstSet.size }) as CampaignRow)
      .sort((a, b) => b.raised - a.raised || a.label.localeCompare(b.label)),
    otherCurrencies,
  };
}
