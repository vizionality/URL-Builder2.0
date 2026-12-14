import { describe, it, expect } from "vitest";
import { editRow, rowContent, rowLink, withRowsAdded } from "@/lib/bulk-rows";
import { buildUtmUrl } from "@/lib/utm";
import type { BulkRow } from "@/lib/types";

const fields = { baseUrl: "https://example.com/spring", source: "instagram", medium: "social", campaign: "spring_sale" };

function link(content: string, baseUrl = fields.baseUrl): string {
  const result = buildUtmUrl({ ...fields, baseUrl, content });
  if (!result.ok) throw new Error(result.error);
  return result.url;
}

// A row as the UTM Builder's Add to project saved it before rows had a
// content field: the utm_content is only in its link.
function oldRow(content: string, over: Partial<BulkRow> = {}): BulkRow {
  return { id: "r1", ...fields, generatedUrl: link(content, over.baseUrl), ...over };
}

describe("rowContent", () => {
  it("returns the stored value, even an empty one", () => {
    expect(rowContent({ ...oldRow("story"), content: "reel" })).toBe("reel");
    expect(rowContent({ ...oldRow("story"), content: "" })).toBe("");
  });

  it("reads an older row's utm_content back from its link", () => {
    expect(rowContent(oldRow("story"))).toBe("story");
    expect(rowContent(oldRow("Summer Banner & More+"))).toBe("Summer Banner & More+");
    expect(rowContent(oldRow("café"))).toBe("café");
  });

  it("works with a query and a #fragment on the website URL", () => {
    expect(rowContent(oldRow("story", { baseUrl: "https://example.com/p?ref=1#top" }))).toBe("story");
    expect(rowContent(oldRow("story", { baseUrl: "https://example.com/p?" }))).toBe("story");
  });

  it("never takes a utm_content that came with the website URL", () => {
    const baseUrl = "https://example.com/?utm_content=from_base";
    expect(rowContent(oldRow("", { baseUrl }))).toBe("");
    expect(rowContent(oldRow("story", { baseUrl }))).toBe("story");
  });

  it("gives nothing when the link isn't what the row's fields build", () => {
    expect(rowContent(oldRow("story", { campaign: "other" }))).toBe("");
    expect(rowContent({ ...fields, generatedUrl: "https://example.com/?utm_content=x" })).toBe("");
  });

  it("gives nothing for rows without a usable link", () => {
    expect(rowContent({ ...fields, generatedUrl: "" })).toBe("");
    expect(rowContent({ ...fields, generatedUrl: "not a url" })).toBe("");
    expect(rowContent({ ...fields, generatedUrl: link("") })).toBe("");
    expect(rowContent({})).toBe("");
    expect(rowContent({ generatedUrl: 5, content: 7 })).toBe("");
  });
});

describe("rowLink", () => {
  it("adds the UTM Content to the link", () => {
    expect(rowLink({ ...fields, content: "story" })).toBe(`${fields.baseUrl}?utm_source=instagram&utm_medium=social&utm_campaign=spring_sale&utm_content=story`);
    expect(rowLink({ ...fields, content: "  " })).toBe(link(""));
  });

  it("keeps an older row's link as it was saved", () => {
    const row = oldRow("story", { baseUrl: "https://example.com/p?ref=1#top" });
    expect(rowLink(row)).toBe(row.generatedUrl);
  });

  it("is empty until the row makes a valid link", () => {
    expect(rowLink({ ...fields, baseUrl: "example.com" })).toBe("");
    expect(rowLink({ ...fields, campaign: "" })).toBe("");
    expect(rowLink({})).toBe("");
  });
});

describe("editRow", () => {
  const now = "2026-12-13T10:00:00.000Z";
  const before = "2026-11-01T09:00:00.000Z";

  it("keeps an older row's utm_content when another field changes", () => {
    const next = editRow(oldRow("story", { builtAt: before }), { campaign: "summer_sale" }, now);
    expect(next.content).toBe("story");
    expect(next.generatedUrl).toBe(`${fields.baseUrl}?utm_source=instagram&utm_medium=social&utm_campaign=summer_sale&utm_content=story`);
    expect(next.builtAt).toBe(now);
  });

  it("puts a new UTM Content in the link", () => {
    const next = editRow({ id: "r1", ...fields, content: "", generatedUrl: link("") }, { content: "reel" }, now);
    expect(next.generatedUrl).toBe(link("reel"));
    expect(next.builtAt).toBe(now);
  });

  it("clears the UTM Content when it's emptied", () => {
    const next = editRow(oldRow("story", { builtAt: before }), { content: "" }, now);
    expect(next.content).toBe("");
    expect(next.generatedUrl).toBe(link(""));
  });

  it("keeps builtAt when the link comes out the same", () => {
    const next = editRow({ id: "r1", ...fields, content: "story", generatedUrl: link("story"), builtAt: before }, { content: "story " }, now);
    expect(next.generatedUrl).toBe(link("story"));
    expect(next.builtAt).toBe(before);
  });

  it("drops the link and builtAt when the row stops making a valid one", () => {
    const next = editRow(oldRow("story", { builtAt: before }), { baseUrl: "" }, now);
    expect(next.generatedUrl).toBe("");
    expect(next.builtAt).toBeUndefined();
    expect(next.content).toBe("story");
  });
});

describe("withRowsAdded", () => {
  const a = oldRow("story", { id: "a" });
  const b = oldRow("reel", { id: "b" });

  it("adds rows at the end, each once however often the change is applied", () => {
    const once = withRowsAdded([a], [b]);
    expect(once.map((r) => r.id)).toEqual(["a", "b"]);
    expect(withRowsAdded(once, [b])).toBe(once);
    expect(withRowsAdded([], [a, b]).map((r) => r.id)).toEqual(["a", "b"]);
  });
});
