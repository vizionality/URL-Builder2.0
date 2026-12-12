import { describe, it, expect, vi, beforeEach } from "vitest";

// A stand-in for the Supabase admin client: a bucket of folders and files, and
// the media_assets rows. Rows come back at most `maxRows` per query, like
// PostgREST's max-rows, whatever limit is asked for.
const h = vi.hoisted(() => {
  type Entry = { name: string; id: string | null; created_at?: string | null; updated_at?: string | null };
  type Row = { id: string; owner_id: string; client_id: string; storage_path: string; thumb_path: string | null };
  const state = {
    folders: new Map<string, Entry[]>(),
    rows: [] as Row[],
    maxRows: 1000,
    failRows: false,
    listed: [] as string[],
    removed: [] as string[][],
  };
  function rowsQuery() {
    const eq: Record<string, string> = {};
    let after: string | null = null;
    let limit = Infinity;
    const query = {
      select: () => query,
      eq: (col: string, v: string) => ((eq[col] = v), query),
      gt: (_col: string, v: string) => ((after = v), query),
      order: () => query,
      limit: (n: number) => ((limit = n), query),
      then: (resolve: (v: unknown) => void) => {
        if (state.failRows) return resolve({ data: null, error: { code: "08006", message: "connection lost" } });
        const data = state.rows
          .filter((r) => r.owner_id === eq.owner_id && r.client_id === eq.client_id && (after == null || r.id > after))
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, Math.min(limit, state.maxRows));
        resolve({ data, error: null });
      },
    };
    return query;
  }
  const bucket = {
    list: async (path: string, opts: { limit: number; offset: number }) => {
      state.listed.push(path);
      const all = state.folders.get(path) ?? [];
      return { data: all.slice(opts.offset, opts.offset + opts.limit), error: null };
    },
    remove: async (paths: string[]) => {
      state.removed.push(paths);
      return { data: [], error: null };
    },
  };
  return { state, rowsQuery, bucket };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => h.rowsQuery(), storage: { from: () => h.bucket } }),
}));

import { pruneUnsavedUploads } from "@/lib/media-store";

const OWNER = "11111111-1111-4111-8111-111111111111";
const CLIENT = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-12-12T12:00:00Z");
const OLD = "2026-12-10T08:00:00Z";
const FRESH = "2026-12-12T11:00:00Z";
const later = () => Date.now() + 60_000;

const folder = (name: string) => ({ name, id: null });
const file = (name: string, at: string | null = OLD) => ({ name, id: `obj-${name}`, created_at: at, updated_at: at });
const row = (id: string, client = CLIENT, thumb = true) => ({
  id,
  owner_id: OWNER,
  client_id: client,
  storage_path: `${OWNER}/${client}/${id}.png`,
  thumb_path: thumb ? `${OWNER}/${client}/${id}-thumb.webp` : null,
});
const removed = () => h.state.removed.flat().sort();

beforeEach(() => {
  h.state.folders = new Map([
    ["", [folder(OWNER)]],
    [OWNER, [folder(CLIENT)]],
  ]);
  h.state.rows = [];
  h.state.maxRows = 1000;
  h.state.failRows = false;
  h.state.listed = [];
  h.state.removed = [];
});

describe("pruneUnsavedUploads", () => {
  it("removes day-old files no saved image uses and keeps saved ones, their thumbnails and new uploads", async () => {
    h.state.folders.set(`${OWNER}/${CLIENT}`, [
      file("a.png"),
      file("a-thumb.webp"),
      file("b.png"),
      file("b-thumb.webp"),
      file("c.png", FRESH),
      file(".emptyFolderPlaceholder"),
    ]);
    h.state.rows = [row("a")];
    expect(await pruneUnsavedUploads(later(), NOW)).toBe(2);
    expect(removed()).toEqual([`${OWNER}/${CLIENT}/b-thumb.webp`, `${OWNER}/${CLIENT}/b.png`]);
  });

  it("removes the thumbnail of an image saved without one", async () => {
    h.state.folders.set(`${OWNER}/${CLIENT}`, [file("a.png"), file("a-thumb.webp")]);
    h.state.rows = [row("a", CLIENT, false)];
    expect(await pruneUnsavedUploads(later(), NOW)).toBe(1);
    expect(removed()).toEqual([`${OWNER}/${CLIENT}/a-thumb.webp`]);
  });

  it("removes the files of a client that no longer has any saved images", async () => {
    h.state.folders.set(OWNER, [folder(CLIENT), folder(GONE)]);
    h.state.folders.set(`${OWNER}/${CLIENT}`, [file("a.png")]);
    h.state.folders.set(`${OWNER}/${GONE}`, [file("x.png"), file("x-thumb.webp")]);
    h.state.rows = [row("a", CLIENT, false)];
    expect(await pruneUnsavedUploads(later(), NOW)).toBe(2);
    expect(removed()).toEqual([`${OWNER}/${GONE}/x-thumb.webp`, `${OWNER}/${GONE}/x.png`]);
  });

  it("removes nothing when the saved images can't be read", async () => {
    h.state.folders.set(`${OWNER}/${CLIENT}`, [file("b.png")]);
    h.state.failRows = true;
    await expect(pruneUnsavedUploads(later(), NOW)).rejects.toBeTruthy();
    expect(h.state.removed).toEqual([]);
  });

  it("reads every saved image, past the database's page size", async () => {
    h.state.maxRows = 700;
    const ids = Array.from({ length: 1500 }, (_, i) => `img-${String(i).padStart(4, "0")}`);
    h.state.rows = ids.map((id) => row(id, CLIENT, false));
    h.state.folders.set(`${OWNER}/${CLIENT}`, [...ids.map((id) => file(`${id}.png`)), file("orphan.png")]);
    expect(await pruneUnsavedUploads(later(), NOW)).toBe(1);
    expect(removed()).toEqual([`${OWNER}/${CLIENT}/orphan.png`]);
  });

  it("lists past storage's first page of files", async () => {
    const names = Array.from({ length: 1200 }, (_, i) => `n-${String(i).padStart(4, "0")}.png`);
    h.state.folders.set(`${OWNER}/${CLIENT}`, names.map((n) => file(n)));
    expect(await pruneUnsavedUploads(later(), NOW)).toBe(1200);
    expect(h.state.removed.map((batch) => batch.length)).toEqual([1000, 200]);
  });

  it("keeps files when storage doesn't say when they were written", async () => {
    h.state.folders.set(`${OWNER}/${CLIENT}`, [file("b.png", null)]);
    expect(await pruneUnsavedUploads(later(), NOW)).toBe(0);
    expect(h.state.removed).toEqual([]);
  });

  it("leaves folders the app didn't make alone", async () => {
    h.state.folders.set("", [folder(OWNER), folder("public")]);
    h.state.folders.set(OWNER, [folder(CLIENT), folder("notes")]);
    h.state.folders.set("public", [file("logo.png")]);
    h.state.folders.set(`${OWNER}/notes`, [file("old.png")]);
    h.state.folders.set(`${OWNER}/${CLIENT}`, []);
    expect(await pruneUnsavedUploads(later(), NOW)).toBe(0);
    expect(h.state.listed).not.toContain("public");
    expect(h.state.listed).not.toContain(`${OWNER}/notes`);
  });

  it("stops at the deadline", async () => {
    h.state.folders.set(`${OWNER}/${CLIENT}`, [file("b.png")]);
    expect(await pruneUnsavedUploads(Date.now() - 1, NOW)).toBe(0);
    // Only the bucket's top level was read.
    expect(new Set(h.state.listed)).toEqual(new Set([""]));
    expect(h.state.removed).toEqual([]);
  });
});
