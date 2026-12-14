// The text of a Word document (.docx), read in the browser so the file never
// leaves it: only the text is sent on (to Claude, to import a campaign plan).
// A .docx is a zip of XML parts; this reads the zip's directory, inflates
// word/document.xml (plus the styles and links it refers to) with the
// browser's DecompressionStream, and writes the paragraphs as plain text:
// headings with "#", list items with "- ", table rows as "| a | b |", line
// breaks as lines and links as "text (address)". Deleted tracked changes and
// field codes are left out. Sizes are capped, so a zip bomb stops early.

export type DocxErrorCode = "not_docx" | "too_big" | "unsupported";

export class DocxError extends Error {
  code: DocxErrorCode;
  constructor(code: DocxErrorCode, message: string) {
    super(message);
    this.name = "DocxError";
    this.code = code;
  }
}

export const DOCX_MAX_BYTES = 15 * 1024 * 1024;
const PART_MAX_BYTES = 25 * 1024 * 1024;
export const DOCX_TEXT_CHARS = 100_000;

const NOT_DOCX = "This isn't a Word document (.docx). Open it in Word or Google Docs and save or download it as .docx, or paste its text instead.";

type Entry = { method: number; compressed: number; size: number; offset: number };

function u16(b: Uint8Array, at: number): number {
  return b[at] | (b[at + 1] << 8);
}

function u32(b: Uint8Array, at: number): number {
  return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
}

// The zip's central directory: each file's name and where its data is.
function zipEntries(b: Uint8Array): Map<string, Entry> {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i -= 1) {
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new DocxError("not_docx", NOT_DOCX);
  const count = u16(b, eocd + 10);
  let at = u32(b, eocd + 16);
  const names = new TextDecoder();
  const entries = new Map<string, Entry>();
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > b.length || u32(b, at) !== 0x02014b50) throw new DocxError("not_docx", NOT_DOCX);
    const nameLength = u16(b, at + 28);
    const name = names.decode(b.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { method: u16(b, at + 10), compressed: u32(b, at + 20), size: u32(b, at + 24), offset: u32(b, at + 42) });
    at += 46 + nameLength + u16(b, at + 30) + u16(b, at + 32);
  }
  return entries;
}

async function inflateRaw(data: Uint8Array, max: number): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) {
        await reader.cancel().catch(() => {});
        throw new DocxError("too_big", "This document is too big to read.");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof DocxError) throw err;
    throw new DocxError("not_docx", NOT_DOCX);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

async function readPart(b: Uint8Array, entries: Map<string, Entry>, name: string): Promise<string | null> {
  const e = entries.get(name);
  if (!e) return null;
  if (e.compressed === 0xffffffff || e.size === 0xffffffff || e.offset === 0xffffffff) {
    throw new DocxError("unsupported", "This document is saved in a way the app can't read. Paste its text instead.");
  }
  if (e.size > PART_MAX_BYTES) throw new DocxError("too_big", "This document is too big to read.");
  const at = e.offset;
  if (at + 30 > b.length || u32(b, at) !== 0x04034b50) throw new DocxError("not_docx", NOT_DOCX);
  const start = at + 30 + u16(b, at + 26) + u16(b, at + 28);
  const data = b.subarray(start, start + e.compressed);
  if (data.length < e.compressed) throw new DocxError("not_docx", NOT_DOCX);
  let raw: Uint8Array;
  if (e.method === 0) raw = data;
  else if (e.method === 8) raw = await inflateRaw(data, PART_MAX_BYTES);
  else throw new DocxError("unsupported", "This document is saved in a way the app can't read. Paste its text instead.");
  return new TextDecoder().decode(raw);
}

export async function docxText(file: ArrayBuffer | Uint8Array): Promise<string> {
  const b = file instanceof Uint8Array ? file : new Uint8Array(file);
  if (b.length > DOCX_MAX_BYTES) throw new DocxError("too_big", "Choose a document under 15 MB.");
  const entries = zipEntries(b);
  const doc = await readPart(b, entries, "word/document.xml");
  if (doc === null) throw new DocxError("not_docx", NOT_DOCX);
  const [styles, rels] = await Promise.all([readPart(b, entries, "word/styles.xml"), readPart(b, entries, "word/_rels/document.xml.rels")]);
  return documentText(doc, { styles: styles ?? "", rels: rels ?? "" });
}

// ---------- WordprocessingML to text ----------

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&";
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    const code = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m ? decode(m[1]) : null;
}

// An XML part's tags ([, "/" when closing, name, attributes, "/" when empty])
// and the text between them ([, , , , , text]), in one pass. Attributes start
// with a space and stop at the next "<" or ">", so a "<" that never closes
// can't send the search back over the same text again and again (as
// /<name[^>]*?>/ did: crafted parts of 400,000 characters took up to 36
// seconds).
const xmlPieces = (xml: string) => xml.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s[^<>]*?)?)(\/?)>|([^<]+)/g);

// Style ids to heading levels ("Heading1", or a style named "heading 2").
function headingStyles(styles: string): Map<string, number> {
  const out = new Map<string, number>();
  let id: string | null = null;
  let name = "";
  for (const [, close, tag, attrs, selfClose] of xmlPieces(styles)) {
    if (tag === "w:name" && !close && id !== null && !name) name = attr(attrs, "w:val") ?? "";
    if (tag !== "w:style") continue;
    if (!close) {
      id = attr(attrs, "w:styleId");
      name = "";
      if (!selfClose) continue;
    }
    const level = id ? (headingLevel(name) ?? headingLevel(id)) : null;
    if (id && level) out.set(id, level);
    id = null;
  }
  return out;
}

function headingLevel(name: string): number | null {
  const s = name.toLowerCase().replace(/\s+/g, "");
  if (s === "title") return 1;
  if (s === "subtitle") return 2;
  const m = /^heading([1-6])$/.exec(s);
  return m ? Number(m[1]) : null;
}

function linkTargets(rels: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, close, tag, attrs] of xmlPieces(rels)) {
    if (tag !== "Relationship" || close) continue;
    const id = attr(attrs, "Id");
    const type = attr(attrs, "Type") ?? "";
    const target = attr(attrs, "Target");
    if (id && target && type.endsWith("/hyperlink")) out.set(id, target);
  }
  return out;
}

type Para = { text: string; heading: number | null; list: boolean };
type Table = { rows: string[][]; row: string[] | null; cell: string[] | null };

// Kept separate (and exported) so it can be tested without a zip.
export function documentText(xml: string, parts: { styles?: string; rels?: string } = {}): string {
  const headings = headingStyles(parts.styles ?? "");
  const links = linkTargets(parts.rels ?? "");
  const lines: string[] = [];
  const paras: Para[] = [];
  const tables: Table[] = [];
  const hyperlinks: { target: string | null; start: number }[] = [];
  let runs = 0;
  let inText = false;
  // Inside a part whose text isn't the document's (deleted or moved-away
  // tracked changes, the fallback copy of a text box).
  let skip = 0;

  const emit = (line: string) => {
    const table = tables[tables.length - 1];
    if (table?.cell) table.cell.push(line);
    else lines.push(line);
  };

  for (const [, close, name, attrs, selfClose, text] of xmlPieces(xml)) {
    if (text !== undefined) {
      if (inText && !skip && paras.length) paras[paras.length - 1].text += decode(text);
      continue;
    }
    const opening = !close;
    const empty = Boolean(selfClose);
    if (name === "w:del" || name === "w:moveFrom" || name === "mc:Fallback") {
      if (opening && !empty) skip += 1;
      else if (close) skip = Math.max(0, skip - 1);
      continue;
    }
    if (skip) continue;
    const para = paras[paras.length - 1];
    switch (name) {
      case "w:p":
        if (opening && !empty) paras.push({ text: "", heading: null, list: false });
        else if (opening && empty) emit("");
        else if (close) {
          const p = paras.pop();
          if (!p) break;
          // Line breaks inside a paragraph (Shift+Enter) stay lines.
          const t = p.text
            .split("\n")
            .map((l) => l.replace(/[ \u00a0]+/g, " ").trim())
            .filter(Boolean)
            .join("\n");
          if (!t) emit("");
          else emit(p.heading ? `${"#".repeat(p.heading)} ${t}` : p.list ? `- ${t}` : t);
        }
        break;
      case "w:pStyle": {
        const id = attr(attrs, "w:val");
        if (para && id) {
          para.heading = headings.get(id) ?? headingLevel(id);
          if (/^list/i.test(id)) para.list = true;
        }
        break;
      }
      case "w:numPr":
        if (para && opening) para.list = true;
        break;
      case "w:r":
        if (opening && !empty) runs += 1;
        else if (close) runs = Math.max(0, runs - 1);
        break;
      case "w:t":
        inText = opening && !empty;
        break;
      case "w:tab":
        if (para && runs > 0 && opening) para.text += "\t";
        break;
      case "w:br":
      case "w:cr":
        if (para && runs > 0 && opening) para.text += "\n";
        break;
      case "w:hyperlink":
        if (opening && !empty && para) {
          const id = attr(attrs, "r:id");
          hyperlinks.push({ target: id ? (links.get(id) ?? null) : null, start: para.text.length });
        } else if (close) {
          const h = hyperlinks.pop();
          if (h?.target && para && /^(https?:|mailto:)/i.test(h.target)) {
            const shown = para.text.slice(h.start).trim();
            const bare = h.target.replace(/^mailto:/i, "");
            if (!shown.includes(bare)) para.text += shown ? ` (${bare})` : bare;
          }
        }
        break;
      case "w:tbl":
        if (opening && !empty) tables.push({ rows: [], row: null, cell: null });
        else if (close) {
          const t = tables.pop();
          if (t) for (const row of t.rows) emit(`| ${row.join(" | ")} |`);
          emit("");
        }
        break;
      case "w:tr": {
        const t = tables[tables.length - 1];
        if (!t) break;
        if (opening && !empty) t.row = [];
        else if (close && t.row) {
          if (t.row.some((c) => c !== "")) t.rows.push(t.row);
          t.row = null;
        }
        break;
      }
      case "w:tc": {
        const t = tables[tables.length - 1];
        if (!t) break;
        if (opening && !empty) t.cell = [];
        else if (close && t.cell) {
          const text = t.cell.filter(Boolean).join(" ").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
          t.row?.push(text);
          t.cell = null;
        }
        break;
      }
    }
  }

  const out = lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return out.length > DOCX_TEXT_CHARS ? `${out.slice(0, DOCX_TEXT_CHARS)}\n[The rest of the document is left out.]` : out;
}
