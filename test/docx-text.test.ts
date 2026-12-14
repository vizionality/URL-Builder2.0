import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DOCX_TEXT_CHARS, DocxError, documentText, docxText } from "@/lib/docx-text";

type ZipFile = { name: string; data: string; store?: boolean; declaredSize?: number };

// A minimal zip, as Word writes one (the reader doesn't check CRCs).
function zip(files: ZipFile[]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data, "utf8");
    const data = f.store ? raw : deflateRawSync(raw);
    const name = Buffer.from(f.name, "utf8");
    const size = f.declaredSize ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(f.store ? 0 : 8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(f.store ? 0 : 8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="r" xmlns:mc="mc"';
const doc = (body: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}</w:body></w:document>`;
const p = (text: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

const BODY = [
  p("Tax Free Week", '<w:pStyle w:val="Title"/>'),
  p("Executive Summary", '<w:pStyle w:val="Heading1"/>'),
  '<w:p><w:r><w:t xml:space="preserve">Save on doors &amp; more. </w:t></w:r><w:r><w:t>Today.</w:t></w:r></w:p>',
  p("Drive leads", '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
  '<w:p><w:r><w:t xml:space="preserve">Final URL: </w:t></w:r><w:hyperlink r:id="rId5"><w:r><w:t>Garage doors page</w:t></w:r></w:hyperlink></w:p>',
  '<w:p><w:hyperlink r:id="rId6"><w:r><w:t>https://acme.com/b</w:t></w:r></w:hyperlink></w:p>',
  "<w:p><w:r><w:t>Headline one</w:t></w:r><w:r><w:br/><w:t>Headline two</w:t></w:r></w:p>",
  '<w:p><w:r><w:t>Kept</w:t></w:r><w:del w:id="1"><w:r><w:delText>Deleted</w:delText></w:r></w:del><w:ins w:id="2"><w:r><w:t xml:space="preserve"> added</w:t></w:r></w:ins></w:p>',
  '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "x" </w:instrText></w:r><w:r><w:t>Field text</w:t></w:r></w:p>',
  "<w:tbl><w:tblPr/><w:tr><w:tc><w:p><w:r><w:t>Headline</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Chars</w:t></w:r></w:p></w:tc></w:tr>",
  "<w:tr><w:tc><w:p><w:r><w:t>Save | big</w:t></w:r></w:p><w:p><w:r><w:t>today</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>10</w:t></w:r></w:p></w:tc></w:tr>",
  "<w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>",
  '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Label</w:t></w:r><w:r><w:tab/><w:t>Value</w:t></w:r></w:p>',
  "<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent><w:p><w:r><w:t>Box text</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice>",
  "<mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>Box text</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>",
  p("&#x2019;quote&#8217; &lt;tag&gt;"),
  p("Campaigns", '<w:pStyle w:val="berschrift2"/>'),
  p("   "),
  p(""),
  p(""),
  p("End"),
].join("");

const RELS = `<Relationships xmlns="x">
<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://acme.com/a?x=1&amp;y=2" TargetMode="External"/>
<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://acme.com/b" TargetMode="External"/>
<Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES = `<w:styles ${W}><w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/></w:style></w:styles>`;

const EXPECTED = [
  "# Tax Free Week",
  "# Executive Summary",
  "Save on doors & more. Today.",
  "- Drive leads",
  "Final URL: Garage doors page (https://acme.com/a?x=1&y=2)",
  "https://acme.com/b",
  "Headline one",
  "Headline two",
  "Kept added",
  "Field text",
  "| Headline | Chars |",
  "| Save / big today | 10 |",
  "Label\tValue",
  "Box text",
  "’quote’ <tag>",
  "## Campaigns",
  "End",
];

describe("docxText", () => {
  it("reads a Word document's text, headings, lists, tables and links", async () => {
    const text = await docxText(
      zip([
        { name: "[Content_Types].xml", data: "<Types/>" },
        { name: "word/document.xml", data: doc(BODY) },
        { name: "word/styles.xml", data: STYLES },
        { name: "word/_rels/document.xml.rels", data: RELS },
      ])
    );
    expect(text.split("\n").filter(Boolean)).toEqual(EXPECTED);
    expect(text).not.toMatch(/\n{3,}/);
    expect(text).not.toContain("Deleted");
    expect(text).not.toContain("HYPERLINK");
  });

  it("reads stored (uncompressed) parts and works without styles or links", async () => {
    const text = await docxText(zip([{ name: "word/document.xml", data: doc(p("Hello") + p("World", '<w:pStyle w:val="Heading2"/>')), store: true }]));
    expect(text).toBe("Hello\n## World");
  });

  it("says when a file isn't a Word document", async () => {
    await expect(docxText(new TextEncoder().encode("just some text, not a zip"))).rejects.toMatchObject({ code: "not_docx" });
    await expect(docxText(zip([{ name: "xl/workbook.xml", data: "<workbook/>" }]))).rejects.toBeInstanceOf(DocxError);
    const broken = zip([{ name: "word/document.xml", data: doc(p("Hi")) }]);
    broken[40] ^= 0xff;
    await expect(docxText(broken.slice(0, broken.length - 60))).rejects.toMatchObject({ code: "not_docx" });
  });

  it("stops at parts that say they're too big", async () => {
    await expect(docxText(zip([{ name: "word/document.xml", data: doc(p("Hi")), declaredSize: 30 * 1024 * 1024 }]))).rejects.toMatchObject({ code: "too_big" });
  });
});

describe("documentText", () => {
  it("caps the text", () => {
    const text = documentText(doc(p("x".repeat(DOCX_TEXT_CHARS + 500))));
    expect(text.length).toBeLessThan(DOCX_TEXT_CHARS + 100);
    expect(text.endsWith("[The rest of the document is left out.]")).toBe(true);
  });

  it("finds heading styles by their names, and list styles", () => {
    const styles = `<w:styles ${W}><w:style w:styleId="Custom7"><w:name w:val="Heading 3"/></w:style></w:styles>`;
    expect(documentText(doc(p("A", '<w:pStyle w:val="Custom7"/>') + p("B", '<w:pStyle w:val="ListBullet"/>')), { styles })).toBe("### A\n- B");
  });

  it("reads each style on its own: one written as a single tag, one without a name or an id", () => {
    const styles = [
      `<w:styles ${W}>`,
      '<w:style w:type="paragraph" w:styleId="Plain"/>',
      '<w:style w:styleId="Custom7"><w:name w:val="heading 3"/></w:style>',
      '<w:style w:styleId="NoName"><w:rPr/></w:style>',
      '<w:style><w:name w:val="heading 1"/></w:style>',
      '<w:style w:styleId="Other"><w:basedOn w:val="Normal"/></w:style>',
      '<w:style w:styleId="Custom8">\n  <w:name w:val="heading 2"/>\n  <w:name w:val="heading 5"/>\n</w:style>',
      "</w:styles>",
    ].join("");
    const body = ["Plain", "Custom7", "NoName", "Other", "Custom8"].map((id) => p(id, `<w:pStyle w:val="${id}"/>`)).join("");
    expect(documentText(doc(body), { styles })).toBe("Plain\n### Custom7\nNoName\nOther\n## Custom8");
  });

  it("finds links written with a closing tag, and only hyperlinks", () => {
    const rels = [
      "<Relationships>",
      '<Relationship Id="rId1" Type="x/hyperlink" Target="https://acme.com/one"></Relationship>',
      '<Relationship\n  Id="rId2"\n  Type="x/image" Target="media/one.png"/>',
      "</Relationships>",
    ].join("");
    const body = ["rId1", "rId2"].map((id) => `<w:p><w:hyperlink r:id="${id}"><w:r><w:t>See ${id}</w:t></w:r></w:hyperlink></w:p>`).join("");
    expect(documentText(doc(body), { rels })).toBe("See rId1 (https://acme.com/one)\nSee rId2");
  });

  it("reads crafted parts quickly", () => {
    // All but the unclosed attribute took 2 to 36 seconds each with patterns
    // that went back over the rest of the part from every "<"; read in one
    // pass, under 20 milliseconds each.
    const start = performance.now();
    expect(documentText("<a".repeat(200_000))).toBe("");
    expect(documentText(`<${"a".repeat(400_000)}`)).toBe("");
    expect(documentText(`<w:t a="${"b".repeat(400_000)}`)).toBe("");
    expect(documentText(doc(p("Hi")), { styles: "<w:style>".repeat(40_000), rels: "<Relationship".repeat(40_000) })).toBe("Hi");
    expect(documentText(doc(p("Hi")), { styles: '<w:style w:styleId="a"><w:name '.repeat(20_000), rels: '<Relationship Id="a" '.repeat(20_000) })).toBe("Hi");
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
