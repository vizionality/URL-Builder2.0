// Content: on-brand LinkedIn and Facebook posts drafted with Claude. Pure
// helpers shared by the routes and the page (unit-tested): the platforms, the
// brand voice, UTM tagging, Claude's brief and its drafts, the "see more"
// fold and the checklist.
import { buildUtmUrl, isValidHttpUrl } from "@/lib/utm";

export type Platform = "linkedin" | "facebook";
export const PLATFORM_IDS: Platform[] = ["linkedin", "facebook"];

export type PlatformSpec = {
  id: Platform;
  label: string;
  name: string;
  // The platform's own limit on a post.
  maxChars: number;
  // About where "see more" cuts in, in characters (third-party estimates).
  fold: { desktop: number; phone: number };
  // LinkedIn also cuts after this many lines.
  foldLines: number | null;
  // The opening line should fit within this to show on phones.
  hookChars: number;
  // More hashtags than this is flagged.
  maxHashtags: number;
  utmSource: string;
  // What Claude is told about the platform.
  guidance: string;
};

export const PLATFORMS: Record<Platform, PlatformSpec> = {
  linkedin: {
    id: "linkedin",
    label: "LinkedIn post",
    name: "LinkedIn",
    maxChars: 3000,
    fold: { desktop: 210, phone: 140 },
    foldLines: 3,
    hookChars: 140,
    maxHashtags: 5,
    utmSource: "linkedin",
    guidance:
      'LinkedIn shows about the first 140 characters on phones (about 210 on desktop, and at most 3 lines) before "see more", so the first line has to earn the click on its own. Aim for 600 to 1,300 characters, in short paragraphs of one or two sentences. End with up to 3 relevant hashtags.',
  },
  facebook: {
    id: "facebook",
    label: "Facebook post",
    name: "Facebook",
    maxChars: 63206,
    fold: { desktop: 477, phone: 125 },
    foldLines: null,
    hookChars: 125,
    maxHashtags: 3,
    utmSource: "facebook",
    guidance:
      'Facebook shows about the first 125 characters on phones before "See more", so put the key message first. Keep it short and conversational, under about 500 characters. Use at most 2 hashtags, or none.',
  },
};

export function isPlatform(v: unknown): v is Platform {
  return v === "linkedin" || v === "facebook";
}

export const UTM_MEDIUM = "social";
// Where a post's tagged link goes. Kept in the saved text so a change to the
// link or campaign reaches every place it's used.
export const LINK_TOKEN = "{{link}}";

export const MAX_TOPIC = 500;
export const MAX_POINTS = 2000;
export const MAX_BODY = 10_000;
export const MAX_LINK = 2000;
export const MAX_CAMPAIGN = 100;
export const MAX_DRAFT_COUNT = 3;
export const MAX_DRAFTS_PER_CLIENT = 500;

// ---------------------------------------------------------------------------
// Text from people

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

// One line: whitespace collapsed, trimmed, at most `max` characters.
export function cleanLine(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(CONTROL, "").replace(/\s+/g, " ").trim().slice(0, max);
}

// Several lines: Windows line ends and stray control characters gone, no
// trailing spaces, at most one blank line in a row, at most `max` characters.
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

// A list from an array, or from text split on commas and line breaks: each
// item one trimmed line, empties and repeats (ignoring case) dropped.
export function cleanList(v: unknown, maxItems: number, maxChars: number): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\n]/) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const s = cleanLine(item, maxChars);
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

// "#B2B Marketing" -> "#B2BMarketing"; "" when nothing is left.
export function normalizeHashtag(s: string): string {
  const word = s.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
  return word ? `#${word}` : "";
}

// ---------------------------------------------------------------------------
// Brand voice

export type Voice = {
  pillars: string[];
  tone: string;
  avoid: string[];
  hashtags: string[];
  samplePost: string;
  authorName: string;
  authorHeadline: string;
};

export const VOICE_LIMITS = {
  pillars: 8,
  pillarChars: 60,
  tone: 1000,
  avoid: 40,
  avoidChars: 40,
  hashtags: 10,
  hashtagChars: 50,
  samplePost: 3000,
  authorName: 80,
  authorHeadline: 120,
} as const;

export const EMPTY_VOICE: Voice = {
  pillars: [],
  tone: "",
  avoid: [],
  hashtags: [],
  samplePost: "",
  authorName: "",
  authorHeadline: "",
};

export function cleanVoice(raw: unknown): Voice {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const L = VOICE_LIMITS;
  const hashtags: string[] = [];
  for (const h of cleanList(r.hashtags, L.hashtags * 3, L.hashtagChars)) {
    const tag = normalizeHashtag(h).slice(0, L.hashtagChars);
    if (tag.length > 1 && !hashtags.some((x) => x.toLowerCase() === tag.toLowerCase())) hashtags.push(tag);
    if (hashtags.length >= L.hashtags) break;
  }
  return {
    pillars: cleanList(r.pillars, L.pillars, L.pillarChars),
    tone: cleanText(r.tone, L.tone),
    avoid: cleanList(r.avoid, L.avoid, L.avoidChars),
    hashtags,
    samplePost: cleanText(r.samplePost, L.samplePost),
    authorName: cleanLine(r.authorName, L.authorName),
    authorHeadline: cleanLine(r.authorHeadline, L.authorHeadline),
  };
}

export function hasVoice(v: Voice): boolean {
  return Boolean(v.pillars.length || v.tone || v.avoid.length || v.hashtags.length || v.samplePost);
}

// ---------------------------------------------------------------------------
// Campaigns, utm_content and the tagged link

const STOP_WORDS = new Set(
  "a an and are as at be but by for from how in into is it its of on or our so that the their this to vs was what when where which who why with your you".split(" ")
);

// Lowercase words joined by underscores, as the Campaign Creator writes them.
export function campaignSlug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// The topic's first few meaningful words: "Why B2B video needs a funnel" -> "b2b_video_needs_funnel".
function topicWords(topic: string, words: number, maxChars: number): string {
  const all = campaignSlug(topic).split("_").filter(Boolean);
  const kept = all.filter((w) => !STOP_WORDS.has(w));
  let out = "";
  for (const w of (kept.length ? kept : all).slice(0, words)) {
    const next = out ? `${out}_${w}` : w;
    if (next.length > maxChars) break;
    out = next;
  }
  return out;
}

// The Campaign Creator's format, year_quarter_initiative: 2026_q4_b2b_video_needs_funnel.
export function defaultCampaign(topic: string, now: Date): string {
  const quarter = Math.floor(now.getUTCMonth() / 3) + 1;
  return `${now.getUTCFullYear()}_q${quarter}_${topicWords(topic, 4, 40) || "social"}`;
}

// A campaign as typed, with spaces as underscores (a link can't hold spaces).
export function cleanCampaign(v: unknown): string {
  return cleanLine(v, MAX_CAMPAIGN * 2).replace(/\s+/g, "_").slice(0, MAX_CAMPAIGN);
}

// Five base-36 characters from random bytes.
export function randomTag(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < 5; i++) out += ((bytes[i % bytes.length] ?? 0) % 36).toString(36);
  return out;
}

// Each draft's own utm_content: li_b2b_video_needs_k3x9q.
export function utmContentFor(platform: Platform, topic: string, tag: string): string {
  const prefix = platform === "linkedin" ? "li" : "fb";
  const words = topicWords(topic, 3, 24);
  return [prefix, words, tag].filter(Boolean).join("_");
}

export type LinkCheck = { ok: true; url: string | null } | { ok: false; error: string };

// A link to tag: a full http(s) address without spaces or UTM tags of its own.
export function checkLink(v: unknown): LinkCheck {
  const url = typeof v === "string" ? v.trim() : "";
  if (!url) return { ok: true, url: null };
  if (/\s/.test(url)) return { ok: false, error: "Remove spaces from the link." };
  if (url.length > MAX_LINK) return { ok: false, error: "That link is too long." };
  if (!isValidHttpUrl(url)) return { ok: false, error: "Enter the full link, starting with https://" };
  if (/[?&]utm_[a-z]+=/i.test(url)) {
    return { ok: false, error: "That link already has UTM tags. Use the page's plain link: each draft gets its own tags." };
  }
  return { ok: true, url };
}

// The link a post uses: the page's link with utm_source (the platform),
// utm_medium=social, utm_campaign and the draft's utm_content.
export function taggedLink(o: { linkUrl: string | null; platform: Platform; campaign: string | null; utmContent: string }): string | null {
  if (!o.linkUrl || !o.campaign) return null;
  const r = buildUtmUrl({
    baseUrl: o.linkUrl,
    source: PLATFORMS[o.platform].utmSource,
    medium: UTM_MEDIUM,
    campaign: o.campaign,
    content: o.utmContent,
  });
  return r.ok ? r.url : null;
}

// The post as it's copied: {{link}} becomes the tagged link. Without a link
// it goes, with its line when nothing else is on it.
export function fillLink(body: string, link: string | null): string {
  if (link) return body.split(LINK_TOKEN).join(link);
  if (!body.includes(LINK_TOKEN)) return body;
  const out: string[] = [];
  for (const line of body.split("\n")) {
    if (!line.includes(LINK_TOKEN)) {
      out.push(line);
      continue;
    }
    const rest = line.split(LINK_TOKEN).join("").replace(/\s+$/, "");
    if (rest.trim()) out.push(rest);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------------------------------------------------------------------------
// The request to write drafts

export type GenerateInput = {
  platform: Platform;
  topic: string;
  points: string;
  linkUrl: string | null;
  campaign: string | null;
  // The brand's pillars to lean on (none: Claude picks).
  pillars: string[];
  count: number;
};

export function parseGenerateInput(
  body: Record<string, unknown>,
  voice: Voice,
  now: Date
): { ok: true; input: GenerateInput } | { ok: false; error: string } {
  if (!isPlatform(body.platform)) return { ok: false, error: "Pick LinkedIn or Facebook." };
  const topic = cleanLine(body.topic, MAX_TOPIC * 4);
  if (!topic) return { ok: false, error: "Enter a topic." };
  if (topic.length > MAX_TOPIC) return { ok: false, error: `Keep the topic under ${MAX_TOPIC} characters.` };
  const points = cleanText(body.points, MAX_POINTS * 4);
  if (points.length > MAX_POINTS) return { ok: false, error: `Keep the key points under ${MAX_POINTS.toLocaleString("en-US")} characters.` };
  const link = checkLink(body.link);
  if (!link.ok) return link;
  const campaign = link.url ? cleanCampaign(body.campaign) || defaultCampaign(topic, now) : null;
  const wanted = Array.isArray(body.pillars) ? body.pillars : [];
  const pillars = voice.pillars.filter((p) => wanted.some((w) => typeof w === "string" && w.trim().toLowerCase() === p.toLowerCase()));
  const n = Number(body.count);
  const count = Number.isInteger(n) && n >= 1 && n <= MAX_DRAFT_COUNT ? n : MAX_DRAFT_COUNT;
  return { ok: true, input: { platform: body.platform, topic, points, linkUrl: link.url, campaign, pillars, count } };
}

// ---------------------------------------------------------------------------
// Claude's brief

export const SYSTEM_PROMPT = `You write social media posts for a marketing agency's clients, in each client's brand voice.

Rules:
- Write plain text, exactly as it should appear on the platform: no markdown, no asterisks for bold or italics, no headings. Short paragraphs and line breaks are fine.
- Never invent facts, numbers, results, quotes, names, dates or offers. Use only what the brief gives you. Where a specific detail would help but isn't given, write a placeholder in square brackets, such as [result] or [client name], for the team to fill in.
- Never use a word or phrase from the brief's "Avoid" list, in any form.
- Don't use em dashes. Use emoji only if the brand's sample post does, and then sparingly.
- Each draft takes a clearly different angle on the topic (for example a short story, a contrarian point, a practical how-to, a question to the reader). Don't open two drafts the same way.
- Open with a line that works on its own: the platform hides the rest behind "see more".
- If the brief has a link, write {{link}} exactly once, on its own line, where it reads naturally (usually near the end). Never write a URL yourself. With no link in the brief, don't mention a link.
- Put hashtags at the very end, on one line.
- Write in the language of the topic.

Reply with only the drafts, each in exactly this form:
<angle>the angle in two to four words</angle>
<post>
the post
</post>
<pillars>the messaging pillars this draft clearly expresses, named exactly as in the brief and separated by " | ", or none</pillars>`;

export function briefText(o: { input: GenerateInput; voice: Voice; client: { name: string; domain: string | null } }): string {
  const { input, voice, client } = o;
  const spec = PLATFORMS[input.platform];
  const lines: string[] = [
    input.count === 1 ? `Write 1 draft of a ${spec.label}.` : `Write ${input.count} different drafts of a ${spec.label}.`,
    spec.guidance,
    "",
    `Client: ${client.name}${client.domain ? ` (${client.domain})` : ""}`,
  ];
  if (voice.authorName) lines.push(`Posting as: ${voice.authorName}${voice.authorHeadline ? `, ${voice.authorHeadline}` : ""}`);
  lines.push("", "Brand voice", `Messaging pillars: ${voice.pillars.length ? voice.pillars.join(" | ") : "none set"}`);
  if (input.pillars.length) lines.push(`Lean on these pillars: ${input.pillars.join(" | ")}`);
  if (voice.tone) lines.push(`Tone: ${voice.tone}`);
  if (voice.avoid.length) lines.push(`Avoid: ${voice.avoid.join(", ")}`);
  if (voice.hashtags.length) lines.push(`Hashtags the brand uses (pick the ones that fit): ${voice.hashtags.join(" ")}`);
  if (voice.samplePost) lines.push(`A post in the brand's voice (match its voice, not its topic):\n"""\n${voice.samplePost}\n"""`);
  lines.push("", `Topic: ${input.topic}`);
  if (input.points) lines.push(`Key points to include:\n${input.points}`);
  lines.push(input.linkUrl ? `Link: ${input.linkUrl} (write {{link}} where it goes)` : "Link: none");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Claude's drafts

export type ParsedDraft = { angle: string; body: string; pillars: string[]; complete: boolean };

// Claude's reply as drafts, also part way through (the last draft may still be
// coming in: complete is false until its </post>).
export function parseDrafts(text: string): ParsedDraft[] {
  const opens: { start: number; content: number }[] = [];
  const re = /<post>/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) opens.push({ start: m.index, content: m.index + m[0].length });
  const out: ParsedDraft[] = [];
  opens.forEach((p, i) => {
    const segment = text.slice(p.content, i + 1 < opens.length ? opens[i + 1].start : text.length);
    const close = segment.search(/<\/post>/i);
    let body = close === -1 ? segment : segment.slice(0, close);
    if (close === -1) {
      // Still coming in: drop a half-written tag at the end, and anything
      // from a tag that should only come after the post.
      body = body.replace(/<[^>\n]*$/, "");
      const stray = body.search(/<\/?(angle|pillars)>/i);
      if (stray !== -1) body = body.slice(0, stray);
    }
    const after = close === -1 ? "" : segment.slice(close);
    const pm = /<pillars>([\s\S]*?)(?:<\/pillars>|<angle>|$)/i.exec(after);
    const before = text.slice(i === 0 ? 0 : opens[i - 1].content, p.start);
    const angles = [...before.matchAll(/<angle>([\s\S]*?)<\/angle>/gi)];
    out.push({
      angle: cleanLine(angles.length ? angles[angles.length - 1][1] : "", 80),
      body: cleanBody(body),
      pillars: pm ? splitPillars(pm[1]) : [],
      complete: close !== -1,
    });
  });
  return out;
}

function splitPillars(s: string): string[] {
  return s
    .split(/\||\n/)
    .map((x) => cleanLine(x, 80).replace(/^["'*\s-]+|["'*.\s]+$/g, ""))
    .filter((x) => x && x.toLowerCase() !== "none");
}

// Claude's pillar names, as the brand voice spells them (unknown names go).
export function matchPillars(names: string[], pillars: string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    const n = name.toLowerCase();
    const hit =
      pillars.find((p) => p.toLowerCase() === n) ??
      pillars.find((p) => n.length >= 3 && (p.toLowerCase().includes(n) || n.includes(p.toLowerCase())));
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

// What Claude wrote, as the platform should show it: no markdown bold or
// headings, the link spot spelled one way, tidy line breaks.
export function cleanBody(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\{\{\s*link\s*\}\}/gi, LINK_TOKEN)
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/__([^_\n]+?)__/g, "$1")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// What's in a post

export function hashtagsIn(text: string): string[] {
  return [...text.matchAll(/(?:^|[^\p{L}\p{N}_&#/])(#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu)].map((m) => m[1]);
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;

// Links in the text, without punctuation that ends the sentence.
export function urlsIn(text: string): string[] {
  return [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?)\]}]+$/, ""));
}

export function placeholdersIn(text: string): string[] {
  const found = [...text.matchAll(/\[[^\[\]\n]{1,60}\]/g)].map((m) => m[0]);
  for (const m of text.matchAll(/\b(TBD|TBC|lorem ipsum)\b/gi)) found.push(m[0]);
  return [...new Set(found)];
}

// What shows before "see more": the post up to about the fold (and, on
// LinkedIn, at most 3 lines), cut at a word.
export function foldPreview(text: string, platform: Platform, view: "desktop" | "phone"): { shown: string; folded: boolean } {
  const spec = PLATFORMS[platform];
  const limit = spec.fold[view];
  if (spec.foldLines) {
    let end = -1;
    for (let i = 0; i < spec.foldLines; i++) {
      end = text.indexOf("\n", end + 1);
      if (end === -1) break;
    }
    if (end !== -1 && end <= limit && text.slice(end).trim()) return { shown: text.slice(0, end).trimEnd(), folded: true };
  }
  if (text.length <= limit) return { shown: text, folded: false };
  let cut = Math.max(text.lastIndexOf(" ", limit), text.lastIndexOf("\n", limit));
  if (cut < limit * 0.6) cut = limit;
  return { shown: text.slice(0, cut).trimEnd(), folded: true };
}

export type Segment = { kind: "text" | "link" | "tag" | "placeholder"; text: string };

// The post split into plain text, links, hashtags and placeholders, for the preview.
export function previewSegments(text: string): Segment[] {
  const re = /(\bhttps?:\/\/[^\s<>"'`]+)|((?:^|(?<=[^\p{L}\p{N}_&#/]))#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)|(\[[^\[\]\n]{1,60}\])/gu;
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    let token = m[0];
    let end = (m.index ?? 0) + token.length;
    if (m[1]) {
      const trimmed = token.replace(/[.,;:!?)\]}]+$/, "");
      end -= token.length - trimmed.length;
      token = trimmed;
    }
    const start = m.index ?? 0;
    if (start > last) out.push({ kind: "text", text: text.slice(last, start) });
    out.push({ kind: m[1] ? "link" : m[2] ? "tag" : "placeholder", text: token });
    last = end;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

// ---------------------------------------------------------------------------
// The checklist: what the app can measure

export type CheckLevel = "ok" | "warn" | "fail";
export type CheckItem = { id: string; level: CheckLevel; label: string; detail?: string };

const fmt = (n: number) => n.toLocaleString("en-US");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Words and phrases from the avoid list that the text uses, as listed.
export function avoidedWordsIn(text: string, avoid: string[]): string[] {
  return avoid.filter((w) => {
    const term = w.trim();
    if (!term) return false;
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "iu").test(text);
  });
}

export function checkDraft(o: {
  body: string;
  platform: Platform;
  avoid: string[];
  // The draft's tagged link, when it has one.
  link: string | null;
}): CheckItem[] {
  const spec = PLATFORMS[o.platform];
  const text = fillLink(o.body, o.link);
  const items: CheckItem[] = [];
  const length = [...text].length;
  if (!text.trim()) items.push({ id: "length", level: "fail", label: "The post is empty" });
  else if (length > spec.maxChars) {
    items.push({ id: "length", level: "fail", label: `Too long for ${spec.name}`, detail: `${fmt(length)} characters. ${spec.name} allows ${fmt(spec.maxChars)}.` });
  } else {
    items.push({ id: "length", level: "ok", label: `${fmt(length)} characters`, detail: `Within ${spec.name}'s ${fmt(spec.maxChars)}.` });
  }

  const first = text.trim().split("\n")[0] ?? "";
  if (first) {
    const n = [...first].length;
    items.push(
      n > spec.hookChars
        ? { id: "hook", level: "warn", label: 'Opening line runs past "see more"', detail: `Phones show about the first ${spec.hookChars} characters. The first line is ${fmt(n)}.` }
        : { id: "hook", level: "ok", label: 'Opening line fits before "see more"', detail: `${fmt(n)} characters. Phones show about ${spec.hookChars}.` }
    );
  }

  if (o.avoid.length) {
    const used = avoidedWordsIn(text, o.avoid);
    items.push(used.length ? { id: "avoid", level: "fail", label: "Uses words to avoid", detail: used.join(", ") } : { id: "avoid", level: "ok", label: "No words to avoid" });
  }

  const tags = hashtagsIn(text).length;
  items.push(
    tags > spec.maxHashtags
      ? { id: "hashtags", level: "warn", label: `${tags} hashtags`, detail: `Keep to ${spec.maxHashtags} or fewer on ${spec.name}.` }
      : { id: "hashtags", level: "ok", label: tags ? `${tags} hashtag${tags === 1 ? "" : "s"}` : "No hashtags" }
  );

  if (o.link) {
    items.push(
      o.body.includes(LINK_TOKEN) || text.includes(o.link)
        ? { id: "link", level: "ok", label: "Link tagged with UTMs" }
        : { id: "link", level: "warn", label: "The tagged link isn't in the post", detail: "Use Insert link to add it where it should go." }
    );
  } else if (o.body.includes(LINK_TOKEN)) {
    items.push({ id: "link", level: "warn", label: "The post has a spot for a link, but no link", detail: "Add a link, or take {{link}} out." });
  }
  const untagged = urlsIn(text).filter((u) => u !== o.link && !/[?&]utm_source=/i.test(u));
  if (untagged.length) {
    items.push({
      id: "untagged",
      level: "warn",
      label: untagged.length === 1 ? "A link without UTM tags" : `${untagged.length} links without UTM tags`,
      detail: `${untagged.map((u) => u.replace(/^https?:\/\//i, "")).join(", ")}: visits from ${untagged.length === 1 ? "it" : "them"} won't be credited to this post.`,
    });
  }

  const holes = placeholdersIn(text);
  if (holes.length) items.push({ id: "placeholders", level: "warn", label: "Fill in the placeholders", detail: holes.join(", ") });

  if (/\*\*|__|(?:^|\s)\*[^\s*][^*\n]*\*(?=$|[\s.,!?;:])|^#{1,6}[ \t]/m.test(text)) {
    items.push({ id: "markdown", level: "warn", label: "Markdown symbols", detail: `${spec.name} shows asterisks and # headings as typed.` });
  }
  return items;
}

export function checkSummary(items: CheckItem[]): { level: CheckLevel; label: string } {
  const fails = items.filter((i) => i.level === "fail").length;
  const warns = items.filter((i) => i.level === "warn").length;
  if (!fails && !warns) return { level: "ok", label: "All checks pass" };
  const parts = [fails ? `${fails} to fix` : "", warns ? `${warns} warning${warns === 1 ? "" : "s"}` : ""].filter(Boolean);
  return { level: fails ? "fail" : "warn", label: parts.join(", ") };
}

// ---------------------------------------------------------------------------
// Drafts as the page and Export see them

export type GeneratedDraft = { angle: string; body: string; pillars: string[]; utmContent: string };

export type Generation = {
  id: string;
  platform: Platform;
  topic: string;
  linkUrl: string | null;
  campaign: string | null;
  drafts: GeneratedDraft[];
  createdBy: string | null;
  createdAt: string;
};

export type DraftStatus = "draft" | "approved";

export type SavedDraft = {
  id: string;
  generationId: string | null;
  platform: Platform;
  topic: string;
  angle: string;
  body: string;
  pillars: string[];
  linkUrl: string | null;
  campaign: string | null;
  utmContent: string;
  status: DraftStatus;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
};

export function draftLink(d: { linkUrl: string | null; platform: Platform; campaign: string | null; utmContent: string }): string | null {
  return taggedLink({ linkUrl: d.linkUrl, platform: d.platform, campaign: d.campaign, utmContent: d.utmContent });
}

export function draftsCsv(drafts: SavedDraft[]): Record<string, string>[] {
  return drafts.map((d) => {
    const link = draftLink(d);
    return {
      Status: d.status === "approved" ? "Approved" : "Draft",
      Platform: PLATFORMS[d.platform].name,
      Topic: d.topic,
      Angle: d.angle,
      Post: fillLink(d.body, link),
      "Tagged link": link ?? "",
      Link: d.linkUrl ?? "",
      utm_campaign: d.campaign ?? "",
      utm_content: d.utmContent,
      "Pillars (Claude's read)": d.pillars.join(" | "),
      "Created by": d.createdBy ?? "",
      Created: d.createdAt,
      "Updated by": d.updatedBy ?? "",
      Updated: d.updatedAt,
      "Approved by": d.approvedBy ?? "",
      Approved: d.approvedAt ?? "",
    };
  });
}
