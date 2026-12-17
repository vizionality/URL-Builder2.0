import { describe, expect, it } from "vitest";
import { fitDescription, pageMetadata, SHARE_IMAGE } from "@/lib/page-metadata";

describe("fitDescription", () => {
  it("leaves a short description alone", () => {
    expect(fitDescription("  Build tagged links  in bulk. ")).toBe("Build tagged links in bulk.");
  });

  it("keeps whole sentences under the limit", () => {
    const text = `${"A".repeat(90)}. ${"B".repeat(50)}. ${"C".repeat(40)}.`;
    expect(fitDescription(text)).toBe(`${"A".repeat(90)}. ${"B".repeat(50)}.`);
  });

  it("cuts a long first sentence at a word, with an ellipsis", () => {
    const out = fitDescription(`${"word ".repeat(50)}end.`);
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out.endsWith("word\u2026")).toBe(true);
  });
});

describe("pageMetadata", () => {
  it("gives a page its own share title, address and image", () => {
    const m = pageMetadata({ title: "Blog", template: true, description: "Guides.", path: "/blog" });
    expect(m.title).toBe("Blog");
    expect(m.alternates?.canonical).toBe("/blog");
    expect(m.openGraph).toMatchObject({ url: "/blog", title: "Blog | VizionIQ", images: [SHARE_IMAGE] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", images: [SHARE_IMAGE.url] });
  });

  it("uses an absolute title unless told to use the template", () => {
    expect(pageMetadata({ title: "VizionIQ", description: "x.", path: "/" }).title).toEqual({ absolute: "VizionIQ" });
  });

  it("marks an article with its dates and author", () => {
    const m = pageMetadata({ title: "T", description: "d.", path: "/blog/t", article: { publishedTime: "2026-01-02", author: "Sample Author" } });
    expect(m.openGraph).toMatchObject({ type: "article", publishedTime: "2026-01-02", modifiedTime: "2026-01-02" });
  });
});
