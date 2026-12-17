import { describe, expect, it } from "vitest";
import {
  DRAFT_ACTIONS,
  EMPTY_VOICE,
  LINK_TOKEN,
  MAX_NOTE,
  PLATFORMS,
  actionsFor,
  attentionCounts,
  attentionTotal,
  avoidedWordsIn,
  briefText,
  campaignSlug,
  canEditDraft,
  canTake,
  checkDraft,
  checkLink,
  checkPostUrl,
  checkPostedAt,
  checkSummary,
  cleanBody,
  cleanCampaign,
  cleanList,
  cleanNote,
  cleanText,
  cleanVoice,
  contentLinks,
  defaultCampaign,
  draftsCsv,
  fillLink,
  foldPreview,
  hasVoice,
  hashtagsIn,
  matchPillars,
  mergeVoice,
  normalizeHashtag,
  parseDrafts,
  parseGenerateInput,
  placeholdersIn,
  planChange,
  postBlocker,
  postResults,
  previewSegments,
  randomTag,
  resultsFrom,
  statusAfter,
  statusAfterEdit,
  statusCounts,
  taggedLink,
  urlsIn,
  utmContentFor,
  voiceFieldsText,
  type DraftLinkInput,
  type DraftStatus,
  type GenerateInput,
  type ReviewRights,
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
      facts: " Showrooms in Holliston and Westport.\r\nAuthorized Amarr dealer.  ",
      extra: "ignored",
    });
    expect(v.pillars).toEqual(["Outcome-led", "Pipeline-first", "x".repeat(60)]);
    expect(v.tone).toBe("Plain,\n\nconfident");
    expect(v.avoid).toEqual(["synergy", "game-changer"]);
    expect(v.hashtags).toEqual(["#thoughtleadership", "#b2b"]);
    expect(v.authorName).toBe("Jordan Ellis");
    expect(v.facts).toBe("Showrooms in Holliston and Westport.\nAuthorized Amarr dealer.");
    expect(cleanVoice({ facts: "x".repeat(5000) }).facts).toHaveLength(4000);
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

describe("mergeVoice", () => {
  const base: Voice = { ...voice, tone: "Plain", facts: "Two showrooms." };

  it("puts the editor's changes on the newer voice and keeps the other person's", () => {
    const mine = { ...base, tone: "Plain and warm" };
    const theirs = { ...base, facts: "Two showrooms. Amarr dealer.", hashtags: ["#b2b"] };
    const { voice: merged, clashes } = mergeVoice(base, mine, theirs);
    expect(clashes).toEqual([]);
    expect(merged.tone).toBe("Plain and warm");
    expect(merged.facts).toBe("Two showrooms. Amarr dealer.");
    expect(merged.hashtags).toEqual(["#b2b"]);
  });

  it("lists the parts both changed differently and keeps the editor's there", () => {
    const mine = { ...base, tone: "Warm", pillars: ["Outcome-led"] };
    const theirs = { ...base, tone: "Formal", pillars: ["Outcome-led"] };
    const { voice: merged, clashes } = mergeVoice(base, mine, theirs);
    expect(clashes).toEqual(["tone"]);
    expect(merged.tone).toBe("Warm");
    expect(merged.pillars).toEqual(["Outcome-led"]);
  });

  it("reads the same text with other spacing as unchanged", () => {
    const mine = { ...base, tone: "  Plain  " };
    const theirs = { ...base, tone: "Formal" };
    expect(mergeVoice(base, mine, theirs)).toEqual({ voice: cleanVoice(theirs), clashes: [] });
  });

  it("names the parts in words", () => {
    expect(voiceFieldsText([])).toBe("");
    expect(voiceFieldsText(["tone"])).toBe("tone");
    expect(voiceFieldsText(["tone", "facts"])).toBe("tone and facts about the business");
    expect(voiceFieldsText(["pillars", "tone", "samplePost"])).toBe("messaging pillars, tone and sample post");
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
    expect(text).not.toContain("Facts about");
  });

  it("gives Claude the facts about the business", () => {
    const text = briefText({ input, voice: { ...EMPTY_VOICE, facts: "Founded in 2009. Offices in Boston." }, client: { name: "Apollo Studio", domain: null } });
    expect(text).toContain('Facts about Apollo Studio (the only facts about the business you may use):\n"""\nFounded in 2009. Offices in Boston.\n"""');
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

const savedDraft: SavedDraft = {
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
  submittedBy: "a@example.com",
  submittedById: "user-a",
  submittedAt: "2026-12-01T12:00:00Z",
  submitNote: "First one for the launch",
  reviewedBy: "b@example.com",
  reviewedAt: "2026-12-02T00:00:00Z",
  reviewNote: "Nice",
  approvedBy: "b@example.com",
  approvedAt: "2026-12-02T00:00:00Z",
  postedBy: null,
  postedAt: null,
  postUrl: null,
};

describe("draftsCsv", () => {
  it("exports each draft with its tagged link filled in", () => {
    const d = savedDraft;
    const [row] = draftsCsv([d]);
    const tagged = "https://example.com?utm_source=linkedin&utm_medium=social&utm_campaign=c&utm_content=li_video_abcde";
    expect(row.Status).toBe("Approved");
    expect(row.Platform).toBe("LinkedIn");
    expect(row.Post).toBe(`Hi\n${tagged}`);
    expect(row["Tagged link"]).toBe(tagged);
    expect(row["Pillars (VizionIQ's read)"]).toBe("Outcome-led | No jargon");
    expect(row).toMatchObject({
      "Sent for approval by": "a@example.com",
      "Reviewed by": "b@example.com",
      "Review note": "Nice",
      "Approved by": "b@example.com",
      Posted: "",
      "Sessions (GA4)": "",
    });
    expect(draftsCsv([{ ...d, linkUrl: null, status: "draft" }])[0]).toMatchObject({ Status: "Draft", Post: "Hi", "Tagged link": "" });
  });

  it("names the review states and adds GA4 results to posted drafts", () => {
    const posted: SavedDraft = { ...savedDraft, status: "posted", postedBy: "a@example.com", postedAt: "2026-12-03T09:00:00Z", postUrl: "https://www.linkedin.com/feed/update/1" };
    const results = { "1": { sessions: 12, engagedSessions: 7, keyEvents: 2, days: [] } };
    expect(draftsCsv([posted], results)[0]).toMatchObject({
      Status: "Posted",
      Posted: "2026-12-03T09:00:00Z",
      "Post link": "https://www.linkedin.com/feed/update/1",
      "Sessions (GA4)": "12",
      "Engaged sessions (GA4)": "7",
      "Key events (GA4)": "2",
    });
    // Results only belong to posted drafts.
    expect(draftsCsv([savedDraft], results)[0]["Sessions (GA4)"]).toBe("");
    expect(draftsCsv([{ ...savedDraft, status: "in_review" }])[0].Status).toBe("Waiting for approval");
    expect(draftsCsv([{ ...savedDraft, status: "changes_requested" }])[0].Status).toBe("Changes requested");
    // Approved without being sent for approval.
    expect(draftsCsv([{ ...savedDraft, submittedAt: null }])[0]["Sent for approval by"]).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Approval

const editor: ReviewRights = { canEdit: true, canApprove: false };
const approver: ReviewRights = { canEdit: false, canApprove: true };
const both: ReviewRights = { canEdit: true, canApprove: true };
const nobody: ReviewRights = { canEdit: false, canApprove: false };

describe("review steps", () => {
  it("lets editors send, take back, post and undo posted, and approvers approve or ask for changes", () => {
    expect(actionsFor("draft", editor)).toEqual(["submit"]);
    // A draft nobody sent: only an approver who also writes approves it.
    expect(actionsFor("draft", approver)).toEqual([]);
    expect(actionsFor("draft", both)).toEqual(["submit", "approve"]);
    expect(actionsFor("in_review", editor)).toEqual(["withdraw"]);
    expect(actionsFor("in_review", approver)).toEqual(["approve", "request_changes"]);
    expect(actionsFor("changes_requested", editor)).toEqual(["submit"]);
    expect(actionsFor("changes_requested", approver)).toEqual(["approve"]);
    expect(actionsFor("approved", editor)).toEqual(["post"]);
    expect(actionsFor("approved", approver)).toEqual(["request_changes"]);
    expect(actionsFor("posted", both)).toEqual(["unpost"]);
    expect(actionsFor("posted", approver)).toEqual([]);
    for (const s of ["draft", "in_review", "changes_requested", "approved", "posted"] as DraftStatus[]) expect(actionsFor(s, nobody)).toEqual([]);
  });

  it("knows where each step goes", () => {
    expect(DRAFT_ACTIONS.map(statusAfter)).toEqual(["in_review", "draft", "approved", "changes_requested", "posted", "approved"]);
    expect(canTake("post", "in_review", both)).toBe(false);
    expect(canTake("submit", "approved", both)).toBe(false);
  });

  it("keeps posted drafts as they went out, and takes approvals back on edits", () => {
    expect(canEditDraft("posted", both)).toBe(false);
    expect(canEditDraft("approved", editor)).toBe(true);
    expect(canEditDraft("draft", approver)).toBe(false);
    expect(statusAfterEdit("approved")).toBe("draft");
    expect(statusAfterEdit("in_review")).toBe("in_review");
    expect(statusAfterEdit("changes_requested")).toBe("changes_requested");
  });

  it("won't approve what couldn't be posted", () => {
    expect(postBlocker({ body: "Hi", platform: "linkedin", link: null })).toBeNull();
    expect(postBlocker({ body: LINK_TOKEN, platform: "linkedin", link: null })).toBe("The post is empty.");
    expect(postBlocker({ body: "x".repeat(3001), platform: "linkedin", link: null })).toBe("The post is too long for LinkedIn: 3,001 characters of 3,000.");
    expect(postBlocker({ body: "x".repeat(3001), platform: "facebook", link: null })).toBeNull();
  });

  it("cleans notes", () => {
    expect(cleanNote("  Tighten the opening.\r\n\r\n\r\nThanks  ")).toBe("Tighten the opening.\n\nThanks");
    expect(cleanNote(5)).toBe("");
    expect(cleanNote("x".repeat(MAX_NOTE + 50))).toHaveLength(MAX_NOTE);
  });

  it("checks the live post's link", () => {
    expect(checkPostUrl("")).toEqual({ ok: true, url: null });
    expect(checkPostUrl(" https://www.linkedin.com/feed/update/urn:li:activity:1/?utm_source=share ")).toEqual({
      ok: true,
      url: "https://www.linkedin.com/feed/update/urn:li:activity:1/?utm_source=share",
    });
    expect(checkPostUrl("linkedin.com/post")).toMatchObject({ ok: false });
    expect(checkPostUrl("ftp://example.com/x")).toEqual({ ok: false, error: "The link has to start with https://" });
    expect(checkPostUrl("https://example.com/a b")).toMatchObject({ ok: false });
  });

  it("checks when it was posted", () => {
    const now = new Date("2026-12-12T15:00:00Z");
    expect(checkPostedAt("", now)).toEqual({ ok: true, at: "2026-12-12T15:00:00.000Z" });
    expect(checkPostedAt("2026-12-12T09:30:00Z", now)).toEqual({ ok: true, at: "2026-12-12T09:30:00.000Z" });
    // A few minutes ahead is a clock difference.
    expect(checkPostedAt("2026-12-12T15:04:00Z", now)).toMatchObject({ ok: true });
    expect(checkPostedAt("2026-12-13T09:00:00Z", now)).toEqual({ ok: false, error: "That time hasn't come yet. Mark it once it's live." });
    expect(checkPostedAt("2025-12-01T00:00:00Z", now)).toEqual({ ok: false, error: "Pick a time in the last year." });
    expect(checkPostedAt("soon", now)).toEqual({ ok: false, error: "Pick when it was posted." });
  });
});

describe("planChange", () => {
  const now = new Date("2026-12-12T15:00:00Z");
  const by = { email: "me@example.com", id: "user-me" };
  const next = { body: "A post", platform: "linkedin" as const, link: null };
  const plan = (o: Partial<Parameters<typeof planChange>[0]> & { status?: DraftStatus }) =>
    planChange({
      current: { status: o.status ?? "draft", submittedById: o.current?.submittedById ?? null },
      rights: both,
      edited: false,
      contentChanged: false,
      next,
      action: null,
      by,
      now,
      ...o,
    });

  it("sends for approval with a note, clearing the last decision", () => {
    const p = plan({ action: "submit", note: " Ready when you are " });
    expect(p).toEqual({
      ok: true,
      fields: {
        status: "in_review",
        submittedBy: "me@example.com",
        submittedById: "user-me",
        submittedAt: "2026-12-12T15:00:00.000Z",
        submitNote: "Ready when you are",
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        approvedBy: null,
        approvedAt: null,
      },
      events: [{ kind: "submitted", note: "Ready when you are" }],
    });
    expect(plan({ action: "submit", status: "changes_requested" })).toMatchObject({ ok: true, fields: { status: "in_review", submitNote: null } });
  });

  it("approves, and hands an unsent draft back to the approver to post", () => {
    expect(plan({ action: "approve", status: "in_review", rights: approver, current: { status: "in_review", submittedById: "user-a" } })).toEqual({
      ok: true,
      fields: {
        status: "approved",
        approvedBy: "me@example.com",
        approvedAt: "2026-12-12T15:00:00.000Z",
        reviewedBy: "me@example.com",
        reviewedAt: "2026-12-12T15:00:00.000Z",
        reviewNote: null,
      },
      events: [{ kind: "approved", note: null }],
    });
    expect(plan({ action: "approve", note: "Go" })).toMatchObject({ ok: true, fields: { submittedBy: "me@example.com", submittedById: "user-me", reviewNote: "Go" } });
    // A viewer who approves can't post, so it isn't handed to them; nor do
    // they approve drafts nobody sent.
    const viewer = plan({ action: "approve", status: "changes_requested", rights: approver });
    expect(viewer.ok && viewer.fields && "submittedById" in viewer.fields).toBe(false);
    expect(plan({ action: "approve", rights: approver })).toEqual({ ok: false, status: 409, error: "It hasn't been sent for approval yet." });
  });

  it("asks for changes only with a note, taking an approval back", () => {
    expect(plan({ action: "request_changes", status: "in_review", note: "  " })).toEqual({ ok: false, status: 400, error: "Say what needs to change." });
    expect(plan({ action: "request_changes", status: "approved", note: "Drop the second hashtag" })).toEqual({
      ok: true,
      fields: {
        status: "changes_requested",
        reviewedBy: "me@example.com",
        reviewedAt: "2026-12-12T15:00:00.000Z",
        reviewNote: "Drop the second hashtag",
        approvedBy: null,
        approvedAt: null,
      },
      events: [{ kind: "changes_requested", note: "Drop the second hashtag" }],
    });
  });

  it("marks as posted with the post's link and time, and undoes it", () => {
    expect(plan({ action: "post", status: "approved", postUrl: "https://www.facebook.com/123/posts/456", postedAt: "2026-12-12T10:00:00Z" })).toEqual({
      ok: true,
      fields: { status: "posted", postedBy: "me@example.com", postedAt: "2026-12-12T10:00:00.000Z", postUrl: "https://www.facebook.com/123/posts/456" },
      events: [{ kind: "posted", note: null }],
    });
    expect(plan({ action: "post", status: "approved" })).toMatchObject({ ok: true, fields: { postedAt: "2026-12-12T15:00:00.000Z", postUrl: null } });
    expect(plan({ action: "post", status: "approved", postUrl: "nope" })).toMatchObject({ ok: false, status: 400 });
    expect(plan({ action: "post", status: "approved", postedAt: "2027-01-01T00:00:00Z" })).toMatchObject({ ok: false, status: 400 });
    expect(plan({ action: "unpost", status: "posted" })).toEqual({
      ok: true,
      fields: { status: "approved", postedBy: null, postedAt: null, postUrl: null },
      events: [{ kind: "unposted", note: null }],
    });
    expect(plan({ action: "withdraw", status: "in_review" })).toEqual({ ok: true, fields: { status: "draft" }, events: [{ kind: "withdrawn", note: null }] });
  });

  it("checks rights before anything else", () => {
    expect(plan({ action: "approve", rights: editor })).toEqual({
      ok: false,
      status: 403,
      error: "You can't approve content. An admin can turn that on for you on the Team page.",
    });
    expect(plan({ action: "submit", rights: approver })).toEqual({ ok: false, status: 403, error: "Your role can't change drafts." });
    expect(plan({ edited: true, rights: approver })).toEqual({ ok: false, status: 403, error: "Your role can't edit drafts." });
  });

  it("says when a step no longer fits", () => {
    expect(plan({ action: "submit", status: "in_review" })).toEqual({ ok: false, status: 409, error: "It's already waiting for approval." });
    expect(plan({ action: "approve", status: "approved" })).toEqual({ ok: false, status: 409, error: "It's already approved." });
    expect(plan({ action: "withdraw", status: "approved" })).toEqual({ ok: false, status: 409, error: "It isn't waiting for approval anymore." });
    expect(plan({ action: "request_changes", status: "draft", note: "x" })).toEqual({ ok: false, status: 409, error: "It isn't waiting for approval." });
    expect(plan({ action: "post", status: "in_review" })).toEqual({ ok: false, status: 409, error: "Only approved drafts can be marked as posted." });
    expect(plan({ action: "unpost", status: "approved" })).toEqual({ ok: false, status: 409, error: "It isn't marked as posted." });
    expect(plan({ action: "approve", status: "posted" })).toEqual({ ok: false, status: 409, error: "It's already marked as posted." });
    expect(plan({ edited: true, status: "posted" })).toEqual({ ok: false, status: 409, error: "It's marked as posted. Undo posted to edit it." });
  });

  it("won't send or approve a post that couldn't go out", () => {
    const empty = { body: LINK_TOKEN, platform: "facebook" as const, link: null };
    expect(plan({ action: "submit", next: empty })).toEqual({ ok: false, status: 400, error: "The post is empty." });
    expect(plan({ action: "approve", next: empty })).toEqual({ ok: false, status: 400, error: "The post is empty." });
  });

  it("records edits, and takes an approval back when what gets posted changes", () => {
    expect(plan({ edited: true })).toEqual({ ok: true, fields: null, events: [{ kind: "edited", note: null }] });
    // The topic isn't posted: the approval stays.
    expect(plan({ edited: true, status: "approved" })).toEqual({ ok: true, fields: null, events: [{ kind: "edited", note: null }] });
    expect(plan({ edited: true, contentChanged: true, status: "approved" })).toEqual({
      ok: true,
      fields: { status: "draft", approvedBy: null, approvedAt: null },
      events: [{ kind: "approval_removed", note: null }],
    });
    // Edited and sent again in one go.
    const again = plan({ edited: true, contentChanged: true, status: "approved", action: "submit" });
    expect(again).toMatchObject({ ok: true, fields: { status: "in_review", approvedAt: null } });
    expect(again.ok && again.events.map((e) => e.kind)).toEqual(["approval_removed", "submitted"]);
    // Edited while waiting: still waiting.
    expect(plan({ edited: true, contentChanged: true, status: "in_review" })).toEqual({ ok: true, fields: null, events: [{ kind: "edited", note: null }] });
    // Editing an approved draft and posting it at once doesn't work: it needs approving again.
    expect(plan({ edited: true, contentChanged: true, status: "approved", action: "post" })).toMatchObject({ ok: false, status: 409 });
    expect(plan({})).toEqual({ ok: true, fields: null, events: [] });
  });
});

describe("attentionCounts", () => {
  const rows = [
    { clientId: "c1", status: "in_review" as const, submittedById: "u1" },
    { clientId: "c1", status: "in_review" as const, submittedById: "u2" },
    { clientId: "c1", status: "changes_requested" as const, submittedById: "u1" },
    { clientId: "c2", status: "approved" as const, submittedById: "u1" },
    { clientId: "c2", status: "approved" as const, submittedById: "u2" },
    { clientId: "c2", status: "approved" as const, submittedById: null },
  ];

  it("counts drafts waiting for approvers", () => {
    const m = attentionCounts(rows, { userId: "u9", canEdit: false, canApprove: true });
    expect(Object.fromEntries(m)).toEqual({ c1: { waiting: 2, changes: 0, ready: 0 } });
  });

  it("counts a writer's own drafts that came back or are ready to post", () => {
    const m = attentionCounts(rows, { userId: "u1", canEdit: true, canApprove: false });
    expect(Object.fromEntries(m)).toEqual({ c1: { waiting: 0, changes: 1, ready: 0 }, c2: { waiting: 0, changes: 0, ready: 1 } });
    expect(attentionTotal(m.get("c1")!)).toBe(1);
  });

  it("counts both for someone who writes and approves, and nothing for a viewer", () => {
    const m = attentionCounts(rows, { userId: "u1", canEdit: true, canApprove: true });
    expect(Object.fromEntries(m)).toEqual({ c1: { waiting: 2, changes: 1, ready: 0 }, c2: { waiting: 0, changes: 0, ready: 1 } });
    expect(attentionCounts(rows, { userId: "u1", canEdit: false, canApprove: false }).size).toBe(0);
  });
});

describe("statusCounts", () => {
  it("counts each status", () => {
    expect(statusCounts([{ status: "draft" }, { status: "posted" }, { status: "posted" }])).toEqual({
      all: 3,
      draft: 1,
      in_review: 0,
      changes_requested: 0,
      approved: 0,
      posted: 2,
    });
  });
});

describe("post results", () => {
  it("starts the day before it was posted", () => {
    expect(resultsFrom("2026-12-12T15:00:00Z")).toBe("2026-12-11");
    expect(resultsFrom("2026-01-01T00:30:00Z")).toBe("2025-12-31");
  });

  it("adds up each post's GA4 days from then on, ignoring case", () => {
    const rows = [
      { date: "2026-12-09", key: "li_video_abcde", sessions: 50, engagedSessions: 20, keyEvents: 5 },
      { date: "2026-12-11", key: "li_video_abcde", sessions: 3, engagedSessions: 2, keyEvents: 0 },
      { date: "2026-12-12", key: "LI_Video_ABCDE", sessions: 4, engagedSessions: 3, keyEvents: 1 },
      { date: "2026-12-12", key: "li_video_abcde", sessions: 6, engagedSessions: 4, keyEvents: 1 },
      { date: "2026-12-12", key: "fb_other_zzzzz", sessions: 9, engagedSessions: 9, keyEvents: 9 },
    ];
    const out = postResults(rows, [
      { id: "1", utmContent: "li_video_abcde", postedAt: "2026-12-12T10:00:00Z" },
      { id: "2", utmContent: "fb_quiet_qqqqq", postedAt: "2026-12-12T10:00:00Z" },
    ]);
    expect(out["1"]).toEqual({
      sessions: 13,
      engagedSessions: 9,
      keyEvents: 2,
      days: [
        { date: "2026-12-11", sessions: 3, engagedSessions: 2, keyEvents: 0 },
        { date: "2026-12-12", sessions: 10, engagedSessions: 7, keyEvents: 2 },
      ],
    });
    expect(out["2"]).toEqual({ sessions: 0, engagedSessions: 0, keyEvents: 0, days: [] });
  });
});

describe("contentLinks", () => {
  const draft = (over: Partial<DraftLinkInput>): DraftLinkInput => ({
    id: "d1",
    platform: "linkedin",
    topic: "Fall sale",
    linkUrl: "https://example.com/fall",
    campaign: "2026_q4_fall_sale",
    utmContent: "li_fall_sale_abcde",
    status: "posted",
    postedAt: "2026-12-01T15:00:00+00:00",
    postUrl: "https://www.linkedin.com/feed/update/1",
    ...over,
  });

  it("lists posted drafts with a link, newest first, with the tagged link that went out", () => {
    const out = contentLinks([
      draft({ id: "old", postedAt: "2026-11-02T09:00:00+00:00", utmContent: "li_old_aaaaa" }),
      draft({ id: "new", platform: "facebook", utmContent: "fb_new_bbbbb", postUrl: null }),
    ]);
    expect(out.posts.map((p) => p.id)).toEqual(["new", "old"]);
    expect(out.posts[0]).toEqual({
      id: "new",
      platform: "facebook",
      topic: "Fall sale",
      linkUrl: "https://example.com/fall",
      campaign: "2026_q4_fall_sale",
      utmContent: "fb_new_bbbbb",
      link: "https://example.com/fall?utm_source=facebook&utm_medium=social&utm_campaign=2026_q4_fall_sale&utm_content=fb_new_bbbbb",
      postedAt: "2026-12-01T15:00:00+00:00",
      postUrl: null,
    });
  });

  it("leaves out drafts that aren't posted or have no link, but keeps every utm_content", () => {
    const out = contentLinks([
      draft({ id: "a", status: "approved", utmContent: "li_a_aaaaa" }),
      draft({ id: "b", linkUrl: null, campaign: null, utmContent: "li_b_bbbbb" }),
      draft({ id: "c", postedAt: null, utmContent: "li_c_ccccc" }),
      draft({ id: "d", utmContent: "li_d_ddddd" }),
    ]);
    expect(out.posts.map((p) => p.id)).toEqual(["d"]);
    expect(out.contents).toEqual([
      { utmContent: "li_a_aaaaa", link: "https://example.com/fall?utm_source=linkedin&utm_medium=social&utm_campaign=2026_q4_fall_sale&utm_content=li_a_aaaaa" },
      { utmContent: "li_b_bbbbb", link: null },
      { utmContent: "li_c_ccccc", link: "https://example.com/fall?utm_source=linkedin&utm_medium=social&utm_campaign=2026_q4_fall_sale&utm_content=li_c_ccccc" },
      { utmContent: "li_d_ddddd", link: "https://example.com/fall?utm_source=linkedin&utm_medium=social&utm_campaign=2026_q4_fall_sale&utm_content=li_d_ddddd" },
    ]);
  });
});
