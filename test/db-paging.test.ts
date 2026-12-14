import { describe, expect, it } from "vitest";
import { IDS_PER_REQUEST, PAGE_ROWS, allRows, chunked, paged } from "@/lib/db-paging";

type Row = { id: number };

// A table of `n` rows read the way Supabase pages them: in id order, at most
// PAGE_ROWS a request, after the last id read.
function table(n: number) {
  const rows: Row[] = Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
  const calls: (number | null)[] = [];
  const page = async (after: number | null) => {
    calls.push(after);
    return { data: rows.filter((r) => after === null || r.id > after).slice(0, PAGE_ROWS), error: null };
  };
  return { page, calls };
}

const noError = (e: { message?: string } | null) => {
  if (e) throw new Error(e.message);
};

describe("allRows", () => {
  it("reads every row a page at a time, each after the last id read", async () => {
    const t = table(PAGE_ROWS * 2 + 5);
    const rows = await allRows(t.page, noError);
    expect(rows).toHaveLength(PAGE_ROWS * 2 + 5);
    expect(rows.at(-1)).toEqual({ id: PAGE_ROWS * 2 + 5 });
    expect(t.calls).toEqual([null, PAGE_ROWS, PAGE_ROWS * 2]);
  });

  it("stops after a short page, and asks once more after a full last one", async () => {
    const short = table(3);
    expect(await allRows(short.page, noError)).toHaveLength(3);
    expect(short.calls).toEqual([null]);
    const full = table(PAGE_ROWS);
    expect(await allRows(full.page, noError)).toHaveLength(PAGE_ROWS);
    expect(full.calls).toEqual([null, PAGE_ROWS]);
    expect(await allRows(async () => ({ data: null, error: null }), noError)).toEqual([]);
  });

  it("throws the caller's error for a failed page", async () => {
    const failing = async () => ({ data: null, error: { code: "42P01", message: "missing" } });
    await expect(allRows(failing, noError)).rejects.toThrow("missing");
  });

  it("refuses a read that isn't in id order rather than never ending", async () => {
    const same = async () => ({ data: Array.from({ length: PAGE_ROWS }, () => ({ id: "a" })), error: null });
    await expect(allRows(same, noError)).rejects.toThrow("isn't in id order");
  });
});

describe("paged", () => {
  // Records the calls, returning itself as Supabase's query builders do.
  function query() {
    const calls: string[] = [];
    const q = {
      calls,
      gt(column: string, value: string | number) {
        calls.push(`gt ${column} ${value}`);
        return q;
      },
      order(column: string) {
        calls.push(`order ${column}`);
        return q;
      },
      limit(count: number) {
        calls.push(`limit ${count}`);
        return q;
      },
      then: undefined as unknown as PromiseLike<unknown>["then"],
    };
    return q;
  }

  it("orders by id and limits to a page, after the last id read", () => {
    expect(paged(query(), null).calls).toEqual(["order id", `limit ${PAGE_ROWS}`]);
    expect(paged(query(), "abc").calls).toEqual(["gt id abc", "order id", `limit ${PAGE_ROWS}`]);
    expect(paged(query(), 0).calls).toEqual(["gt id 0", "order id", `limit ${PAGE_ROWS}`]);
  });
});

describe("chunked", () => {
  it("splits a list for in filters, without repeats", () => {
    const ids = Array.from({ length: IDS_PER_REQUEST * 2 + 1 }, (_, i) => `id${i}`);
    expect(chunked([...ids, "id0"]).map((c) => c.length)).toEqual([IDS_PER_REQUEST, IDS_PER_REQUEST, 1]);
    expect(chunked(["a", "b", "a", "c"], 2)).toEqual([["a", "b"], ["c"]]);
    expect(chunked([])).toEqual([]);
  });
});
