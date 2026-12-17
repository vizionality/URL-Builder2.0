// Where the app's home address sends a signed-out visitor: VizionIQ's page on the agency site. Pure and unit-tested.
export const VIZIONIQ_URL = "https://vizionality.com/vizioniq";

// Campaign details go along, so a visit from an ad or a tagged link is still credited to it. Nothing else does: an
// address can carry a sign-in code, which no other site should get.
const CLICK_IDS = new Set(["gclid", "gbraid", "wbraid", "dclid", "gad_source", "gad_campaignid", "fbclid", "msclkid"]);

export function homeRedirect(params: URLSearchParams): URL {
  const url = new URL(VIZIONIQ_URL);
  for (const [key, value] of params) {
    if (key.startsWith("utm_") || CLICK_IDS.has(key)) url.searchParams.append(key, value);
  }
  return url;
}
