// Where the app's home address sends a signed-out visitor: VizionIQ's page on the agency site, with the campaign
// details of the address they opened. Pure and unit-tested.
import { campaignParams } from "@/lib/campaign-params";

export const VIZIONIQ_URL = "https://vizionality.com/vizioniq";

export function homeRedirect(params: URLSearchParams): URL {
  const url = new URL(VIZIONIQ_URL);
  url.search = campaignParams(params).toString();
  return url;
}
