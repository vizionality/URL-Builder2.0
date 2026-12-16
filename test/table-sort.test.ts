import { describe, expect, it } from "vitest";
import { nextSort, sortRows } from "@/lib/table-sort";

describe("table sort", () => {
  it("starts numbers highest first, text A to Z, and flips on a second click", () => {
    expect(nextSort(null, "rate")).toEqual({ key: "rate", dir: "desc" });
    expect(nextSort(null, "name", true)).toEqual({ key: "name", dir: "asc" });
    expect(nextSort({ key: "rate", dir: "desc" }, "rate")).toEqual({ key: "rate", dir: "asc" });
    expect(nextSort({ key: "rate", dir: "asc" }, "rate")).toEqual({ key: "rate", dir: "desc" });
    expect(nextSort({ key: "rate", dir: "asc" }, "users")).toEqual({ key: "users", dir: "desc" });
  });

  it("sorts numbers and text, keeps ties in order and puts missing values last", () => {
    const rows = [
      { n: "b", v: 0.8 },
      { n: "a", v: 60.5 },
      { n: "c", v: undefined as number | undefined },
      { n: "d", v: 0.8 },
      { n: "e", v: 41.4 },
    ];
    expect(sortRows(rows, (r) => r.v, "desc").map((r) => r.n)).toEqual(["a", "e", "b", "d", "c"]);
    expect(sortRows(rows, (r) => r.v, "asc").map((r) => r.n)).toEqual(["b", "d", "e", "a", "c"]);
    expect(sortRows(rows, (r) => r.n, "asc").map((r) => r.n)).toEqual(["a", "b", "c", "d", "e"]);
    expect(sortRows(["/page10", "/page9"], (r) => r, "asc")).toEqual(["/page9", "/page10"]);
    expect(rows[0].n).toBe("b");
  });
});
