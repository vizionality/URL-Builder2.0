// Pure parts of syncing browser data with the account (see storage.ts): the
// save loop, with its reads and writes passed in, and what stays per browser.

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// The account's copy and the version it was read at (null: it has none).
export type AccountCopy = { value: unknown; updatedAt: string | null };
export type Change = (prev: unknown) => unknown;

// A GET or a conflict answer from /api/client-data, or null if it isn't one.
export function asCopy(d: unknown): AccountCopy | null {
  if (!isObject(d) || !("value" in d)) return null;
  return { value: d.value ?? null, updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : null };
}

// What this browser keeps from its own copy when the account's copy comes in.
// The Bulk Builder's open project is per browser: someone else switching
// projects doesn't move this screen, as long as the project still exists.
export function keepLocal(baseKey: string, incoming: unknown, local: unknown): unknown {
  if (baseKey !== "bulk-utm-projects" || !isObject(incoming) || !isObject(local)) return incoming;
  const open = local.activeProjectId;
  const projects = incoming.projects;
  if (typeof open !== "string" || open === incoming.activeProjectId || !Array.isArray(projects)) return incoming;
  if (!projects.some((p) => isObject(p) && p.id === open)) return incoming;
  return { ...incoming, activeProjectId: open };
}

// Whether saving `next` over `current` would change anything.
export function changes(current: unknown, next: unknown): boolean {
  return JSON.stringify(current) !== JSON.stringify(next);
}

// The most /api/client-data takes in one save, in characters of the request's
// JSON body ({ value, expectedUpdatedAt }). A larger save is refused, and the
// data then stays in this browser only.
export const MAX_SAVE_CHARS = 900_000;

// The characters a save of `value` sends (its version takes at most 40).
export function saveSize(value: unknown): number {
  return JSON.stringify({ value, expectedUpdatedAt: "" }).length + 40;
}

export type ReadAnswer = { kind: "read"; copy: AccountCopy } | { kind: "refused" } | { kind: "failed" };
export type SaveAnswer =
  | { kind: "saved"; updatedAt: string | null }
  // Someone saved since the version sent; `latest` is their copy, if it came back.
  | { kind: "conflict"; latest: AccountCopy | null }
  // Retrying won't change the answer (no access, too large, unknown client).
  | { kind: "refused" }
  | { kind: "failed" };

export type SaveIo = {
  read: () => Promise<ReadAnswer>;
  // Saves `value` if the account's copy is still the one at `expectedUpdatedAt`.
  save: (value: unknown, expectedUpdatedAt: string | null) => Promise<SaveAnswer>;
  // This browser's copy, which already has every queued change.
  local: () => unknown;
  // After a save: what was saved, plus the changes queued since.
  setLocal: (value: unknown) => void;
  wait: (ms: number) => Promise<void>;
};

export const MAX_CONFLICTS = 5;
export const MAX_FAILURES = 3;

// Saves the queued changes (the caller may add more while it runs): waits
// `delayMs` to collect a burst, applies them to the account's latest copy and
// saves it only if nobody saved in between; if someone did, applies them to
// their copy and tries again. While the account has none yet, this browser's
// copy goes up, as it has every change. A failed read or save is tried twice
// more. Never saves this browser's copy over one it couldn't read.
export async function saveQueue(
  queue: Change[],
  io: SaveIo,
  delayMs: number
): Promise<"done" | "refused" | "gave_up"> {
  let latest: AccountCopy | null = null;
  let failures = 0;
  let conflicts = 0;
  while (queue.length) {
    await io.wait(delayMs);
    try {
      if (!latest) {
        const got = await io.read();
        if (got.kind === "refused") return "refused";
        if (got.kind === "failed") throw new Error("read failed");
        latest = got.copy;
      }
      const batch = queue.length;
      const none = latest.value === null;
      const saved = none ? io.local() : queue.reduce((v, change) => change(v), latest.value);
      let updatedAt = latest.updatedAt;
      if (none || changes(latest.value, saved)) {
        const put = await io.save(saved, latest.updatedAt);
        if (put.kind === "conflict") {
          latest = put.latest;
          if (++conflicts >= MAX_CONFLICTS) return "gave_up";
          continue;
        }
        if (put.kind === "refused") return "refused";
        if (put.kind === "failed") throw new Error("save failed");
        updatedAt = put.updatedAt;
      }
      queue.splice(0, batch);
      latest = { value: saved, updatedAt };
      io.setLocal(queue.reduce((v, change) => change(v), saved));
      failures = 0;
    } catch {
      latest = null;
      if (++failures >= MAX_FAILURES) return "gave_up";
      await io.wait(1000 * 2 ** failures);
    }
  }
  return "done";
}
