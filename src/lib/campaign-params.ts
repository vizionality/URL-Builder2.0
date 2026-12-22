// The campaign details in an address: utm_ parameters and ad click IDs. They go along when someone moves on from a
// public page, so the visit is still credited to its ad. Nothing else does: an address can carry a sign-in code, which
// no other page or site should get. Pure and unit-tested.
const CLICK_IDS = new Set(["gclid", "gbraid", "wbraid", "dclid", "gad_source", "gad_campaignid", "fbclid", "msclkid"]);

export function campaignParams(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const [key, value] of params) {
    if (key.startsWith("utm_") || CLICK_IDS.has(key)) out.append(key, value);
  }
  return out;
}

// `href` (a path or a full address, without a query of its own) with the campaign details of `search` added.
export function withCampaign(href: string, search: string): string {
  const query = campaignParams(new URLSearchParams(search)).toString();
  return query ? `${href}?${query}` : href;
}
