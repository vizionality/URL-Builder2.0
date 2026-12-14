// Reading more than one Supabase request returns. Supabase (PostgREST) sends
// at most 1,000 rows a request (the project's Max rows), whatever limit a
// query asks for, so a read that can match more goes a page at a time. And a
// request's address can only grow so far, so a long list of ids in an `in`
// filter goes a chunk at a time. Server-only.

// Rows a page: Supabase's default Max rows. A page that comes back shorter is
// the last.
export const PAGE_ROWS = 1000;

// Ids per `in` filter: 100 uuids make about 4 KB of the request's address.
export const IDS_PER_REQUEST = 100;

type Id = string | number;
type DbError = { code?: string; message?: string };
type DbPage<T> = PromiseLike<{ data: T[] | null; error: DbError | null }>;

// A Supabase query as `allRows` needs it: one page, in id order, after the last
// id read. The query builders return themselves from these methods, so the
// query keeps its own type (spelled out, it's too deep for TypeScript).
type Chain = { gt(column: string, value: Id): Chain; order(column: string): Chain; limit(count: number): Chain };

export function paged<Q extends PromiseLike<unknown>>(query: Q, after: Id | null): Q {
  const q = query as unknown as Chain;
  return (after === null ? q : q.gt("id", after)).order("id").limit(PAGE_ROWS) as unknown as Q;
}

// Every row a query matches, a page at a time by id: each page starts after
// the last id read, so a row added, changed or removed while it reads never
// makes another row repeat or go missing. `page(after)` makes the query for
// one page (`paged` does the paging part). `check` throws the caller's own
// error for a failed page.
export async function allRows<T extends { id: Id }>(page: (after: T["id"] | null) => DbPage<T>, check: (error: DbError | null) => void): Promise<T[]> {
  const out: T[] = [];
  let after: T["id"] | null = null;
  for (;;) {
    const { data, error } = await page(after);
    check(error);
    const rows = data ?? [];
    for (const r of rows) out.push(r);
    if (rows.length < PAGE_ROWS) return out;
    const last = rows[rows.length - 1].id;
    // A page that isn't in id order would never end.
    if (after !== null && !(last > after)) throw new Error("A paged read isn't in id order.");
    after = last;
  }
}

// A list split for `in` filters, without repeats.
export function chunked<T>(items: Iterable<T>, size = IDS_PER_REQUEST): T[][] {
  const list = [...new Set(items)];
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
