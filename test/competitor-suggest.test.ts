import { describe, expect, it } from "vitest";
import { advertisersFrom, brandWords, cleanPhrase, pageSummary, phrasesAnswer, phrasesPrompt, seedPhrases } from "@/lib/competitor-suggest";

describe("the searches to check", () => {
  const brand = brandWords("Hilltop Patio", "https://www.hilltoppatio.com");

  it("knows the client's brand words", () => {
    expect(brand).toEqual(["hilltoppatio", "hilltop"]);
    expect(brandWords("Bo", null)).toEqual([]);
  });

  it("picks top non-brand search terms, two words or more first", () => {
    const rows = [
      { search_term: "Patio Furniture", clicks: 10, conversions: 1 },
      { search_term: "patio furniture", clicks: "5", conversions: null },
      { search_term: "hilltop patio hours", clicks: 50, conversions: 4 },
      { search_term: "Hill Top Patio", clicks: 30, conversions: 0 },
      { search_term: "firepits", clicks: 40, conversions: 0 },
      { search_term: "outdoor kitchen near me", clicks: 8, conversions: 0 },
      { search_term: "zero", clicks: 0, conversions: 0 },
    ];
    expect(seedPhrases(rows, brand)).toEqual(["patio furniture", "outdoor kitchen near me", "firepits"]);
    expect(seedPhrases(rows, brand, 1)).toEqual(["patio furniture"]);
  });

  it("cleans a typed search", () => {
    expect(cleanPhrase("  Patio   Heaters ")).toBe("patio heaters");
    expect(cleanPhrase("ab")).toBeNull();
    expect(cleanPhrase("x".repeat(81))).toBeNull();
    expect(cleanPhrase(5)).toBeNull();
  });
});

describe("the client's homepage", () => {
  it("reads the title and description", () => {
    const html = `<html><head><title>Hilltop &amp; Co | Patio Furniture</title>
      <meta charset="utf-8"><meta name="description" content="Outdoor furniture and fire pits in Rhode Island."></head></html>`;
    expect(pageSummary(html)).toBe("Hilltop & Co | Patio Furniture | Outdoor furniture and fire pits in Rhode Island.");
    expect(pageSummary("<p>nothing</p>")).toBe("");
  });

  it("reads a crafted page quickly", () => {
    const t = Date.now();
    pageSummary("<meta ".repeat(40_000) + "<title".repeat(20_000));
    pageSummary(`<meta name="description" content="${"a".repeat(250_000)}`);
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe("Claude's searches", () => {
  it("asks with the business and reads the answer", () => {
    expect(phrasesPrompt({ name: "Hilltop Patio", domain: "hilltoppatio.com", sector: null, summary: "" })).toBe(
      "<business>\nName: Hilltop Patio\nWebsite: hilltoppatio.com\n</business>"
    );
    const text = 'Sure: {"phrases": ["Patio Furniture Providence", "patio furniture providence", "hilltop patio", "fire pits ri", 7, "a", "b1c", "d2e", "f3g"]}';
    expect(phrasesAnswer(text, ["hilltoppatio", "hilltop"])).toEqual(["patio furniture providence", "fire pits ri", "b1c", "d2e", "f3g"]);
    expect(phrasesAnswer("no json", [])).toEqual([]);
  });
});

describe("who advertises", () => {
  it("counts each website once per search, leaving out the client and followed ones", () => {
    const results = [
      { phrase: "patio furniture", ads: [{ domain: "www.yardco.com", source: "YardCo", title: "Patio sets" }, { domain: "hilltoppatio.com" }, { domain: "shop.followed.com" }] },
      { phrase: "fire pits", ads: [{ displayed_link: "https://www.firepitplace.com/shop" }, { domain: "yardco.com", source: "YardCo" }, { domain: "yardco.com" }] },
      { phrase: "nothing", ads: undefined },
    ];
    const out = advertisersFrom(results, ["hilltoppatio.com", "followed.com"]);
    expect(out.map((a) => [a.domain, a.name, a.count, a.phrases])).toEqual([
      ["yardco.com", "YardCo", 2, ["patio furniture", "fire pits"]],
      ["firepitplace.com", "firepitplace.com", 1, ["fire pits"]],
    ]);
  });
});
