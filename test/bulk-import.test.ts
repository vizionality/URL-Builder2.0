import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_CHARS,
  MAX_IMPORT_ROWS,
  MAX_LINE_CHARS,
  dateOrder,
  importedRow,
  isBlankRow,
  newOptionsText,
  optionsAfterImport,
  parseDelimited,
  planImport,
  readDate,
  readImport,
  saveRoom,
  skippedText,
  splitTaggedLink,
  withImportedRows,
  type ImportRow,
} from "@/lib/bulk-import";
import { rowLink } from "@/lib/bulk-rows";
import { toCsv } from "@/lib/csv";
import { socialCsv } from "@/lib/social-posts";
import { MAX_SAVE_CHARS, saveSize } from "@/lib/storage-merge";
import { buildUtmUrl } from "@/lib/utm";
import type { ContentPost } from "@/lib/content";
import type { BulkRow } from "@/lib/types";

const TODAY = "2026-12-13";
const read = (text: string, social = false) => readImport(text, { today: TODAY, social });

const link = (campaign: string, extra = "") =>
  `https://example.com/page?utm_source=facebook&utm_medium=social&utm_campaign=${campaign}${extra}`;

const row = (over: Partial<BulkRow> = {}): BulkRow => {
  const r: BulkRow = {
    id: "r1",
    baseUrl: "https://example.com/page",
    source: "facebook",
    medium: "social",
    campaign: "sale",
    content: "",
    generatedUrl: "",
    ...over,
  };
  return { ...r, generatedUrl: over.generatedUrl ?? rowLink(r) };
};

const imported = (over: Partial<ImportRow> = {}): ImportRow => {
  const r = {
    line: 1,
    baseUrl: "https://example.com/page",
    source: "facebook",
    medium: "social",
    campaign: "sale",
    content: "",
    date: null,
    postUrl: null,
    ...over,
  };
  const built = buildUtmUrl(r);
  return { ...r, link: over.link ?? (built.ok ? built.url : "") };
};

const post: ContentPost = {
  id: "11111111-2222-3333-4444-555555555555",
  platform: "linkedin",
  topic: "Fall sale",
  linkUrl: "https://example.com/fall",
  campaign: "2026_q4_fall_sale",
  utmContent: "li_fall_sale_abcde",
  link: "https://example.com/fall?utm_source=linkedin&utm_medium=social&utm_campaign=2026_q4_fall_sale&utm_content=li_fall_sale_abcde",
  postedAt: "2026-12-01T15:00:00+00:00",
  postUrl: "https://www.linkedin.com/feed/update/1",
};

describe("splitting a tagged link", () => {
  it("gives back the website URL and the UTM tags", () => {
    const r = splitTaggedLink(`${link("2026_q4_sale")}&utm_content=fb_sale_ab12c`);
    expect(r).toEqual({
      ok: true,
      fields: { baseUrl: "https://example.com/page", source: "facebook", medium: "social", campaign: "2026_q4_sale", content: "fb_sale_ab12c" },
    });
  });

  it("keeps the page's other parameters (utm_term too) and its #fragment in the website URL", () => {
    const r = splitTaggedLink("https://example.com/p?ref=1&utm_source=a&utm_medium=b&utm_term=shoes&utm_campaign=c&x=2#top");
    expect(r.ok && r.fields).toMatchObject({ baseUrl: "https://example.com/p?ref=1&utm_term=shoes&x=2#top", source: "a", medium: "b", campaign: "c", content: "" });
  });

  it("reads values as browsers and GA4 do, and names in any case", () => {
    const r = splitTaggedLink("https://example.com/?UTM_Source=News+letter&utm_medium=e%2Dmail&utm_campaign=caf%C3%A9%20sale&utm_content=50%");
    expect(r.ok && r.fields).toMatchObject({ baseUrl: "https://example.com/", source: "News letter", medium: "e-mail", campaign: "café sale", content: "50%" });
  });

  it("takes the first value of a tag that's there twice, and takes every copy out of the website URL", () => {
    const r = splitTaggedLink("https://example.com/?utm_source=&utm_source=a&utm_medium=b&utm_campaign=c&utm_source=z");
    expect(r.ok && r.fields).toMatchObject({ baseUrl: "https://example.com/", source: "a" });
  });

  it("leaves a link without tags as it is", () => {
    expect(splitTaggedLink(" https://example.com/page ")).toEqual({
      ok: true,
      fields: { baseUrl: "https://example.com/page", source: "", medium: "", campaign: "", content: "" },
    });
  });

  it("says what's wrong with a link it can't read", () => {
    const reason = (s: string) => {
      const r = splitTaggedLink(s);
      return r.ok ? null : r.reason;
    };
    expect(reason("")).toBe("No link.");
    expect(reason("example.com/?utm_source=a")).toMatch(/has to start with http/);
    expect(reason("ftp://example.com/")).toMatch(/has to start with http/);
    expect(reason("https://example.com/a b")).toBe("Remove the spaces from the link.");
    expect(reason(`https://example.com/?q=${"a".repeat(2000)}`)).toMatch(/longer than 2,000/);
    expect(reason("https://")).toBe("Not a valid link.");
  });

  it("gives back exactly what made a link the app built", () => {
    const cases = [
      { baseUrl: "https://example.com/", source: "google", medium: "cpc", campaign: "spring_sale" },
      { baseUrl: "https://example.com/a?x=1#frag", source: "news letter", medium: "e&mail", campaign: "50% off, today", content: "a=b" },
      { baseUrl: "https://example.com/shop?", source: "ig", medium: "social", campaign: "café", content: "story #2" },
    ];
    for (const fields of cases) {
      const built = buildUtmUrl(fields);
      if (!built.ok) throw new Error(built.error);
      const split = splitTaggedLink(built.url);
      if (!split.ok) throw new Error(split.reason);
      const rebuilt = buildUtmUrl(split.fields);
      expect(rebuilt.ok && rebuilt.url).toBe(built.url);
    }
  });
});

describe("reading dates", () => {
  it("reads the ways spreadsheets and people write them", () => {
    const want = "2026-12-01";
    for (const s of [
      "2026-12-01",
      "2026-12-01T10:30:00Z",
      "2026-12-01 10:30",
      "2026/12/01",
      "12/1/2026",
      "12/01/26",
      "12-1-2026",
      "12/1/2026 9:15:00 AM",
      "1.12.2026",
      "Dec 1, 2026",
      "Dec. 1 2026",
      "December 1st, 2026",
      "Tuesday, December 1, 2026",
      "1 Dec 2026",
      "1-Dec-26",
      "1st December 2026",
      "'2026-12-01",
    ]) {
      expect(readDate(s), s).toBe(want);
    }
  });

  it("reads numeric dates day first when told to", () => {
    expect(readDate("31/12/2026", "dmy")).toBe("2026-12-31");
    expect(readDate("1/12/2026", "dmy")).toBe("2026-12-01");
    expect(readDate("31/12/2026")).toBeNull();
  });

  it("gives null for what isn't a date, or is before 2000", () => {
    for (const s of ["", "soon", "2026-02-30", "13/13/2026", "Dec 1", "Smarch 1, 2026", "1999-12-31", "12/1/1999", "2026-12"]) {
      expect(readDate(s), s).toBeNull();
    }
  });

  it("reads a column day first only when some of its dates can only be read that way", () => {
    expect(dateOrder(["12/1/2026", "31/12/2026"])).toBe("dmy");
    expect(dateOrder(["12/31/2026", "1/2/2026"])).toBe("mdy");
    expect(dateOrder(["31/12/2026", "12/31/2026"])).toBe("mdy");
    expect(dateOrder(["2026-12-31", "", "Dec 31, 2026"])).toBe("mdy");
  });
});

describe("reading CSV and tab-separated text", () => {
  it("keeps commas, quotes and line breaks inside quoted cells, with the line each row starts on", () => {
    const text = 'a,b,c\n"x, y","say ""hi""","two\nlines"\n\n , , \nlast,  "quoted, after spaces" ,z';
    expect(parseDelimited(text, ",")).toEqual([
      { line: 1, cells: ["a", "b", "c"] },
      { line: 2, cells: ["x, y", 'say "hi"', "two\nlines"] },
      { line: 6, cells: ["last", "quoted, after spaces ", "z"] },
    ]);
  });

  it("splits on tabs", () => {
    expect(parseDelimited("a\tb, c\n1\t2", "\t")).toEqual([
      { line: 1, cells: ["a", "b, c"] },
      { line: 2, cells: ["1", "2"] },
    ]);
  });
});

describe("reading an import", () => {
  it("reads links one per line, with the line of each problem", () => {
    const r = read(
      [
        link("one"),
        "",
        `3. ${link("two")} (Instagram)`,
        "not a link",
        "https://example.com/plain",
        "https://example.com/?utm_source=a&utm_medium=b",
        `"${link("three")}"`,
      ].join("\r\n")
    );
    expect(r.error).toBeNull();
    expect(r.rows.map((x) => [x.line, x.campaign, x.baseUrl])).toEqual([
      [1, "one", "https://example.com/page"],
      [3, "two", "https://example.com/page"],
      [7, "three", "https://example.com/page"],
    ]);
    expect(r.rows[0]).toMatchObject({ source: "facebook", medium: "social", content: "", link: link("one"), date: null, postUrl: null });
    expect(r.problems).toEqual([
      { line: 4, text: "not a link", reason: "Not a link: it has to start with http:// or https://." },
      { line: 5, text: "https://example.com/plain", reason: "The link has no UTM tags (utm_source, utm_medium and utm_campaign)." },
      { line: 6, text: "https://example.com/?utm_source=a&utm_medium=b", reason: "Missing UTM Campaign." },
    ]);
  });

  it("reads a list of links under a single column name, commas and all", () => {
    const r = read(`\uFEFFTagged links\n${link("spring,summer")}\n${link("fall")}`);
    expect(r.rows.map((x) => x.campaign)).toEqual(["spring,summer", "fall"]);
    expect(r.problems).toEqual([]);
  });

  it("reads back the Bulk Builder's own export, including cells the export guarded", () => {
    const rows = [
      row({ campaign: "spring_sale", content: "" }),
      row({ id: "r2", baseUrl: "https://example.com/a?x=1#top", source: "-direct", medium: "=email", campaign: "50% off, today", content: "@promo" }),
    ];
    const csv = toCsv(rows.map((r) => ({ baseUrl: r.baseUrl, source: r.source, medium: r.medium, campaign: r.campaign, content: r.content ?? "", generatedUrl: r.generatedUrl })));
    const r = read(csv);
    expect(r.problems).toEqual([]);
    expect(r.info).toEqual([]);
    expect(r.rows.map(({ baseUrl, source, medium, campaign, content, link: l }) => ({ baseUrl, source, medium, campaign, content, generatedUrl: l }))).toEqual(
      rows.map(({ baseUrl, source, medium, campaign, content, generatedUrl }) => ({ baseUrl, source, medium, campaign, content, generatedUrl }))
    );
  });

  it("reads back the Social posts export into Social posts, with dates and post links", () => {
    const added = row({ id: "r9", campaign: "winter", content: "fb_winter", postedAt: "2026-11-20", postUrl: "https://facebook.com/posts/9" });
    const csv = toCsv(socialCsv([post], [added], () => "2026-12-01"));
    const social = read(csv, true);
    expect(social.problems).toEqual([]);
    expect(social.rows.map((x) => [x.link, x.date, x.postUrl])).toEqual([
      [post.link, "2026-12-01", post.postUrl],
      [added.generatedUrl, "2026-11-20", "https://facebook.com/posts/9"],
    ]);
    // Elsewhere the post links aren't kept, and the dates are when each was built.
    const elsewhere = read(csv);
    expect(elsewhere.rows.map((x) => [x.date, x.postUrl])).toEqual([
      ["2026-12-01", null],
      ["2026-11-20", null],
    ]);
    expect(elsewhere.info).toEqual(['Post links are kept in Social posts only, so the "postUrl" column isn\'t read here.']);
  });

  it("reads rows copied from a spreadsheet with their header row, and notes the columns it doesn't read", () => {
    const text = [
      "Website URL\tUTM Source\tUTM Medium\tUTM Campaign\tUTM Content\tPosted\tPost link\tClicks",
      "https://example.com/a\tlinkedin\tsocial\twinter\tli_winter\tDec 2, 2026\thttps://www.linkedin.com/feed/update/2\t12",
      "https://example.com/b\tlinkedin\tsocial\t\t\t\t\t3",
    ].join("\n");
    const r = read(text, true);
    expect(r.rows).toEqual([
      {
        line: 2,
        baseUrl: "https://example.com/a",
        source: "linkedin",
        medium: "social",
        campaign: "winter",
        content: "li_winter",
        link: "https://example.com/a?utm_source=linkedin&utm_medium=social&utm_campaign=winter&utm_content=li_winter",
        date: "2026-12-02",
        postUrl: "https://www.linkedin.com/feed/update/2",
      },
    ]);
    expect(r.problems).toEqual([{ line: 3, text: "https://example.com/b", reason: "Missing UTM Campaign." }]);
    expect(r.info).toEqual(['Not read: the "Clicks" column.']);
  });

  it("reads spreadsheet rows copied without a header by their tagged link", () => {
    const r = read(`Spring\thttps://www.instagram.com/p/1\t${link("spring")}\nSummer\t\t${link("summer")}\nFall\thttps://example.com/no-tags`);
    expect(r.rows.map((x) => [x.line, x.campaign])).toEqual([
      [1, "spring"],
      [2, "summer"],
    ]);
    expect(r.problems).toEqual([{ line: 3, text: "https://example.com/no-tags", reason: "The link has no UTM tags (utm_source, utm_medium and utm_campaign)." }]);
  });

  it("reads semicolon-separated CSV (Excel in many countries)", () => {
    const r = read(`baseUrl;source;medium;campaign\nhttps://example.com/;google;cpc;brand`);
    expect(r.rows.map((x) => x.link)).toEqual(["https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=brand"]);
  });

  it("takes the columns over the link's tags, fills gaps from the link, and splits tags off a website URL", () => {
    const text = [
      "Link,Source,Campaign,Website URL",
      `${link("from_link", "&utm_content=c1")},instagram,,`,
      `,,,${link("on_base")}`,
      `https://example.com/landing,google,brand,`,
    ].join("\n");
    const r = read(text);
    expect(r.rows.map(({ baseUrl, source, medium, campaign, content }) => ({ baseUrl, source, medium, campaign, content }))).toEqual([
      { baseUrl: "https://example.com/page", source: "instagram", medium: "social", campaign: "from_link", content: "c1" },
      { baseUrl: "https://example.com/page", source: "facebook", medium: "social", campaign: "on_base", content: "" },
    ]);
    expect(r.problems).toEqual([{ line: 4, text: "https://example.com/landing", reason: "Missing UTM Medium." }]);
  });

  it("reads a plain URL column as the website when another column has the tagged links", () => {
    const r = read(`URL,Tagged URL,Notes\nhttps://example.com/landing,${link("spring")},x`);
    expect(r.rows.map((x) => [x.baseUrl, x.campaign])).toEqual([["https://example.com/landing", "spring"]]);
    expect(r.info).toEqual(['Not read: the "Notes" column.']);
    const plain = read(`Links,Website\n${link("fall")},https://example.com/other`);
    expect(plain.rows.map((x) => [x.baseUrl, x.campaign])).toEqual([["https://example.com/other", "fall"]]);
  });

  it("refuses a header without a link column", () => {
    const r = read("Source,Medium,Campaign\ngoogle,cpc,brand");
    expect(r.rows).toEqual([]);
    expect(r.error).toMatch(/no link column/);
  });

  it("lists rows without a link, and reasons for links it can't read", () => {
    const r = read("Link,Campaign\n,brand\nexample.com/?utm_source=a,brand");
    expect(r.problems).toEqual([
      { line: 2, text: "brand", reason: "No link or website URL." },
      { line: 3, text: "example.com/?utm_source=a", reason: "Not a link: it has to start with http:// or https://." },
    ]);
  });

  it("adds rows without dates it can't use or post links that aren't links, saying so", () => {
    const text = [
      "Link,Posted,Post link",
      `${link("a")},2026-12-14,https://x.com/post/1`,
      `${link("b")},someday,not a link`,
      `${link("c")},2026-12-13,`,
    ].join("\n");
    const r = read(text, true);
    expect(r.rows.map((x) => [x.campaign, x.date, x.postUrl])).toEqual([
      ["a", null, "https://x.com/post/1"],
      ["b", null, null],
      ["c", "2026-12-13", null],
    ]);
    expect(r.warnings.map((w) => [w.line, w.reason])).toEqual([
      [2, "The date 2026-12-14 is after today, so it's left out."],
      [3, 'Couldn\'t read the date "someday", so it\'s left out.'],
      [3, "The post link isn't a full link, so it's left out."],
    ]);
  });

  it("reads a date column day first when some dates can only be read that way, and says so", () => {
    const r = read(`Link,Date\n${link("a")},1/12/2026\n${link("b")},25/11/2026`);
    expect(r.rows.map((x) => x.date)).toEqual(["2026-12-01", "2026-11-25"]);
    expect(r.info).toEqual(["Dates are read day first (31/12/2026), as some can only be read that way."]);
  });

  it("refuses what it can't read at all, and reads nothing from blank text", () => {
    expect(read("x".repeat(MAX_IMPORT_CHARS + 1)).error).toMatch(/too much/);
    expect(read("PK\u0003\u0004\u0000\u0000").error).toMatch(/isn't a text file/);
    expect(read(" \n\t\n")).toEqual({ rows: [], problems: [], warnings: [], info: [], error: null });
  });

  it(`lists a line or row over ${MAX_LINE_CHARS.toLocaleString("en-US")} characters instead of reading it`, () => {
    const long = `${link("long")}&x=${"a".repeat(MAX_LINE_CHARS)}`;
    const cut = expect.stringMatching(/^https:\/\/example\.com\/page\?utm_source=facebook.{75}…$/);
    const lines = read([link("one"), long, link("two")].join("\n"));
    expect(lines.rows.map((x) => [x.line, x.campaign])).toEqual([
      [1, "one"],
      [3, "two"],
    ]);
    expect(lines.problems).toEqual([{ line: 2, text: cut, reason: "This line is longer than 10,000 characters, so it isn't read." }]);
    const listed = read(`Link\n${long}\n${link("b")}`);
    expect(listed.rows.map((x) => x.campaign)).toEqual(["b"]);
    expect(listed.problems.map((x) => [x.line, x.reason])).toEqual([[2, "This line is longer than 10,000 characters, so it isn't read."]]);
    const csv = read(`Link,Campaign\n${link("a")},a\n${long},b`);
    expect(csv.rows.map((x) => x.campaign)).toEqual(["a"]);
    expect(csv.problems).toEqual([{ line: 3, text: cut, reason: "This row is longer than 10,000 characters, so it isn't read." }]);
    const tabs = read(`${link("a")}\tx\n${long}\ty`);
    expect(tabs.rows.map((x) => x.campaign)).toEqual(["a"]);
    expect(tabs.problems.map((x) => [x.line, x.reason])).toEqual([[2, "This row is longer than 10,000 characters, so it isn't read."]]);
    // Right at the limit, a line is still read.
    const longest = `${link("edge")}&x=`;
    expect(read(longest + "a".repeat(MAX_LINE_CHARS - longest.length)).problems.map((x) => x.reason)).toEqual(["The link is longer than 2,000 characters."]);
  });

  it("reads crafted text quickly", () => {
    // 199 lines of a link followed by a long run of closing brackets and a
    // letter took 10 seconds with the pattern that trimmed them (/[).]+$/ goes
    // back over the run from each bracket); trimmed in one pass, a few
    // milliseconds, and a line over the limit isn't read at all.
    const start = performance.now();
    const closers = `see http://a${")".repeat(MAX_LINE_CHARS - 20)}x`;
    expect(read(closers).problems.map((x) => x.reason)).toEqual(["The link is longer than 2,000 characters."]);
    const many = Array.from({ length: 199 }, () => closers).join("\n");
    expect(read(many).problems).toHaveLength(199);
    expect(read(`see http://a${")".repeat(MAX_IMPORT_CHARS - 20)}x`).problems.map((x) => x.reason)).toEqual([
      "This line is longer than 10,000 characters, so it isn't read.",
    ]);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("planning an import into a project", () => {
  it("adds new links once and skips the ones the project or Content already has", () => {
    const existing = [row({ campaign: "have" }), row({ id: "old", campaign: "x", generatedUrl: link("saved_link") })];
    const rows = [
      imported({ line: 1, campaign: "new" }),
      imported({ line: 2, campaign: "have" }),
      imported({ line: 3, campaign: "new" }),
      imported({ line: 4, campaign: "saved_link", baseUrl: "https://example.com/page" }),
      imported({ line: 5, baseUrl: post.linkUrl, source: "linkedin", campaign: post.campaign, content: post.utmContent }),
    ];
    const plan = planImport(rows, existing, [post.link]);
    expect(plan.add.map((r) => r.line)).toEqual([1]);
    expect(plan.repeated.map((r) => r.line)).toEqual([3]);
    expect(plan.inProject.map((r) => r.line)).toEqual([2, 4]);
    expect(plan.fromContent.map((r) => r.line)).toEqual([5]);
    expect(plan.overLimit).toBe(0);
  });

  it("says what it skips in words", () => {
    const plan = planImport([imported({ line: 1 }), imported({ line: 2 }), imported({ line: 3, campaign: "x" })], [row()]);
    expect(skippedText(plan)).toBe("1 already in this project and 1 repeated in this import");
    expect(skippedText(planImport([imported()], []))).toBe("");
    const social = planImport([imported({ baseUrl: post.linkUrl, source: "linkedin", campaign: post.campaign, content: post.utmContent })], [], [post.link]);
    expect(skippedText(social)).toBe("1 already here from Content");
  });

  it(`adds up to ${MAX_IMPORT_ROWS} new rows at a time`, () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 2 }, (_, i) => imported({ line: i + 1, campaign: `c${i}` }));
    const plan = planImport(rows, []);
    expect(plan.add).toHaveLength(MAX_IMPORT_ROWS);
    expect(plan.overLimit).toBe(2);
  });
});

describe("adding imported rows to a project", () => {
  it("keeps the date as the day a post went live in Social posts, else the day the link was built, and makes none up", () => {
    const r = imported({ date: "2026-11-20", postUrl: "https://x.com/post/1", content: "c1" });
    expect(importedRow(r, "id1", true)).toEqual({
      id: "id1",
      baseUrl: r.baseUrl,
      source: "facebook",
      medium: "social",
      campaign: "sale",
      content: "c1",
      generatedUrl: r.link,
      postedAt: "2026-11-20",
      postUrl: "https://x.com/post/1",
    });
    const elsewhere = importedRow(r, "id1", false);
    expect(elsewhere.builtAt).toBe("2026-11-20T00:00:00.000Z");
    expect(elsewhere).not.toHaveProperty("postedAt");
    expect(elsewhere).not.toHaveProperty("postUrl");
    const undated = importedRow(imported(), "id2", true);
    expect(undated).not.toHaveProperty("postedAt");
    expect(undated).not.toHaveProperty("builtAt");
  });

  it("tells empty rows apart", () => {
    const empty = { ...row({ baseUrl: "", source: "", medium: "", campaign: "" }), generatedUrl: "" };
    expect(isBlankRow(empty)).toBe(true);
    expect(isBlankRow({ ...empty, postedAt: "2026-12-13" })).toBe(true);
    expect(isBlankRow({ ...empty, postUrl: "https://x.com/1" })).toBe(false);
    expect(isBlankRow({ ...empty, content: "c" })).toBe(false);
    expect(isBlankRow(row())).toBe(false);
  });

  it("adds rows at the end, skipping links added since and rows already there, and replaces the empty rows on screen", () => {
    const blank = { ...row({ id: "blank", baseUrl: "", source: "", medium: "", campaign: "" }), generatedUrl: "" };
    const filledSince = { ...row({ id: "was-blank", campaign: "typed" }) };
    const keep = row({ id: "keep", campaign: "keep" });
    const extraBlank = { ...blank, id: "added-since" };
    const a = importedRow(imported({ campaign: "a" }), "a", false);
    const b = importedRow(imported({ campaign: "b" }), "b", false);
    const dupe = importedRow(imported({ campaign: "keep" }), "dupe", false);
    const next = withImportedRows([blank, filledSince, keep, extraBlank], [a, dupe, b, { ...b, id: "b2" }], ["blank", "was-blank"]);
    expect(next.map((r) => r.id)).toEqual(["was-blank", "keep", "added-since", "a", "b"]);
    // Applied again to a copy that has them: nothing changes.
    expect(withImportedRows(next, [a, b], ["blank"])).toBe(next);
  });

  it("adds the rows' values to UTM Options once each", () => {
    const prev = { sources: ["google"], mediums: ["cpc"], campaigns: ["brand"] };
    expect(optionsAfterImport(prev, [imported({ source: "google", medium: "social", campaign: "a" }), imported({ source: "bing", medium: "social", campaign: "a" })])).toEqual({
      sources: ["google", "bing"],
      mediums: ["cpc", "social"],
      campaigns: ["brand", "a"],
    });
    expect(optionsAfterImport(prev, [imported({ source: "google", medium: "cpc", campaign: "brand" })])).toBe(prev);
    expect(newOptionsText(prev, { sources: ["google", "bing"], mediums: ["cpc"], campaigns: ["brand", "a", "b"] })).toBe("1 source and 2 campaigns");
    expect(newOptionsText(prev, { sources: ["google", "bing", "x"], mediums: ["cpc", "social"], campaigns: ["brand", "a"] })).toBe(
      "2 sources, 1 medium and 1 campaign"
    );
    expect(newOptionsText(prev, prev)).toBe("");
  });

  it("says when the client's data would be too large to save, and about how much fits", () => {
    // A save's whole body, with its version and whose changes they are, fits.
    const body = JSON.stringify({ value: { a: 1 }, expectedUpdatedAt: "2026-12-14T10:00:00.123456+00:00", account: "0123456789abcdef" });
    expect(saveSize({ a: 1 })).toBeGreaterThanOrEqual(body.length);
    expect(saveSize({ a: 1 }) - body.length).toBeLessThan(20);
    const before = { rows: ["x".repeat(500_000)] };
    const fits = { rows: [...before.rows, "y".repeat(100_000)] };
    expect(saveRoom(before, fits, 100)).toBeNull();
    const adding = Array.from({ length: 1000 }, () => "z".repeat(997));
    const tooBig = { rows: [...before.rows, ...adding] };
    const room = saveRoom(before, tooBig, adding.length);
    const perRow = 1000;
    expect(room).toBe(Math.floor((MAX_SAVE_CHARS - saveSize(before)) / perRow));
    expect(saveRoom({ rows: ["x".repeat(MAX_SAVE_CHARS)] }, { rows: ["x".repeat(MAX_SAVE_CHARS), "y"] }, 1)).toBe(0);
  });
});
