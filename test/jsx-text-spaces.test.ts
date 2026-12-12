import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// Next's compiler (SWC) drops the space at the start of JSX text that follows an
// element or {expression} on the same line when that text runs onto another line
// and contains an HTML entity such as &apos;: `{name} couldn&apos;t update at the
// <newline> last sync` renders as "Namecouldn't update". Put {" "} before such text.
const SRC = path.join(__dirname, "..", "src");

function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(p);
    return p.endsWith(".tsx") ? [p] : [];
  });
}

// Each spot as "file:line".
function spacesTheCompilerDrops(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const spots: string[] = [];
  const visit = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.JsxText) {
      const raw = source.slice(node.pos, node.end);
      const firstLine = raw.split(/\r?\n/)[0];
      if (raw.includes("\n") && /&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(raw) && /^[ \t]+\S/.test(firstLine)) {
        spots.push(`${path.relative(SRC, file)}:${sf.getLineAndCharacterOfPosition(node.pos).line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return spots;
}

describe("JSX text spacing", () => {
  it("finds the pattern", () => {
    const bad = "const a = <p>\n  Some {x} couldn&apos;t update at the\n  last sync.\n</p>;";
    const fine = [
      "const a = <p>\n  Some {x}{\" \"}couldn&apos;t update at the\n  last sync.\n</p>;",
      "const a = <p>Some {x} couldn&apos;t update.</p>;",
      "const a = <p>\n  Some {x} could not update at the\n  last sync.\n</p>;",
      "const a = <p>\n  It&apos;s from\n  the {x} end.\n</p>;",
    ];
    expect(spacesTheCompilerDrops("bad.tsx", bad)).toEqual(["../bad.tsx:2"]);
    for (const src of fine) expect(spacesTheCompilerDrops("fine.tsx", src)).toEqual([]);
  });

  it("no component relies on a space the compiler drops", () => {
    const spots = tsxFiles(SRC).flatMap((f) => spacesTheCompilerDrops(f, fs.readFileSync(f, "utf8")));
    expect(spots).toEqual([]);
  });
});
