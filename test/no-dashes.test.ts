import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The app's copy, code comments and docs use no em dashes or en dashes: a
// colon, comma, parentheses or "to" instead. The place names in src/data are
// data, not copy.
const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");
const SKIP = [path.join(SRC, "data")];
const DOCS = [
  ...["README.md", "CLAUDE.md", ".env.example"].map((f) => path.join(ROOT, f)),
  ...fs.readdirSync(path.join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => path.join(ROOT, "docs", f)),
  // Each feature's spec, moved out of CLAUDE.md.
  ...fs.readdirSync(path.join(ROOT, ".claude", "rules")).filter((f) => f.endsWith(".md")).map((f) => path.join(ROOT, ".claude", "rules", f)),
];
const TEXT = /\.(ts|tsx|js|mjs|css|md|mdx|json|txt|svg|html)$/;
const DASH = /[\u2014\u2013]/;

function textFiles(dir: string): string[] {
  if (SKIP.includes(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return textFiles(p);
    return TEXT.test(p) ? [p] : [];
  });
}

// Each spot as "file:line".
function dashes(file: string): string[] {
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .flatMap((line, i) => (DASH.test(line) ? [`${path.relative(ROOT, file)}:${i + 1}`] : []));
}

describe("em and en dashes", () => {
  it("finds them", () => {
    expect(DASH.test("one \u2014 two")).toBe(true);
    expect(DASH.test("2026\u20132027")).toBe(true);
    expect(DASH.test("one - two")).toBe(false);
  });

  it("are not in the app or its docs", () => {
    const files = [...textFiles(SRC), ...DOCS.filter((f) => fs.existsSync(f))];
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap(dashes)).toEqual([]);
  });
});
