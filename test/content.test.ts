import { describe, expect, it } from "vitest";
import {
  EMPTY_VOICE,
  LINK_TOKEN,
  PLATFORMS,
  avoidedWordsIn,
  briefText,
  campaignSlug,
  checkDraft,
  checkLink,
  checkSummary,
  cleanBody,
  cleanCampaign,
  cleanList,
  cleanText,
  cleanVoice,
  defaultCampaign,
  draftsCsv,
  fillLink,
  foldPreview,
  hasVoice,
  hashtagsIn,
  matchPillars,
  normalizeHashtag,
  parseDrafts,
  parseGenerateInput,
  placeholdersIn,
  previewSegments,
  randomTag,
  taggedLink,
  urlsIn,
  utmContentFor,
  type GenerateInput,
  type SavedDraft,
  type Voice,
} from "@/lib/content";

const voice: Voice = {
  ...EMPTY_VOICE,
  pillars: ["Outcome-led", "Pipeline-first", "No jargon"],
  avoid: ["synergy", "game-changer", "best in class"],
  hashtags: ["#thoughtleadership", "#B2B"],
};

const dec = new Date("2026-12-12T10:00:00Z");

describe("text cleaning", () => {
  it("keeps one line, collapses whitespace and strips control characters", () => {
    expect(cleanList(["  a  ", "A", "", "b\u0007c", 5, "d"], 3, 10)).toEqual(["a", "bc", "d"]);
    expect(cleanList("one, two\nthree,, one", 10, 40)).toEqual(["one", "two", "three"]);
    expect(cleanList(["abcdefghij"], 5, 4)).toEqual(["abcd"]);
  });

  it("tidies several lines without losing paragraphs", () => {
    expect(cleanText("Hi there  \r\n\r\n\r\n\r\nNext\u0000 line\t \n", 100)).toBe("Hi there\n\nNext line");
    expect(cleanText(42, 100)).toBe("");
  });

  it("normalizes hashtags", () => {
    expect(normalizeHashtag("#B2B Marketing")).toBe("#B2BMarketing");
    expect(normalizeHashtag("growth")).toBe("#growth");
    expect(normalizeHashtag("##über_cool!")).toBe("#über_cool");
    expect(normalizeHashtag("#!!")).toBe("");
  });
});

describe("cleanVoice", () => {
  it("cleans and caps every field", () => {
    const v = cleanVoice({
      pillars: ["Outcome-led", "outcome-led", " Pipeline-first ", "", "x".repeat(80)],
      tone: "  Plain,\r\n\r\n\r\nconfident  ",
      avoid: "synergy, game-changer\nsynergy",
      hashtags: ["thoughtleadership", "#ThoughtLeadership", "#b2b", "#!"],
      samplePost: "Sample",
      authorName: " Jordan  Ellis ",
      authorHeadline: "Founder",
      extra: "ignored",
    });
    expect(v.pillars).toEqual(["Outcome-led", "Pipeline-first", "x".repeat(60)]);
    expect(v.tone).toBe("Plain,\n\nconfident");
    expect(v.avoid).toEqual(["synergy", "game-changer"]);
    expect(v.hashtags).toEqual(["#thoughtleadership", "#b2b"]);
    expect(v.authorName).toBe("Jordan Ellis");
    expect(hasVoice(v)).toBe(true);
  });

  it("treats junk as an empty voice", () => {
    expect(cleanVoice(null)).toEqual(EMPTY_VOICE);
    expect(cleanVoice("x")).toEqual(EMPTY_VOICE);
    expect(hasVoice(EMPTY_VOICE)).toBe(false);
    expect(hasVoice({ ...EMPTY_VOICE, authorName: "Only a name" })).toBe(false);
    expect(cleanVoice({ pillars: Array.from({ length: 12 }, (_, i) => `P${i}`) }).pillars).toHaveLength(8);
  });
});

describe("campaigns and tags", () => {
  it("writes campaigns the Campaign Creator way", () => {
    expect(campaignSlug("Summer Sale!! 2026")).toBe("summer_sale_2026");
    expect(defaultCampaign("Why B2B video needs a funnel, not a film", dec)).toBe("2026_q4_b2b_video_needs_funnel");
    expect(defaultCampaign("Why?", new Date("2026-02-01T00:00:00Z"))).toBe("2026_q1_why");
    expect(defaultCampaign("!!!", dec)).toBe("2026_q4_social");
  });

  it("keeps a typed campaign but swaps spaces for underscores", () => {
    expect(cleanCampaign("  Spring Sale  2026 ")).toBe("Spring_Sale_2026");
    expect(cleanCampaign(undefined)).toBe("");
    expect(cleanCampaign("x".repeat(300))).toHaveLength(100);
  });

  it("gives each draft its own utm_content", () => {
    expect(randomTag(new Uint8Array([0, 35, 36, 71, 255]))).toBe("0z0z3");
    expect(utmContentFor("linkedin", "Why B2B video needs a funnel", "k3x9q")).toBe("li_b2b_video_needs_k3x9q");
    expect(utmContentFor("facebook", "???", "abcde")).toBe("fb_abcde");
  });

  it("checks the link to tag", () => {
    expect(checkLink("")).toEqual({ ok: true, url: null });
    expect(checkLink(" https://example.com/page ")).toEqual({ ok: true, url: "https://example.com/page" });
    expect(checkLink("example.com")).toMatchObject({ ok: false });
    expect(checkLink("https://example.com/a page")).toEqual({ ok: false, error: "Remove spaces from the link." });
    expect(checkLink("https://example.com/?utm_source=x")).toMatchObject({ ok: false });
    expect(checkLink("ftp://example.com")).toMatchObject({ ok: false });
  });

  it("tags the link for the platform", () => {
    const url = taggedLink({ linkUrl: "https://example.com/guide?ref=1#top", platform: "linkedin", campaign: "2026_q4_video", utmContent: "li_video_abcde" });
    expect(url).toBe("https://example.com/guide?ref=1&utm_source=linkedin&utm_medium=social&utm_campaign=2026_q4_video&utm_content=li_video_abcde#top");
    expect(taggedLink({ linkUrl: "https://example.com", platform: "facebook", campaign: "c", utmContent: "x" })).toContain("utm_source=facebook");
    expect(taggedLink({ linkUrl: null, platform: "facebook", campaign: "c", utmContent: "x" })).toBeNull();
    expect(taggedLink({ linkUrl: "https://example.com", platform: "facebook", campaign: null, utmContent: "x" })).toBeNull();
  });

  it("fills the link spot, or takes it out", () => {
    const body = `Read the guide:\n${LINK_TOKEN}\n\n#B2B`;
    expect(fillLink(body, "https://x.com/?a=1")).toBe("Read the guide:\nhttps://x.com/?a=1\n\n#B2B");
    expect(fillLink(body, null)).toBe("Read the guide:\n\n#B2B");
    expect(fillLink(`Read it here ${LINK_TOKEN} today`, null)).toBe("Read it here  today");
    expect(fillLink("No link here", null)).toBe("No link here");
    expect(fillLink(`A\n\n${LINK_TOKEN}\n\nB`, null)).toBe("A\n\nB");
  });
});

describe("parseGenerateInput", () => {
  const ok = (body: Record<string, unknown>) => {
    const r = parseGenerateInput(body, voice, dec);
    if (!r.ok) throw new Error(r.error);
    return r.input;
  };

  it("reads a full request", () => {
    expect(
      ok({
        platform: "linkedin",
        topic: "  Why B2B video needs a funnel ",
        points: "Point one\n\n\n\nPoint two",
        link: "https://example.com/video",
        campaign: "",
        pillars: ["outcome-led", "Made up", 4],
        count: 2,
      })
    ).toEqual({
      platform: "linkedin",
      topic: "Why B2B video needs a funnel",
      points: "Point one\n\nPoint two",
      linkUrl: "https://example.com/video",
      campaign: "2026_q4_b2b_video_needs_funnel",
      pillars: ["Outcome-led"],
      count: 2,
    });
  });

  it("has no campaign without a link and defaults to 3 drafts", () => {
    const input = ok({ platform: "facebook", topic: "Hello", campaign: "ignored", count: 9 });
    expect(input.linkUrl).toBeNull();
    expect(input.campaign).toBeNull();
    expect(input.count).toBe(3);
    expect(ok({ platform: "facebook", topic: "Hello", link: "https://a.com", campaign: "My Campaign" }).campaign).toBe("My_Campaign");
  });

  it("explains what's wrong", () => {
    expect(parseGenerateInput({ platform: "x", topic: "t" }, voice, dec)).toEqual({ ok: false, error: "Pick LinkedIn or Facebook." });
    expect(parseGenerateInput({ platform: "linkedin", topic: "  " }, voice, dec)).toEqual({ ok: false, error: "Enter a topic." });
    expect(parseGenerateInput({ platform: "linkedin", topic: "t".repeat(501) }, voice, dec)).toMatchObject({ ok: false });
    expect(parseGenerateInput({ platform: "linkedin", topic: "t", points: "p".repeat(2001) }, voice, dec)).toMatchObject({ ok: false });
    expect(parseGenerateInput({ platform: "linkedin", topic: "t", link: "nope" }, voice, dec)).toMatchObject({ ok: false });
  });
});

describe("briefText", () => {
  const input: GenerateInput = {
    platform: "linkedin",
    topic: "Why B2B video needs a funnel",
    points: "We cut cost per lead for [client].",
    linkUrl: "https://example.com/video",
    campaign: "c",
    pillars: ["Outcome-led"],
    count: 3,
  };

  it("gives Claude the platform, the voice and the topic", () => {
    const text = briefText({
      input,
      voice: { ...voice, tone: "Plain and confident", samplePost: "Sample post", authorName: "Jordan Ellis", authorHeadline: "Founder" },
      client: { name: "Apollo Studio", domain: "apollo.example" },
    });
    expect(text).toContain("Write 3 different drafts of a LinkedIn post.");
    expect(text).toContain(PLATFORMS.linkedin.guidance);
    expect(text).toContain("Client: Apollo Studio (apollo.example)");
    expect(text).toContain("Posting as: Jordan Ellis, Founder");
    expect(text).toContain("Messaging pillars: Outcome-led | Pipeline-first | No jargon");
    expect(text).toContain("Lean on these pillars: Outcome-led");
    expect(text).toContain("Avoid: synergy, game-changer, best in class");
    expect(text).toContain('"""\nSample post\n"""');
    expect(text).toContain("Key points to include:\nWe cut cost per lead");
    expect(text).toContain("Link: https://example.com/video (write {{link}} where it goes)");
  });

  it("leaves out what isn't set", () => {
    const text = briefText({ input: { ...input, count: 1, linkUrl: null, points: "", pillars: [] }, voice: EMPTY_VOICE, client: { name: "Acme", domain: null } });
    expect(text).toContain("Write 1 draft of a LinkedIn post.");
    expect(text).toContain("Client: Acme\n");
    expect(text).toContain("Messaging pillars: none set");
    expect(text).not.toContain("Avoid:");
    expect(text).not.toContain("Posting as");
    expect(text).not.toContain("Key points");
    expect(text).toContain("Link: none");
  });
});

describe("parseDrafts", () => {
  const reply = [
    "<angle>Contrarian take</angle>",
    "<post>",
    "Stop making films.",
    "",
    "Make a **funnel** instead.",
    "{{ LINK }}",
    "</post>",
    "<pillars>Outcome-led | Pipeline-first</pillars>",
    "",
    "<angle>Short story</angle>",
    "<post>",
    "Last year a client asked us for a brand film.",
    "</post>",
    "<pillars>none</pillars>",
  ].join("\n");

  it("reads each draft's angle, text and pillars", () => {
    expect(parseDrafts(reply)).toEqual([
      { angle: "Contrarian take", body: `Stop making films.\n\nMake a funnel instead.\n${LINK_TOKEN}`, pillars: ["Outcome-led", "Pipeline-first"], complete: true },
      { angle: "Short story", body: "Last year a client asked us for a brand film.", pillars: [], complete: true },
    ]);
  });

  it("reads a reply part way through", () => {
    const partial = parseDrafts(`${reply}\n<angle>How-to</angle>\n<post>\nStep one: pick the </po`);
    expect(partial).toHaveLength(3);
    expect(partial[2]).toEqual({ angle: "How-to", body: "Step one: pick the", pillars: [], complete: false });
    expect(parseDrafts("<angle>Half</angle>\n<po")).toEqual([]);
    expect(parseDrafts("<angle>A</angle><post>Text <pillars>X</pillars>")[0]).toMatchObject({ body: "Text", complete: false });
  });

  it("copes with a missing angle or pillars tag", () => {
    expect(parseDrafts("<post>Only text</post>")).toEqual([{ angle: "", body: "Only text", pillars: [], complete: true }]);
    expect(parseDrafts("Sure! Here you go")).toEqual([]);
  });

  it("matches pillar names to the voice", () => {
    expect(matchPillars(["outcome-led", "Pipeline", "Something else", "Outcome-led"], voice.pillars)).toEqual(["Outcome-led", "Pipeline-first"]);
    expect(matchPillars(["No"], voice.pillars)).toEqual([]);
  });

  it("strips markdown but keeps hashtags", () => {
    expect(cleanBody("## Heading\n**Bold** and __strong__\r\n\r\n\r\n#B2B #video  ")).toBe("Heading\nBold and strong\n\n#B2B #video");
  });
});

describe("what's in a post", () => {
  it("finds hashtags, not URL fragments or numbers", () => {
    expect(hashtagsIn("#one two #Two_3\n#über https://x.com/#frag a#b #42 &#39;")).toEqual(["#one", "#Two_3", "#über"]);
  });

  it("finds links without trailing punctuation", () => {
    expect(urlsIn("See https://x.com/a?b=1. And (http://y.org/z), done")).toEqual(["https://x.com/a?b=1", "http://y.org/z"]);
  });

  it("finds placeholders", () => {
    expect(placeholdersIn("We grew [result] for [client name], TBD. [result]")).toEqual(["[result]", "[client name]", "TBD"]);
  });

  it("splits a post for the preview", () => {
    expect(previewSegments("Hi #B2B see https://x.com/a. [name]")).toEqual([
      { kind: "text", text: "Hi " },
      { kind: "tag", text: "#B2B" },
      { kind: "text", text: " see " },
      { kind: "link", text: "https://x.com/a" },
      { kind: "text", text: ". " },
      { kind: "placeholder", text: "[name]" },
    ]);
    expect(previewSegments("#start")).toEqual([{ kind: "tag", text: "#start" }]);
  });

  it("folds at about where see more cuts in", () => {
    const long = "word ".repeat(100).trim();
    const li = foldPreview(long, "linkedin", "desktop");
    expect(li.folded).toBe(true);
    expect(li.shown.length).toBeLessThanOrEqual(210);
    expect(li.shown.endsWith("word")).toBe(true);
    expect(foldPreview(long, "linkedin", "phone").shown.length).toBeLessThanOrEqual(140);
    expect(foldPreview(long, "facebook", "desktop").shown.length).toBeLessThanOrEqual(477);
    expect(foldPreview("Short post", "linkedin", "phone")).toEqual({ shown: "Short post", folded: false });
    // LinkedIn also stops after 3 lines.
    expect(foldPreview("One\n\nTwo\nThree\nFour", "linkedin", "desktop")).toEqual({ shown: "One\n\nTwo", folded: true });
    expect(foldPreview("One\nTwo\nThree\n", "linkedin", "desktop")).toEqual({ shown: "One\nTwo\nThree\n", folded: false });
    expect(foldPreview("One\nTwo\nThree\nFour", "facebook", "desktop").folded).toBe(false);
  });
});

describe("checkDraft", () => {
  const link = "https://example.com/?utm_source=linkedin&utm_medium=social&utm_campaign=c&utm_content=li_x";
  const levels = (items: ReturnType<typeof checkDraft>) => Object.fromEntries(items.map((i) => [i.id, i.level]));

  it("passes a good post", () => {
    const items = checkDraft({ body: `Short hook.\n\nBody.\n${LINK_TOKEN}\n\n#B2B #video`, platform: "linkedin", avoid: voice.avoid, link });
    expect(levels(items)).toEqual({ length: "ok", hook: "ok", avoid: "ok", hashtags: "ok", link: "ok" });
    expect(checkSummary(items)).toEqual({ level: "ok", label: "All checks pass" });
    expect(items.find((i) => i.id === "hashtags")?.label).toBe("2 hashtags");
  });

  it("flags what the app can measure", () => {
    const body = `${"A very long opening line ".repeat(8)}\nWe love Synergy and best   in class work. [result] https://other.com/page **bold**\n#a #b #c #d #e #f`;
    const items = checkDraft({ body, platform: "linkedin", avoid: voice.avoid, link });
    expect(levels(items)).toEqual({
      length: "ok",
      hook: "warn",
      avoid: "fail",
      hashtags: "warn",
      link: "warn",
      untagged: "warn",
      placeholders: "warn",
      markdown: "warn",
    });
    expect(items.find((i) => i.id === "avoid")?.detail).toBe("synergy, best in class");
    expect(items.find((i) => i.id === "untagged")?.detail).toBe("other.com/page: visits from it won't be credited to this post.");
    expect(checkSummary(items)).toEqual({ level: "fail", label: "1 to fix, 6 warnings" });
  });

  it("checks length against the platform", () => {
    expect(checkDraft({ body: "x".repeat(3001), platform: "linkedin", avoid: [], link: null })[0]).toMatchObject({ id: "length", level: "fail" });
    expect(checkDraft({ body: "x".repeat(3001), platform: "facebook", avoid: [], link: null })[0]).toMatchObject({ id: "length", level: "ok" });
    expect(checkDraft({ body: "   ", platform: "facebook", avoid: [], link: null })[0]).toMatchObject({ id: "length", level: "fail" });
  });

  it("knows a link spot without a link, and a tagged link written out", () => {
    expect(levels(checkDraft({ body: `Hi\n${LINK_TOKEN}`, platform: "facebook", avoid: [], link: null })).link).toBe("warn");
    expect(levels(checkDraft({ body: `Hi\n${link}`, platform: "facebook", avoid: [], link })).link).toBe("ok");
    expect(levels(checkDraft({ body: "Hi", platform: "facebook", avoid: [], link: null })).link).toBeUndefined();
    expect(levels(checkDraft({ body: "Hi https://a.com/?utm_source=x", platform: "facebook", avoid: [], link: null })).untagged).toBeUndefined();
  });

  it("matches avoided words as whole words, ignoring case", () => {
    expect(avoidedWordsIn("Synergistic GAME-CHANGER", ["synergy", "game-changer"])).toEqual(["game-changer"]);
    expect(avoidedWordsIn("a c++ fan", ["c++"])).toEqual(["c++"]);
    expect(avoidedWordsIn("anything", [" "])).toEqual([]);
  });

  it("sums up warnings", () => {
    expect(checkSummary([{ id: "a", level: "warn", label: "" }])).toEqual({ level: "warn", label: "1 warning" });
    expect(checkSummary([{ id: "a", level: "fail", label: "" }, { id: "b", level: "fail", label: "" }])).toEqual({ level: "fail", label: "2 to fix" });
  });
});

describe("draftsCsv", () => {
  it("exports each draft with its tagged link filled in", () => {
    const d: SavedDraft = {
      id: "1",
      generationId: null,
      platform: "linkedin",
      topic: "Video",
      angle: "Story",
      body: `Hi\n${LINK_TOKEN}`,
      pillars: ["Outcome-led", "No jargon"],
      linkUrl: "https://example.com",
      campaign: "c",
      utmContent: "li_video_abcde",
      status: "approved",
      createdBy: "a@example.com",
      createdAt: "2026-12-01T00:00:00Z",
      updatedBy: "b@example.com",
      updatedAt: "2026-12-02T00:00:00Z",
      approvedBy: "b@example.com",
      approvedAt: "2026-12-02T00:00:00Z",
    };
    const [row] = draftsCsv([d]);
    const tagged = "https://example.com?utm_source=linkedin&utm_medium=social&utm_campaign=c&utm_content=li_video_abcde";
    expect(row.Status).toBe("Approved");
    expect(row.Platform).toBe("LinkedIn");
    expect(row.Post).toBe(`Hi\n${tagged}`);
    expect(row["Tagged link"]).toBe(tagged);
    expect(row["Pillars (Claude's read)"]).toBe("Outcome-led | No jargon");
    expect(draftsCsv([{ ...d, linkUrl: null, status: "draft" }])[0]).toMatchObject({ Status: "Draft", Post: "Hi", "Tagged link": "" });
  });
});
