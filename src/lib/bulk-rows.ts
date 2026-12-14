import { buildUtmUrl } from "@/lib/utm";
import type { BulkRow, UtmOptions } from "@/lib/types";

// A Bulk Builder row as the browser keeps it, or as read back from the
// account's saved JSON, where any field may be missing.
type RowLike = {
  baseUrl?: unknown;
  source?: unknown;
  medium?: unknown;
  campaign?: unknown;
  content?: unknown;
  generatedUrl?: unknown;
};

const text = (v: unknown) => (typeof v === "string" ? v : "");

// The row's UTM Content. Rows saved before the Bulk Builder had the column
// store none, though some were added from the UTM Builder with one: their
// saved link gives it back when that link is exactly what the row's fields and
// that utm_content build, so a utm_content that came with the website URL
// itself is never taken for it.
export function rowContent(row: RowLike): string {
  if (typeof row.content === "string") return row.content;
  const link = text(row.generatedUrl);
  if (!link) return "";
  let found = "";
  try {
    const all = new URL(link).searchParams.getAll("utm_content");
    found = all[all.length - 1] ?? "";
  } catch {
    return "";
  }
  if (!found) return "";
  const rebuilt = buildUtmUrl({
    baseUrl: text(row.baseUrl),
    source: text(row.source),
    medium: text(row.medium),
    campaign: text(row.campaign),
    content: found,
  });
  return rebuilt.ok && rebuilt.url === link ? found : "";
}

// The row's link, or "" until its website URL, source, medium and campaign
// make a valid one.
export function rowLink(row: RowLike): string {
  const result = buildUtmUrl({
    baseUrl: text(row.baseUrl),
    source: text(row.source),
    medium: text(row.medium),
    campaign: text(row.campaign),
    content: rowContent(row),
  });
  return result.ok ? result.url : "";
}

// The row after an edit: its link is made again, and builtAt moves to `now`
// when the link is new or changed (for Ask AI's "links built around then"). A
// row from before UTM Content existed keeps the utm_content its link had.
export function editRow(row: BulkRow, patch: Partial<BulkRow>, now: string): BulkRow {
  const next: BulkRow = { ...row, content: rowContent(row), ...patch };
  const generatedUrl = rowLink(next);
  const builtAt = generatedUrl && generatedUrl !== row.generatedUrl ? now : row.builtAt;
  return { ...next, generatedUrl, builtAt: generatedUrl ? builtAt : undefined };
}

// The rows with `added` at the end, leaving out any already there (by id), so
// a change applied again (a save tried again after its answer was lost) adds
// each row once. The same array when nothing is new.
export function withRowsAdded(rows: BulkRow[], added: BulkRow[]): BulkRow[] {
  const have = new Set(rows.map((r) => r.id));
  const fresh = added.filter((r) => !have.has(r.id));
  return fresh.length ? [...rows, ...fresh] : rows;
}

// The UTM Options with these values added where they're missing (trimmed,
// blanks skipped), so a row that uses them shows them in its dropdowns. The
// same object when nothing is new.
export function withOptionValues(prev: UtmOptions, values: { source?: string; medium?: string; campaign?: string }): UtmOptions {
  const add = (list: string[], value = "") => {
    const v = value.trim();
    return v && !list.includes(v) ? [...list, v] : list;
  };
  const sources = add(prev.sources, values.source);
  const mediums = add(prev.mediums, values.medium);
  const campaigns = add(prev.campaigns, values.campaign);
  return sources === prev.sources && mediums === prev.mediums && campaigns === prev.campaigns ? prev : { sources, mediums, campaigns };
}
