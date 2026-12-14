// Import for the Bulk Builder's projects: tagged links pasted one per line,
// rows copied from a spreadsheet with their header row, or a CSV / TSV file
// (the app's own exports read back). Each link is split back into its website
// URL and UTM fields; columns, when there are any, win over the link's values,
// and a date and a live post link come along. Pure, unit-tested.
import { rowContent, rowLink, withOptionValues } from "@/lib/bulk-rows";
import { checkPostUrl } from "@/lib/content";
import { isIsoDate } from "@/lib/dates";
import { MAX_SAVE_CHARS, saveSize } from "@/lib/storage-merge";
import { buildUtmUrl, isValidHttpUrl, trimLinkEnd } from "@/lib/utm";
import type { BulkRow, UtmOptions } from "@/lib/types";

// New rows added at a time. Importing the same file again adds the next ones,
// as the rows already added are skipped.
export const MAX_IMPORT_ROWS = 500;
// The most text read at once (a paste or a file).
export const MAX_IMPORT_CHARS = 2_000_000;
// The longest line or row read: far more than a row of links needs, so a
// pasted or crafted line that long is listed as a problem instead of read.
export const MAX_LINE_CHARS = 10_000;
// The longest link a row may make.
const MAX_LINK = 2_000;

const UTM_KEYS = ["source", "medium", "campaign", "content"] as const;
type UtmKey = (typeof UTM_KEYS)[number];
type Fields = { baseUrl: string } & Record<UtmKey, string>;

const REQUIRED = ["source", "medium", "campaign"] as const;
const LABEL: Record<(typeof REQUIRED)[number], string> = {
  source: "UTM Source",
  medium: "UTM Medium",
  campaign: "UTM Campaign",
};

// A row read from the import, before it's checked against the project.
export type ImportRow = {
  // Where it is in what was pasted or chosen (1 is the first line).
  line: number;
  baseUrl: string;
  source: string;
  medium: string;
  campaign: string;
  content: string;
  // The link the row makes (buildUtmUrl).
  link: string;
  // From its columns: the date (YYYY-MM-DD) and the live post's link.
  date: string | null;
  postUrl: string | null;
};

// A line and what's wrong with it, or what was left out of its row.
export type ImportNote = { line: number; text: string; reason: string };

export type ImportRead = {
  rows: ImportRow[];
  // Lines that can't be imported, and why.
  problems: ImportNote[];
  // Rows imported without something their line had (a date that can't be
  // read, a post link that isn't a link).
  warnings: ImportNote[];
  // About the whole import: columns not read, dates read day first.
  info: string[];
  // Nothing can be read (too much, not text, no link column).
  error: string | null;
};

const short = (s: string) => (s.length > 120 ? `${s.slice(0, 119)}…` : s);

function list(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// ---------------------------------------------------------------------------
// Links

// A query string's name or value as browsers and GA4 read it ("+" is a
// space); a broken %-escape stays as written.
function decodeParam(s: string): string {
  const spaced = s.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

export type LinkRead = { ok: true; fields: Fields } | { ok: false; reason: string };

// A tagged link split back into what made it: the website URL, keeping its
// other parameters and #fragment, and its utm_source, utm_medium,
// utm_campaign and utm_content (names in any case; the first value when one
// is there twice, and every copy comes out of the website URL).
export function splitTaggedLink(value: string): LinkRead {
  const link = value.trim();
  if (!link) return { ok: false, reason: "No link." };
  if (!/^https?:\/\//i.test(link)) return { ok: false, reason: "Not a link: it has to start with http:// or https://." };
  if (/\s/.test(link)) return { ok: false, reason: "Remove the spaces from the link." };
  if (link.length > MAX_LINK) return { ok: false, reason: "The link is longer than 2,000 characters." };
  if (!isValidHttpUrl(link)) return { ok: false, reason: "Not a valid link." };
  const fields: Fields = { baseUrl: link, source: "", medium: "", campaign: "", content: "" };
  const hash = link.indexOf("#");
  const fragment = hash < 0 ? "" : link.slice(hash);
  const beforeFragment = hash < 0 ? link : link.slice(0, hash);
  const q = beforeFragment.indexOf("?");
  if (q < 0) return { ok: true, fields };
  const kept: string[] = [];
  for (const param of beforeFragment.slice(q + 1).split("&")) {
    if (!param) continue;
    const eq = param.indexOf("=");
    const name = decodeParam(eq < 0 ? param : param.slice(0, eq)).trim().toLowerCase();
    const key = UTM_KEYS.find((k) => name === `utm_${k}`);
    if (!key) {
      kept.push(param);
      continue;
    }
    if (!fields[key]) fields[key] = decodeParam(eq < 0 ? "" : param.slice(eq + 1)).trim();
  }
  fields.baseUrl = beforeFragment.slice(0, q) + (kept.length ? `?${kept.join("&")}` : "") + fragment;
  return { ok: true, fields };
}

// The link on a line pasted on its own: the whole line, else the first link
// in it ("1. https://...", a link with a note after it).
function linkInLine(line: string): string {
  let s = line.trim();
  if (s.length > 1 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1).replace(/""/g, '"').trim();
  if (!/\s/.test(s) && isValidHttpUrl(s)) return s;
  const found = /https?:\/\/[^\s"'<>]+/i.exec(s);
  return found ? trimLinkEnd(found[0]) : s;
}

// ---------------------------------------------------------------------------
// Dates

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function monthNumber(word: string): number {
  const w = word.toLowerCase().replace(/\.$/, "");
  return w.length < 3 ? 0 : MONTHS.findIndex((m) => m.startsWith(w)) + 1;
}

function isoDay(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2099) return null;
  const s = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isIsoDate(s) ? s : null;
}

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

// Numeric dates with the day or the month first (31/12/2026, 12/31/2026).
export type DateOrder = "mdy" | "dmy";

// A date as spreadsheets and people write it: 2026-12-01 (a time after it is
// left out), 2026/12/01, 12/1/2026 or 12/1/26 (day first with "dmy", and
// always with dots: 1.12.2026), Dec 1, 2026, Tuesday, December 1, 2026,
// 1 Dec 2026 or 1-Dec-26. Null when it isn't one, or is before 2000.
export function readDate(value: string, order: DateOrder = "mdy"): string | null {
  const s = value
    .trim()
    .replace(/^'/, "")
    .replace(/^[a-z]+,?\s+(?=[a-z]+\.?\s+\d)/i, "");
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return isoDay(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?:[T\s,].*)?$/.exec(s);
  if (m) {
    const [a, b, year] = [+m[1], +m[3], fullYear(m[4])];
    return order === "dmy" || m[2] === "." ? isoDay(year, b, a) : isoDay(year, a, b);
  }
  m = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:[\s,].*)?$/i.exec(s);
  if (m) return isoDay(+m[3], monthNumber(m[1]), +m[2]);
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]+)\.?,?[\s-]+(\d{4}|\d{2})(?:[\s,].*)?$/i.exec(s);
  if (m) return isoDay(fullYear(m[3]), monthNumber(m[2]), +m[1]);
  return null;
}

// Day first when a date in the column can only be read that way (31/12/2026)
// and none can only be read month first.
export function dateOrder(values: string[]): DateOrder {
  let dayFirst = false;
  for (const v of values) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d/.exec(v.trim());
    if (!m) continue;
    const [a, b] = [+m[1], +m[2]];
    if (b > 12 && a <= 12) return "mdy";
    if (a > 12 && b <= 12) dayFirst = true;
  }
  return dayFirst ? "dmy" : "mdy";
}

// ---------------------------------------------------------------------------
// Tables

export type TableRow = { line: number; cells: string[] };

// The rows of CSV or tab-separated text: quoted cells may hold the delimiter,
// line breaks and "" for a quote. Each row keeps the line it starts on; empty
// rows are left out.
export function parseDelimited(text: string, delimiter: string): TableRow[] {
  const out: TableRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) out.push({ line: start, cells });
    cells = [];
    cell = "";
    quoted = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && !quoted && !cell.trim()) {
      inQuotes = true;
      quoted = true;
      cell = "";
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
      quoted = false;
    } else if (ch === "\n") {
      endRow();
      line++;
      start = line;
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell || cells.length) endRow();
  return out;
}

type Column = "link" | "baseUrl" | UtmKey | "date" | "postUrl" | "from";

// Header names, lowercase without spaces or punctuation, so "UTM Source",
// "utm_source" and "Source" all name the source; a plural reads too. "from" is
// the Social posts export's note of where each row came from, not read.
const COLUMN_NAMES: Record<Column, string[]> = {
  link: ["link", "url", "generatedurl", "generatedlink", "taggedlink", "taggedurl", "utmlink", "utmurl", "fullurl", "fulllink", "trackingurl", "trackinglink", "finalurl"],
  baseUrl: ["baseurl", "websiteurl", "website", "landingpage", "landingpageurl", "destinationurl", "destination", "pageurl"],
  source: ["source", "utmsource"],
  medium: ["medium", "utmmedium"],
  campaign: ["campaign", "utmcampaign", "campaignname"],
  content: ["content", "utmcontent"],
  date: ["posted", "posteddate", "postedat", "postedon", "dateposted", "date", "postdate", "built", "builtat", "builton", "datebuilt", "created", "createdat", "createdon", "datecreated"],
  postUrl: ["posturl", "postlink", "livepost", "livepostlink", "liveposturl"],
  from: ["from"],
};

const COLUMN_OF = new Map<string, Column>(
  (Object.entries(COLUMN_NAMES) as [Column, string[]][]).flatMap(([column, names]) => names.map((n) => [n, column] as const))
);

const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

function columnOf(name: string): Column | null {
  const n = nameKey(name);
  return COLUMN_OF.get(n) ?? (n.endsWith("s") ? COLUMN_OF.get(n.slice(0, -1)) : undefined) ?? null;
}

// A plain "URL" or "Link" column is the link, unless another column says it
// has the tagged links ("Tagged URL", "Generated URL"): then it's the website.
const PLAIN_LINK = new Set(["url", "urls", "link", "links"]);

// A header row's columns: it names at least one we know and holds no links.
// The first column of each kind counts.
function headerColumns(cells: string[]): Map<Column, number> | null {
  if (cells.some((c) => /^\s*https?:\/\//i.test(c))) return null;
  const columns = new Map<Column, number>();
  const plain: number[] = [];
  cells.forEach((cell, i) => {
    const column = columnOf(cell);
    if (column === "link" && PLAIN_LINK.has(nameKey(cell))) plain.push(i);
    else if (column && !columns.has(column)) columns.set(column, i);
  });
  for (const i of plain) {
    if (!columns.has("link")) columns.set("link", i);
    else if (!columns.has("baseUrl")) columns.set("baseUrl", i);
  }
  return columns.size ? columns : null;
}

// A cell as written: the app's CSV export puts ' before a cell starting with
// = + - @ or a tab, so spreadsheets don't take it for a formula.
const cellText = (s: string) => s.trim().replace(/^'(?=[=+\-@\s])/, "").trim();

// ---------------------------------------------------------------------------
// Reading

type Extras = { date?: string; dateOrder?: DateOrder; postUrl?: string; today: string };

function addRow(out: ImportRead, line: number, text: string, fields: Fields, fromLinkOnly: boolean, extras: Extras) {
  const problem = (reason: string) => out.problems.push({ line, text: short(text), reason });
  const missing = REQUIRED.filter((k) => !fields[k]);
  if (missing.length) {
    problem(
      fromLinkOnly && missing.length === REQUIRED.length
        ? "The link has no UTM tags (utm_source, utm_medium and utm_campaign)."
        : `Missing ${list(missing.map((k) => LABEL[k]))}.`
    );
    return;
  }
  const built = buildUtmUrl(fields);
  if (!built.ok || built.url.length > MAX_LINK) {
    problem(built.ok ? "The link would be longer than 2,000 characters." : built.error);
    return;
  }
  let date: string | null = null;
  if (extras.date) {
    const day = readDate(extras.date, extras.dateOrder);
    const note = (reason: string) => out.warnings.push({ line, text: short(text), reason });
    if (!day) note(`Couldn't read the date "${short(extras.date)}", so it's left out.`);
    else if (day > extras.today) note(`The date ${day} is after today, so it's left out.`);
    else date = day;
  }
  let postUrl: string | null = null;
  if (extras.postUrl) {
    const checked = checkPostUrl(extras.postUrl);
    if (checked.ok) postUrl = checked.url;
    else out.warnings.push({ line, text: short(text), reason: "The post link isn't a full link, so it's left out." });
  }
  out.rows.push({ line, ...fields, link: built.url, date, postUrl });
}

function addLinkRow(out: ImportRead, line: number, text: string, link: string, today: string) {
  const read = splitTaggedLink(link);
  if (!read.ok) out.problems.push({ line, text: short(text), reason: read.reason });
  else addRow(out, line, text, read.fields, true, { today });
}

const tooLong = (what: "line" | "row") => `This ${what} is longer than ${MAX_LINE_CHARS.toLocaleString("en-US")} characters, so it isn't read.`;

// A row longer than MAX_LINE_CHARS (a stray paste or a crafted file) is
// listed as a problem instead of read.
function rowTooLong(out: ImportRead, rec: TableRow): boolean {
  if (rec.cells.reduce((n, c) => n + c.length, 0) <= MAX_LINE_CHARS) return false;
  out.problems.push({ line: rec.line, text: short(rec.cells.map((c) => c.trim()).filter(Boolean).join(", ")), reason: tooLong("row") });
  return true;
}

// Links one per line, from `from` (an index into `lines`).
function readLines(out: ImportRead, lines: string[], from: number, today: string): ImportRead {
  for (let i = from; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    if (raw.length > MAX_LINE_CHARS) out.problems.push({ line: i + 1, text: short(raw), reason: tooLong("line") });
    else addLinkRow(out, i + 1, raw, linkInLine(raw), today);
  }
  return out;
}

// Spreadsheet rows copied without their header: the link is the first cell
// with UTM tags, else the first link.
function readTabRows(out: ImportRead, records: TableRow[], today: string): ImportRead {
  for (const rec of records) {
    if (rowTooLong(out, rec)) continue;
    const cells = rec.cells.map(cellText).filter(Boolean);
    const links = cells.filter((c) => /^https?:\/\//i.test(c));
    const link = links.find((c) => /[?&]utm_/i.test(c)) ?? links[0] ?? cells[0] ?? "";
    addLinkRow(out, rec.line, link || cells.join(" "), link, today);
  }
  return out;
}

function readTable(
  out: ImportRead,
  records: TableRow[],
  columns: Map<Column, number>,
  opts: { today: string; social: boolean }
): ImportRead {
  const [header, ...rows] = records;
  if (!columns.has("link") && !columns.has("baseUrl")) {
    out.error = 'There\'s no link column. Name the column with the tagged links "Link", or the one with the website addresses "Website URL".';
    return out;
  }
  const used = new Set(columns.values());
  const ignored = header.cells.map((c, i) => (used.has(i) ? "" : c.trim())).filter(Boolean);
  if (ignored.length) out.info.push(`Not read: the ${list(ignored.map((n) => `"${short(n)}"`))} column${ignored.length > 1 ? "s" : ""}.`);
  const postColumn = columns.get("postUrl");
  if (postColumn !== undefined && !opts.social) {
    out.info.push(`Post links are kept in Social posts only, so the "${header.cells[postColumn].trim()}" column isn't read here.`);
  }
  const get = (rec: TableRow, column: Column) => {
    const i = columns.get(column);
    return i === undefined ? "" : cellText(rec.cells[i] ?? "");
  };
  const order = columns.has("date") ? dateOrder(rows.map((r) => get(r, "date"))) : "mdy";
  if (order === "dmy") out.info.push("Dates are read day first (31/12/2026), as some can only be read that way.");
  for (const rec of rows) {
    if (rowTooLong(out, rec)) continue;
    const linkText = get(rec, "link");
    const baseText = get(rec, "baseUrl");
    const text = linkText || baseText || rec.cells.map(cellText).filter(Boolean).join(", ");
    const fromLink = linkText ? splitTaggedLink(linkText) : null;
    const fromBase = baseText ? splitTaggedLink(baseText) : null;
    const link = fromLink?.ok ? fromLink.fields : null;
    const base = fromBase?.ok ? fromBase.fields : null;
    const page = base ?? link;
    if (!page) {
      const reason = (fromLink && !fromLink.ok && fromLink.reason) || (fromBase && !fromBase.ok && fromBase.reason) || "No link or website URL.";
      out.problems.push({ line: rec.line, text: short(text), reason });
      continue;
    }
    // Columns first, then the link's tags, then any on the website URL.
    const pick = (k: UtmKey) => get(rec, k) || link?.[k] || base?.[k] || "";
    const fields: Fields = {
      baseUrl: page.baseUrl,
      source: pick("source"),
      medium: pick("medium"),
      campaign: pick("campaign"),
      content: pick("content"),
    };
    const tagColumns = REQUIRED.some((k) => columns.has(k));
    addRow(out, rec.line, text, fields, !tagColumns, {
      today: opts.today,
      date: get(rec, "date"),
      dateOrder: order,
      postUrl: opts.social ? get(rec, "postUrl") : "",
    });
  }
  return out;
}

// Reads pasted text or a file's text. A first row that names columns (Link or
// Website URL, UTM Source, UTM Medium, UTM Campaign, UTM Content, Posted, Post
// link, ...) makes it a table, split on tabs, commas or semicolons; without
// one, each line is a link (or, copied from a spreadsheet, a row whose first
// tagged link is read). Dates after `today` are left out; post links are read
// only for Social posts.
export function readImport(input: string, opts: { today: string; social: boolean }): ImportRead {
  const out: ImportRead = { rows: [], problems: [], warnings: [], info: [], error: null };
  if (input.length > MAX_IMPORT_CHARS) {
    out.error = `That's too much to read at once. Import up to ${MAX_IMPORT_ROWS} rows at a time.`;
    return out;
  }
  if (input.includes("\u0000")) {
    out.error = "That isn't a text file. Save the sheet as a CSV file and choose that.";
    return out;
  }
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return out;
  const tabs = lines[first].includes("\t");
  for (const delimiter of tabs ? ["\t"] : [",", ";"]) {
    const header = parseDelimited(lines[first], delimiter)[0];
    const columns = header ? headerColumns(header.cells) : null;
    if (!header || !columns) continue;
    // A single column under its name: a list of links (they may hold commas).
    if (header.cells.length === 1 && (columns.has("link") || columns.has("baseUrl"))) return readLines(out, lines, first + 1, opts.today);
    return readTable(out, parseDelimited(text, delimiter), columns, opts);
  }
  return tabs ? readTabRows(out, parseDelimited(text, "\t"), opts.today) : readLines(out, lines, first, opts.today);
}

// ---------------------------------------------------------------------------
// Adding to a project

export type ImportPlan = {
  // The new rows, up to MAX_IMPORT_ROWS.
  add: ImportRow[];
  // Skipped: the same link earlier in the import, a link the project has, or
  // (Social posts) one that's there from Content.
  repeated: ImportRow[];
  inProject: ImportRow[];
  fromContent: ImportRow[];
  // New rows past MAX_IMPORT_ROWS, left for the next import.
  overLimit: number;
};

// Every link a project's rows make (and the one each saved, where older rows
// differ).
function linksIn(rows: BulkRow[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    const link = rowLink(r);
    if (link) out.add(link);
    if (r.generatedUrl) out.add(r.generatedUrl);
  }
  return out;
}

// Which of the rows read are new to the project.
export function planImport(rows: ImportRow[], existing: BulkRow[], contentLinks: Iterable<string> = []): ImportPlan {
  const have = linksIn(existing);
  const fromContent = new Set(contentLinks);
  const seen = new Set<string>();
  const plan: ImportPlan = { add: [], repeated: [], inProject: [], fromContent: [], overLimit: 0 };
  for (const r of rows) {
    if (seen.has(r.link)) plan.repeated.push(r);
    else if (have.has(r.link)) plan.inProject.push(r);
    else if (fromContent.has(r.link)) plan.fromContent.push(r);
    else if (plan.add.length < MAX_IMPORT_ROWS) plan.add.push(r);
    else plan.overLimit++;
    seen.add(r.link);
  }
  return plan;
}

// An imported row as the project keeps it. Its date is the day the post went
// live in Social posts, else the day the link was built; a row without one has
// none (not the day of the import, which Ask AI would take for when they were
// all built).
export function importedRow(r: ImportRow, id: string, social: boolean): BulkRow {
  const row: BulkRow = {
    id,
    baseUrl: r.baseUrl,
    source: r.source,
    medium: r.medium,
    campaign: r.campaign,
    content: r.content,
    generatedUrl: r.link,
  };
  if (social) {
    if (r.date) row.postedAt = r.date;
    if (r.postUrl) row.postUrl = r.postUrl;
  } else if (r.date) {
    row.builtAt = `${r.date}T00:00:00.000Z`;
  }
  return row;
}

// A row with nothing in it (like the empty row a new project starts with).
export function isBlankRow(r: BulkRow): boolean {
  return ![r.baseUrl, r.source, r.medium, r.campaign, rowContent(r), r.postUrl].some((v) => typeof v === "string" && v.trim());
}

// The project's rows with the imported ones added at the end. Applied again to
// the team's latest copy when it saves, so a link someone added since is
// skipped, and the empty rows that were on screen (`blankIds`) give way if
// they're still empty and anything was added.
export function withImportedRows(rows: BulkRow[], added: BulkRow[], blankIds: Iterable<string> = []): BulkRow[] {
  const have = linksIn(rows);
  const ids = new Set(rows.map((r) => r.id));
  const fresh: BulkRow[] = [];
  for (const r of added) {
    if (ids.has(r.id) || have.has(r.generatedUrl)) continue;
    have.add(r.generatedUrl);
    fresh.push(r);
  }
  if (!fresh.length) return rows;
  const blank = new Set(blankIds);
  return [...rows.filter((r) => !(blank.has(r.id) && isBlankRow(r))), ...fresh];
}

// The rows skipped, in words for the preview: "3 already in this project and
// 1 repeated in this import" ("" when none are).
export function skippedText(plan: ImportPlan): string {
  const part = (n: number, text: string) => (n ? `${n} ${text}` : "");
  return list(
    [
      part(plan.inProject.length, "already in this project"),
      part(plan.fromContent.length, "already here from Content"),
      part(plan.repeated.length, "repeated in this import"),
    ].filter(Boolean)
  );
}

// UTM Options with the imported rows' sources, mediums and campaigns, so
// their dropdowns show them.
export function optionsAfterImport(prev: UtmOptions, rows: Pick<ImportRow, "source" | "medium" | "campaign">[]): UtmOptions {
  return rows.reduce((options, r) => withOptionValues(options, r), prev);
}

// What an import adds to UTM Options, in words: "2 sources, 1 medium and 5
// campaigns" ("" when nothing is new).
export function newOptionsText(before: UtmOptions, after: UtmOptions): string {
  const part = (key: keyof UtmOptions, one: string) => {
    const n = after[key].length - before[key].length;
    return n > 0 ? `${n} ${n === 1 ? one : key}` : "";
  };
  return list([part("sources", "source"), part("mediums", "medium"), part("campaigns", "campaign")].filter(Boolean));
}

// What an add that wouldn't fit says (a row, a project, a link from the UTM
// Builder or a shared project).
export const BULK_FULL = "This client's Bulk Builder is full. Delete rows you no longer need, then add more.";

// Null when the client's Bulk Builder data still saves to the account with
// the import, else about how many of the `adding` rows would fit.
export function saveRoom(before: unknown, after: unknown, adding: number): number | null {
  const size = saveSize(after);
  if (size <= MAX_SAVE_CHARS) return null;
  const now = saveSize(before);
  const perRow = Math.max(1, (size - now) / Math.max(1, adding));
  return Math.max(0, Math.min(adding - 1, Math.floor((MAX_SAVE_CHARS - now) / perRow)));
}
