import { describe, expect, it } from "vitest";
import {
  MAX_LINK_SUGGESTIONS,
  composerSuggestions,
  draftPostQuery,
  plainLink,
  postLinkFor,
  readDraftPrefill,
} from "@/lib/content-bulk";
import type { BulkProject, BulkRow, UtmOptions } from "@/lib/types";

const OPTIONS: UtmOptions = { sources: ["google"], mediums: ["cpc"], campaigns: ["spring_sale", "black_friday"] };

let n = 0;
function row(patch: Partial<BulkRow> = {}): BulkRow {
  n += 1;
  return { id: `r${n}`, baseUrl: "", source: "", medium: "", campaign: "", content: "", generatedUrl: "", ...patch };
}
const project = (rows: BulkRow[], id = "p1"): BulkProject => ({ id, name: id, rows });
const draft = (linkUrl: string | null, updatedAt: string, postedAt: string | null = null) => ({ linkUrl, updatedAt, postedAt });

describe("plainLink", () => {
  it("removes every UTM tag and keeps the rest of the link", () => {
    expect(plainLink("https://example.com/shop?utm_source=a&ref=x&UTM_Term=b&utm_id=7#top")).toBe("https://example.com/shop?ref=x#top");
    expect(plainLink("https://example.com/?utm_source=a&utm_medium=b")).toBe("https://example.com/");
    expect(plainLink("https://example.com/?utm%5Fsource=a&q=1")).toBe("https://example.com/?q=1");
  });

  it("leaves other links as they are, apart from empty parameters", () => {
    expect(plainLink("  https://example.com/a#b  ")).toBe("https://example.com/a#b");
    expect(plainLink("https://example.com/?q=1&&x")).toBe("https://example.com/?q=1&x");
  });
});

describe("postLinkFor", () => {
  it("takes a full http(s) link, without its UTM tags", () => {
    expect(postLinkFor("https://example.com/p?utm_term=shoes&color=red")).toBe("https://example.com/p?color=red");
  });

  it("gives null for anything a post can't link to", () => {
    for (const bad of ["", "   ", "example.com", "javascript:alert(1)", "https://exa mple.com", `https://example.com/${"a".repeat(2001)}`]) {
      expect(postLinkFor(bad)).toBeNull();
    }
  });
});

describe("draftPostQuery", () => {
  it("passes the row's page, campaign and platform", () => {
    const q = draftPostQuery({ baseUrl: "https://example.com/shop?utm_term=x&ref=1", source: "LinkedIn", campaign: "spring_sale" });
    const p = new URLSearchParams(q ?? "");
    expect(p.get("link")).toBe("https://example.com/shop?ref=1");
    expect(p.get("campaign")).toBe("spring_sale");
    expect(p.get("platform")).toBe("linkedin");
    expect(new URLSearchParams(draftPostQuery({ baseUrl: "https://example.com", source: "facebook", campaign: "" }) ?? "").get("platform")).toBe("facebook");
  });

  it("leaves out a campaign or platform the row doesn't have", () => {
    const p = new URLSearchParams(draftPostQuery({ baseUrl: "https://example.com", source: "google", campaign: "  " }) ?? "");
    expect([...p.keys()]).toEqual(["link"]);
  });

  it("writes the campaign as Content saves it", () => {
    const p = new URLSearchParams(draftPostQuery({ baseUrl: "https://example.com", source: "", campaign: " Spring  sale " }) ?? "");
    expect(p.get("campaign")).toBe("Spring_sale");
  });

  it("gives null without a website URL a post can link to", () => {
    expect(draftPostQuery({ baseUrl: "", source: "linkedin", campaign: "x" })).toBeNull();
    expect(draftPostQuery({ baseUrl: "not a link", source: "linkedin", campaign: "x" })).toBeNull();
  });

  it("reads back in Content", () => {
    const q = draftPostQuery({ baseUrl: "https://example.com/a?b=c&d=e f#g", source: "facebook", campaign: "q4 & more" });
    expect(q).toBeNull();
    const ok = draftPostQuery({ baseUrl: "https://example.com/a?b=c&d=%20e#g", source: "facebook", campaign: "q4 & more" });
    expect(readDraftPrefill(new URLSearchParams(ok ?? ""))).toEqual({
      link: "https://example.com/a?b=c&d=%20e#g",
      campaign: "q4_&_more",
      platform: "facebook",
    });
  });
});

describe("readDraftPrefill", () => {
  it("checks what the URL holds again", () => {
    expect(readDraftPrefill(new URLSearchParams("campaign=x"))).toBeNull();
    expect(readDraftPrefill(new URLSearchParams({ link: "javascript:alert(1)" }))).toBeNull();
    expect(readDraftPrefill(new URLSearchParams({ link: "https://example.com", platform: "tiktok", campaign: "a\u0007b" }))).toEqual({
      link: "https://example.com",
      campaign: "ab",
      platform: null,
    });
    expect(readDraftPrefill(new URLSearchParams({ link: "https://example.com?utm_source=x", campaign: "c".repeat(150) }))).toEqual({
      link: "https://example.com",
      campaign: "c".repeat(100),
      platform: null,
    });
  });
});

describe("composerSuggestions", () => {
  it("lists the pages used, the most recent first, each once", () => {
    const projects = [
      project([
        row({ baseUrl: "https://a.com/old", builtAt: "2026-01-05T10:00:00.000Z" }),
        row({ baseUrl: "https://a.com/new?utm_term=x", builtAt: "2026-11-01T10:00:00.000Z" }),
        row({ baseUrl: "https://a.com/undated" }),
        row({ baseUrl: "not a link", builtAt: "2026-12-01T10:00:00.000Z" }),
        row({ baseUrl: "" }),
      ]),
      project([row({ baseUrl: "https://a.com/old", postedAt: "2026-12-02" })], "social-posts"),
    ];
    const drafts = [draft("https://a.com/draft", "2026-06-01T00:00:00+00:00"), draft(null, "2026-12-10T00:00:00+00:00")];
    expect(composerSuggestions(projects, OPTIONS, drafts).links).toEqual([
      "https://a.com/old",
      "https://a.com/new",
      "https://a.com/draft",
      "https://a.com/undated",
    ]);
  });

  it("lists the Bulk Builder's campaigns first, then UTM Options'", () => {
    const projects = [
      project([
        row({ campaign: "black_friday", builtAt: "2026-11-20T00:00:00.000Z" }),
        row({ campaign: "summer launch" }),
        row({ campaign: "q4_push", builtAt: "2026-12-01T00:00:00.000Z" }),
        row({ campaign: "" }),
      ]),
    ];
    expect(composerSuggestions(projects, OPTIONS).campaigns).toEqual(["q4_push", "black_friday", "summer_launch", "spring_sale"]);
  });

  it("works without any Bulk Builder rows", () => {
    expect(composerSuggestions([], OPTIONS)).toEqual({ links: [], campaigns: ["spring_sale", "black_friday"] });
  });

  it("skips builder data that doesn't read", () => {
    const broken = [
      { id: "x", name: "x" },
      { id: "y", name: "y", rows: [null, 5, { baseUrl: 7, campaign: ["a"], builtAt: 3 }, { baseUrl: "https://a.com/ok", campaign: "fine" }] },
    ] as unknown as BulkProject[];
    expect(composerSuggestions(broken, {} as UtmOptions)).toEqual({ links: ["https://a.com/ok"], campaigns: ["fine"] });
  });

  it("keeps the list short", () => {
    const rows = Array.from({ length: MAX_LINK_SUGGESTIONS + 20 }, (_, i) => row({ baseUrl: `https://a.com/${i}` }));
    expect(composerSuggestions([project(rows)], OPTIONS).links).toHaveLength(MAX_LINK_SUGGESTIONS);
  });
});
