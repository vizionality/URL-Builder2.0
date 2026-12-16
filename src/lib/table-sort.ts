// Sorting a report table by a clicked heading: numbers start highest first, text A to Z;
// clicking the same heading again flips it. Missing values always sort last.

export type SortDir = "desc" | "asc";
export type TableSort<K extends string = string> = { key: K; dir: SortDir } | null;

export function nextSort<K extends string>(cur: TableSort<K>, key: K, text = false): TableSort<K> {
  if (cur?.key === key) return { key, dir: cur.dir === "desc" ? "asc" : "desc" };
  return { key, dir: text ? "asc" : "desc" };
}

export function sortRows<T>(rows: T[], value: (row: T) => number | string | null | undefined, dir: SortDir): T[] {
  const sign = dir === "desc" ? -1 : 1;
  return rows
    .map((row, i) => ({ row, i, v: value(row) }))
    .sort((a, b) => {
      const am = a.v == null || (typeof a.v === "number" && Number.isNaN(a.v));
      const bm = b.v == null || (typeof b.v === "number" && Number.isNaN(b.v));
      if (am || bm) return am === bm ? a.i - b.i : am ? 1 : -1;
      const c =
        typeof a.v === "number" && typeof b.v === "number"
          ? a.v - b.v
          : String(a.v).localeCompare(String(b.v), "en", { numeric: true, sensitivity: "base" });
      return c === 0 ? a.i - b.i : sign * c;
    })
    .map((x) => x.row);
}
