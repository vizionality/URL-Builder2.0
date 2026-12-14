import { describe, expect, it } from "vitest";
import { accountTag } from "@/lib/builder-account";
import {
  asCopy,
  builderKeys,
  changes,
  keepLocal,
  keepRefused,
  saveQueue,
  waitingHere,
  withChanges,
  worstStatus,
  type AccountCopy,
  type Change,
  type ReadAnswer,
  type SaveAnswer,
  type SaveStatus,
} from "@/lib/storage-merge";

// A fake account: holds one copy with a version, answers like /api/client-data.
function account(initial: AccountCopy) {
  let copy = initial;
  let version = 0;
  const saves: { value: unknown; expected: string | null }[] = [];
  return {
    get copy() {
      return copy;
    },
    saves,
    // Someone else saves.
    other(value: unknown) {
      copy = { value, updatedAt: `other-${++version}` };
    },
    read: async (): Promise<ReadAnswer> => ({ kind: "read", copy }),
    save: async (value: unknown, expected: string | null): Promise<SaveAnswer> => {
      saves.push({ value, expected });
      if (expected !== copy.updatedAt) return { kind: "conflict", latest: copy };
      copy = { value, updatedAt: `v${++version}` };
      return { kind: "saved", updatedAt: copy.updatedAt };
    },
  };
}

function run(queue: Change[], io: Partial<Parameters<typeof saveQueue>[1]> & Pick<Parameters<typeof saveQueue>[1], "read" | "save">, local: unknown = null) {
  const locals: unknown[] = [];
  const waits: number[] = [];
  const result = saveQueue(
    queue,
    {
      local: () => local,
      setLocal: (v) => locals.push(v),
      wait: async (ms) => {
        waits.push(ms);
      },
      ...io,
    },
    500
  );
  return { result, locals, waits };
}

const append = (item: string): Change => (prev) => [...(prev as string[]), item];

describe("saveQueue", () => {
  it("applies the changes to the account's latest copy, not this browser's", async () => {
    const acct = account({ value: ["a", "b-from-someone-else"], updatedAt: "t1" });
    const { result, locals } = run([append("mine")], acct, ["a", "mine"]);
    expect(await result).toBe("done");
    expect(acct.saves).toEqual([{ value: ["a", "b-from-someone-else", "mine"], expected: "t1" }]);
    expect(locals).toEqual([["a", "b-from-someone-else", "mine"]]);
  });

  it("starts over from the other copy when someone saved in between", async () => {
    const acct = account({ value: ["a"], updatedAt: "t1" });
    let reads = 0;
    const { result } = run([append("mine")], {
      read: async () => {
        reads++;
        const got = await acct.read();
        acct.other(["a", "theirs"]); // they save right after this read
        return got;
      },
      save: acct.save,
    });
    expect(await result).toBe("done");
    expect(reads).toBe(1);
    expect(acct.saves.map((s) => s.expected)).toEqual(["t1", "other-1"]);
    expect(acct.copy.value).toEqual(["a", "theirs", "mine"]);
  });

  it("uploads this browser's copy only while the account has none, and only as the first copy", async () => {
    const acct = account({ value: null, updatedAt: null });
    const { result } = run([(v) => v], acct, ["saved", "before", "syncing"]);
    expect(await result).toBe("done");
    expect(acct.saves).toEqual([{ value: ["saved", "before", "syncing"], expected: null }]);
  });

  it("never saves after a failed read, and gives up after three", async () => {
    let reads = 0;
    const saves: unknown[] = [];
    const { result, waits } = run(
      [append("mine")],
      {
        read: async () => {
          reads++;
          return { kind: "failed" };
        },
        save: async (v) => {
          saves.push(v);
          return { kind: "saved", updatedAt: "x" };
        },
      },
      ["stale", "local", "copy"]
    );
    expect(await result).toBe("gave_up");
    expect(reads).toBe(3);
    expect(saves).toEqual([]);
    expect(waits).toEqual([500, 2000, 500, 4000, 500]);
  });

  it("recovers from a failed read", async () => {
    const acct = account({ value: ["a"], updatedAt: "t1" });
    let reads = 0;
    const { result } = run([append("mine")], {
      read: async () => (++reads === 1 ? { kind: "failed" } : acct.read()),
      save: acct.save,
    });
    expect(await result).toBe("done");
    expect(acct.copy.value).toEqual(["a", "mine"]);
  });

  it("stops when the account refuses", async () => {
    const saves: unknown[] = [];
    const { result } = run([append("mine")], {
      read: async () => ({ kind: "refused" }),
      save: async (v) => {
        saves.push(v);
        return { kind: "saved", updatedAt: "x" };
      },
    });
    expect(await result).toBe("refused");
    expect(saves).toEqual([]);
  });

  it("skips the save when nothing changes", async () => {
    const acct = account({ value: ["a"], updatedAt: "t1" });
    const { result, locals } = run([(v) => v], acct, ["a"]);
    expect(await result).toBe("done");
    expect(acct.saves).toEqual([]);
    expect(locals).toEqual([["a"]]);
  });

  it("saves changes made during a save in the next round, on top of the version it saved", async () => {
    const acct = account({ value: ["a"], updatedAt: "t1" });
    const queue: Change[] = [append("first")];
    let reads = 0;
    const { result, locals } = run(queue, {
      read: async () => {
        reads++;
        return acct.read();
      },
      save: async (v, expected) => {
        if (acct.saves.length === 0) queue.push(append("second")); // typed while saving
        return acct.save(v, expected);
      },
    });
    expect(await result).toBe("done");
    expect(reads).toBe(1);
    expect(acct.saves).toEqual([
      { value: ["a", "first"], expected: "t1" },
      { value: ["a", "first", "second"], expected: "v1" },
    ]);
    // After the first save, this browser shows it plus the change still queued.
    expect(locals[0]).toEqual(["a", "first", "second"]);
    expect(locals[1]).toEqual(["a", "first", "second"]);
  });

  it("gives up after five conflicts in a row", async () => {
    let n = 0;
    const { result } = run([append("mine")], {
      read: async () => ({ kind: "read", copy: { value: [], updatedAt: "t0" } }),
      save: async () => ({ kind: "conflict", latest: { value: [], updatedAt: `t${++n}` } }),
    });
    expect(await result).toBe("gave_up");
    expect(n).toBe(5);
  });

  it("reads again after a conflict answer without the other copy", async () => {
    const acct = account({ value: ["a"], updatedAt: "t1" });
    let first = true;
    let reads = 0;
    const { result } = run([append("mine")], {
      read: async () => {
        reads++;
        return acct.read();
      },
      save: async (v, expected) => {
        if (first) {
          first = false;
          acct.other(["a", "theirs"]);
          return { kind: "conflict", latest: null };
        }
        return acct.save(v, expected);
      },
    });
    expect(await result).toBe("done");
    expect(reads).toBe(2);
    expect(acct.copy.value).toEqual(["a", "theirs", "mine"]);
  });

  it("leaves the changes it couldn't save in the queue", async () => {
    const queue: Change[] = [append("mine"), append("more")];
    const { result } = run(queue, {
      read: async () => ({ kind: "read", copy: { value: ["a"], updatedAt: "t1" } }),
      save: async () => ({ kind: "refused" }),
    });
    expect(await result).toBe("refused");
    expect(queue).toHaveLength(2);
    // Applied to a newer copy, they give what the person made.
    expect(withChanges(["a", "theirs"], queue)).toEqual(["a", "theirs", "mine", "more"]);
  });

  it("doesn't save when a change can't apply to the account's copy", async () => {
    const acct = account({ value: { not: "a list" }, updatedAt: "t1" });
    const { result } = run([(prev) => (prev as string[]).map((s) => s)], acct);
    expect(await result).toBe("gave_up");
    expect(acct.saves).toEqual([]);
  });
});

describe("keepLocal", () => {
  const incoming = {
    projects: [{ id: "p1" }, { id: "p2" }],
    activeProjectId: "p2",
  };

  it("keeps this browser's open Bulk Builder project", () => {
    expect(keepLocal("bulk-utm-projects", incoming, { projects: [], activeProjectId: "p1" })).toEqual({
      ...incoming,
      activeProjectId: "p1",
    });
  });

  it("follows the account when this browser's project is gone", () => {
    expect(keepLocal("bulk-utm-projects", incoming, { activeProjectId: "deleted" })).toBe(incoming);
  });

  it("leaves other keys and odd shapes alone", () => {
    expect(keepLocal("utm-builder:utmOptions", incoming, { activeProjectId: "p1" })).toBe(incoming);
    expect(keepLocal("bulk-utm-projects", incoming, null)).toBe(incoming);
    expect(keepLocal("bulk-utm-projects", ["x"], { activeProjectId: "p1" })).toEqual(["x"]);
    expect(keepLocal("bulk-utm-projects", { projects: "x" }, { activeProjectId: "p1" })).toEqual({ projects: "x" });
  });
});

describe("asCopy and changes", () => {
  it("reads the route's answers", () => {
    expect(asCopy({ value: [1], updatedAt: "t" })).toEqual({ value: [1], updatedAt: "t" });
    expect(asCopy({ value: null, updatedAt: null })).toEqual({ value: null, updatedAt: null });
    expect(asCopy({ value: [1], updatedAt: 5 })).toEqual({ value: [1], updatedAt: null });
    expect(asCopy({ error: "x" })).toBeNull();
    expect(asCopy(null)).toBeNull();
  });

  it("compares values", () => {
    expect(changes({ a: [1] }, { a: [1] })).toBe(false);
    expect(changes({ a: [1] }, { a: [2] })).toBe(true);
  });
});

describe("save status", () => {
  const saving: SaveStatus = { state: "saving" };
  const early: SaveStatus = { state: "saved", at: 1 };
  const late: SaveStatus = { state: "saved", at: 2 };
  const tooBig: SaveStatus = { state: "refused", status: 413, message: "Too much data to save.", kept: true };
  const noAccess: SaveStatus = { state: "refused", status: 403, message: "Your role is view-only.", kept: false };
  const failing: SaveStatus = { state: "gave_up" };

  it("keeps refused changes only when a later try can save them", () => {
    expect(keepRefused(413)).toBe(true);
    expect(keepRefused(401)).toBe(true);
    expect(keepRefused(403)).toBe(false);
    expect(keepRefused(404)).toBe(false);
    expect(keepRefused(400)).toBe(false);
  });

  it("says when changes wait in this browser", () => {
    expect(waitingHere(tooBig)).toBe(true);
    expect(waitingHere(failing)).toBe(true);
    expect(waitingHere(noAccess)).toBe(false);
    expect(waitingHere(saving)).toBe(false);
    expect(waitingHere(late)).toBe(false);
    expect(waitingHere(null)).toBe(false);
  });

  it("shows the status that needs attention most", () => {
    expect(worstStatus([])).toBeNull();
    expect(worstStatus([undefined, null])).toBeNull();
    expect(worstStatus([early, saving])).toBe(saving);
    expect(worstStatus([saving, failing])).toBe(failing);
    expect(worstStatus([failing, tooBig, saving])).toBe(tooBig);
    expect(worstStatus([early, late])).toBe(late);
    expect(worstStatus([late, early])).toBe(late);
  });
});

describe("whose builder data a browser keeps", () => {
  it("marks it with a short one-way code of who signed in", () => {
    const id = "3f1c2a90-5b7d-4e2a-9c1e-1234567890ab";
    const tag = accountTag(id);
    expect(tag).toMatch(/^[0-9a-f]{16}$/);
    expect(accountTag(id)).toBe(tag);
    expect(accountTag("8d0e6b21-0c4f-4a7e-b3d2-0987654321fe")).not.toBe(tag);
    expect(tag).not.toContain(id.slice(0, 8));
  });

  it("finds the builder data among the browser's keys", () => {
    const synced = new Set(["bulk-utm-projects", "utm-builder:utmOptions"]);
    const keys = [
      "bulk-utm-projects@acme",
      "utm-builder:utmOptions@north-co",
      "bulk-utm-projects",
      "builderAccount",
      "dashboardChartMetrics",
      "bulk-utm-projects-old@acme",
      "planReviewName",
    ];
    expect(builderKeys(keys, synced)).toEqual(["bulk-utm-projects@acme", "utm-builder:utmOptions@north-co", "bulk-utm-projects"]);
  });
});
