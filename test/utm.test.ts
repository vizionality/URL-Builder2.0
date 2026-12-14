import { describe, it, expect } from "vitest";
import { UTM_CONTENT_RE, buildUtmUrl, cleanUtmContent, isValidHttpUrl, trimLinkEnd } from "@/lib/utm";
import { utmContentFor } from "@/lib/content";

const fields = { source: "google", medium: "cpc", campaign: "2026_q1_summer_sale" };
const url = (baseUrl: string, extra: Partial<typeof fields & { content: string }> = {}) => {
  const r = buildUtmUrl({ baseUrl, ...fields, ...extra });
  return r.ok ? r.url : `error: ${r.error}`;
};

describe("buildUtmUrl", () => {
  it("adds the UTMs as a new query", () => {
    expect(url("https://example.com/page")).toBe("https://example.com/page?utm_source=google&utm_medium=cpc&utm_campaign=2026_q1_summer_sale");
  });

  it("appends to a query the page already has", () => {
    expect(url("https://example.com/page?ref=nav")).toBe(
      "https://example.com/page?ref=nav&utm_source=google&utm_medium=cpc&utm_campaign=2026_q1_summer_sale"
    );
    // A bare "?" gets no stray "&".
    expect(url("https://example.com/page?")).toBe("https://example.com/page?utm_source=google&utm_medium=cpc&utm_campaign=2026_q1_summer_sale");
  });

  it("keeps the UTMs before a #fragment", () => {
    expect(url("https://example.com/page#pricing")).toBe(
      "https://example.com/page?utm_source=google&utm_medium=cpc&utm_campaign=2026_q1_summer_sale#pricing"
    );
    expect(url("https://example.com/page?a=1#top")).toBe("https://example.com/page?a=1&utm_source=google&utm_medium=cpc&utm_campaign=2026_q1_summer_sale#top");
  });

  it("encodes every value and trims whitespace", () => {
    expect(url("  https://example.com  ", { source: " news letter ", campaign: "a&b=c/d" })).toBe(
      "https://example.com?utm_source=news%20letter&utm_medium=cpc&utm_campaign=a%26b%3Dc%2Fd"
    );
  });

  it("adds utm_content only when given", () => {
    expect(url("https://example.com", { content: "hero_v2" })).toBe(
      "https://example.com?utm_source=google&utm_medium=cpc&utm_campaign=2026_q1_summer_sale&utm_content=hero_v2"
    );
    expect(url("https://example.com", { content: "   " })).toBe("https://example.com?utm_source=google&utm_medium=cpc&utm_campaign=2026_q1_summer_sale");
  });

  it("refuses links it can't tag", () => {
    expect(url("")).toBe("error: Enter a website URL.");
    expect(url("example.com")).toBe("error: Enter a valid http(s) URL.");
    expect(url("ftp://example.com")).toBe("error: Enter a valid http(s) URL.");
    expect(url("https://example.com/my page")).toBe("error: Remove spaces from the website URL.");
    expect(url("https://example.com", { medium: "  " })).toBe("error: UTM Source, UTM Medium, and UTM Campaign are required.");
  });

  it("only takes http(s) addresses", () => {
    expect(isValidHttpUrl("https://example.com")).toBe(true);
    expect(isValidHttpUrl("http://localhost:3000/x")).toBe(true);
    expect(isValidHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpUrl("not a url")).toBe(false);
  });
});

describe("trimLinkEnd", () => {
  it("takes off the punctuation that ends the sentence after a link", () => {
    expect(trimLinkEnd("https://example.com/a.")).toBe("https://example.com/a");
    expect(trimLinkEnd("https://example.com/a?b=1),;:!?]}")).toBe("https://example.com/a?b=1");
    expect(trimLinkEnd("https://example.com/a_(b")).toBe("https://example.com/a_(b");
    expect(trimLinkEnd("https://example.com/")).toBe("https://example.com/");
    expect(trimLinkEnd("...")).toBe("");
  });

  it("is quick on a long run of such characters", () => {
    const start = performance.now();
    const run = ")".repeat(2_000_000);
    expect(trimLinkEnd(`http://a${run}x`)).toBe(`http://a${run}x`);
    expect(trimLinkEnd(`http://a${run}`)).toBe("http://a");
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("utm_content", () => {
  it("cleans what a person types", () => {
    expect(cleanUtmContent(" Hero-V2.jpg ")).toBe("hero-v2.jpg");
    expect(cleanUtmContent("hero v2")).toBeNull();
    expect(cleanUtmContent("_hero")).toBeNull();
    expect(cleanUtmContent("x".repeat(81))).toBeNull();
    expect(cleanUtmContent(42)).toBeNull();
  });

  it("is one rule for Content drafts and Media Library uploads", () => {
    for (const [platform, topic] of [["linkedin", "B2B video: what buyers need"], ["facebook", "Summer sale!"], ["linkedin", ""]] as const) {
      expect(utmContentFor(platform, topic, "k3x9q")).toMatch(UTM_CONTENT_RE);
    }
    expect("summer_sale_hero_v2").toMatch(UTM_CONTENT_RE);
  });
});
