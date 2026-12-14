import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

// A stand-in for the Supabase admin client: tables of rows with a unique key,
// answering insert, update, upsert and select the way PostgREST does (23505 on
// a second row with the same key; an update with no match returns no rows).
const h = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  const UNIQUE: Record<string, string[]> = { client_goals: ["client_id", "month"], content_voices: ["client_id"] };
  const tables = new Map<string, Row[]>();
  const rowsOf = (t: string) => tables.get(t) ?? (tables.set(t, []), tables.get(t)!);
  const sameKey = (t: string, a: Row, b: Row) => UNIQUE[t].every((k) => a[k] === b[k]);
  function query(t: string) {
    let op: { kind: "select" } | { kind: "insert" | "upsert"; row: Row } | { kind: "update"; fields: Row } = { kind: "select" };
    const eq: Row = {};
    let one: "single" | "maybe" | null = null;
    const run = () => {
      const rows = rowsOf(t);
      const match = (r: Row) => Object.entries(eq).every(([k, v]) => r[k] === v);
      let out: Row[];
      if (op.kind === "insert") {
        if (rows.some((r) => sameKey(t, r, (op as { row: Row }).row))) return { data: null, error: { code: "23505", message: "duplicate key" } };
        rows.push({ ...op.row });
        out = [rows[rows.length - 1]];
      } else if (op.kind === "upsert") {
        const row = op.row;
        const at = rows.findIndex((r) => sameKey(t, r, row));
        if (at >= 0) Object.assign(rows[at], row);
        else rows.push({ ...row });
        out = [rows[at >= 0 ? at : rows.length - 1]];
      } else if (op.kind === "update") {
        out = rows.filter(match);
        for (const r of out) Object.assign(r, (op as { fields: Row }).fields);
      } else {
        out = rows.filter(match);
      }
      const copies = out.map((r) => ({ ...r }));
      if (one === "single") return copies.length === 1 ? { data: copies[0], error: null } : { data: null, error: { code: "PGRST116", message: "no rows" } };
      if (one === "maybe") return { data: copies[0] ?? null, error: null };
      return { data: copies, error: null };
    };
    const q = {
      insert: (row: Row) => ((op = { kind: "insert", row }), q),
      upsert: (row: Row) => ((op = { kind: "upsert", row }), q),
      update: (fields: Row) => ((op = { kind: "update", fields }), q),
      select: () => q,
      eq: (k: string, v: unknown) => ((eq[k] = v), q),
      in: () => q,
      order: () => q,
      range: () => q,
      single: () => ((one = "single"), q),
      maybeSingle: () => ((one = "maybe"), q),
      then: (resolve: (v: unknown) => void) => resolve(run()),
    };
    return q;
  }
  return { tables, query };
});

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => h.query(t) }) }));

import { saveGoalRow } from "@/lib/goals-store";
import { getVoice, saveFacts, saveVoice } from "@/lib/content-store";
import { EMPTY_VOICE } from "@/lib/content";

const OWNER = "11111111-1111-4111-8111-111111111111";
const CLIENT = "22222222-2222-4222-8222-222222222222";
const goals = { leads: 40, sessions: 5000, adsSpend: null, adsCpl: null };

// Makes each save's updated_at different, as real saves a moment apart are.
const realIso = Date.prototype.toISOString;
let clock = Date.parse("2026-12-14T10:00:00Z");
beforeEach(() => {
  h.tables.clear();
  vi.spyOn(Date.prototype, "toISOString").mockImplementation(() => realIso.call(new Date((clock += 1000))));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const goalRow = () => h.tables.get("client_goals")?.[0] as Record<string, unknown> | undefined;

describe("saveGoalRow", () => {
  it("saves a month nobody had saved, and refuses a second save that read it empty", async () => {
    expect(await saveGoalRow(OWNER, CLIENT, "2026-12", goals, "USD", "a@example.com", null)).toBe(true);
    expect(await saveGoalRow(OWNER, CLIENT, "2026-12", { ...goals, leads: 99 }, "USD", "b@example.com", null)).toBe(false);
    expect(goalRow()).toMatchObject({ month: "2026-12-01", leads: 40, updated_by: "a@example.com" });
  });

  it("lets only the first of two saves of the same version through", async () => {
    await saveGoalRow(OWNER, CLIENT, "2026-12", goals, "USD", "a@example.com", null);
    const read = goalRow()!.updated_at as string;
    expect(await saveGoalRow(OWNER, CLIENT, "2026-12", { ...goals, leads: 50 }, "USD", "a@example.com", read)).toBe(true);
    expect(await saveGoalRow(OWNER, CLIENT, "2026-12", { ...goals, leads: 60 }, "USD", "b@example.com", read)).toBe(false);
    expect(goalRow()).toMatchObject({ leads: 50, updated_by: "a@example.com" });
  });
});

describe("saveVoice and saveFacts", () => {
  it("saves only on the version read", async () => {
    const first = await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Plain" }, "a@example.com", { expected: null, withFacts: true });
    expect(first?.tone).toBe("Plain");
    // Someone else read none too: refused.
    expect(await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Formal" }, "b@example.com", { expected: null, withFacts: true })).toBeNull();
    const second = await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Warm" }, "a@example.com", { expected: first!.updatedAt, withFacts: true });
    expect(second?.tone).toBe("Warm");
    // A save of the version before is refused.
    expect(await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Old" }, "b@example.com", { expected: first!.updatedAt, withFacts: true })).toBeNull();
    expect((await getVoice(OWNER, CLIENT))?.tone).toBe("Warm");
  });

  it("leaves the facts alone unless they're sent", async () => {
    const v = await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Plain" }, "a@example.com", { expected: null, withFacts: false });
    const facts = await saveFacts(OWNER, CLIENT, "Two showrooms.", "b@example.com", v!.updatedAt);
    expect(facts?.facts).toBe("Two showrooms.");
    // The voice editor read the version with the facts and didn't change them.
    const after = await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Warm" }, "a@example.com", { expected: facts!.updatedAt, withFacts: false });
    expect(after).toMatchObject({ tone: "Warm", facts: "Two showrooms." });
    // Facts saved from a version read before are refused.
    expect(await saveFacts(OWNER, CLIENT, "One showroom.", "b@example.com", facts!.updatedAt)).toBeNull();
  });

  it("saves as before for a page that sends no version", async () => {
    await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Plain" }, "a@example.com", { expected: null, withFacts: true });
    expect(await saveVoice(OWNER, CLIENT, { ...EMPTY_VOICE, tone: "Formal" }, "b@example.com", { expected: undefined, withFacts: true })).toMatchObject({
      tone: "Formal",
    });
  });
});
