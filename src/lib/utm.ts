export type UtmFields = {
  baseUrl: string;
  source: string;
  medium: string;
  campaign: string;
  content?: string;
};

export type BuildUtmUrlResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

export function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

// A link found in text, without the punctuation that ends the sentence after
// it ("see https://example.com/a."). A loop, not /[.,)]+$/: that pattern goes
// back over a long run of such characters again and again, so its time grows
// with the square of the run (80,000 characters took 4 seconds).
const LINK_END = new Set([".", ",", ";", ":", "!", "?", ")", "]", "}"]);
export function trimLinkEnd(link: string): string {
  let end = link.length;
  while (end > 0 && LINK_END.has(link[end - 1])) end -= 1;
  return link.slice(0, end);
}

export function buildUtmUrl(fields: UtmFields): BuildUtmUrlResult {
  const baseUrl = fields.baseUrl.trim();
  const source = fields.source.trim();
  const medium = fields.medium.trim();
  const campaign = fields.campaign.trim();
  const content = fields.content?.trim() ?? "";

  if (!baseUrl) {
    return { ok: false, error: "Enter a website URL." };
  }
  // new URL() silently percent-encodes interior spaces during validation, but
  // we assemble the output from the raw string, so a space would survive into
  // the final URL and break it. Reject it with a clear message instead.
  if (/\s/.test(baseUrl)) {
    return { ok: false, error: "Remove spaces from the website URL." };
  }
  if (!isValidHttpUrl(baseUrl)) {
    return { ok: false, error: "Enter a valid http(s) URL." };
  }
  if (!source || !medium || !campaign) {
    return {
      ok: false,
      error: "UTM Source, UTM Medium, and UTM Campaign are required.",
    };
  }

  const params: [string, string][] = [
    ["utm_source", source],
    ["utm_medium", medium],
    ["utm_campaign", campaign],
  ];

  if (content) {
    params.push(["utm_content", content]);
  }

  const queryString = params
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");

  const hashIndex = baseUrl.indexOf("#");
  const fragment = hashIndex === -1 ? "" : baseUrl.slice(hashIndex);
  const beforeFragment = hashIndex === -1 ? baseUrl : baseUrl.slice(0, hashIndex);

  // Choose the separator: "?" when there's no query yet, "&" when a non-empty
  // query already exists, and "" when the base ends in a bare "?" (empty query)
  // so we don't emit a stray leading "&".
  const qIndex = beforeFragment.indexOf("?");
  let separator: string;
  if (qIndex === -1) {
    separator = "?";
  } else if (qIndex === beforeFragment.length - 1) {
    separator = "";
  } else {
    separator = "&";
  }
  const url = `${beforeFragment}${separator}${queryString}${fragment}`;

  return { ok: true, url };
}

// What a utm_content the app stores may look like: lowercase letters, digits,
// "_", "." and "-", up to 80 characters, starting with a letter or digit.
// Content drafts and Media Library uploads each get their own, and GA4 matches
// them ignoring case.
export const UTM_CONTENT_RE = /^[a-z0-9][a-z0-9_.-]{0,79}$/;

export function cleanUtmContent(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return UTM_CONTENT_RE.test(s) ? s : null;
}
