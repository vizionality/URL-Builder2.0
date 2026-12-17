// One read from whichever platform a connection is for.
import type { Credentials, DonationPlatform, Platform } from "@/lib/donations";
import { findEnRegion } from "@/lib/engaging-networks";
import { eaFields } from "@/lib/everyaction";
import { anCheck } from "@/lib/action-network";
import type { PlatformRead } from "@/lib/donation-api";
import { readGivebutter } from "@/lib/givebutter";
import { readDonorbox } from "@/lib/donorbox";
import { readBloomerang } from "@/lib/bloomerang";

export function readPlatform(platform: DonationPlatform, c: Credentials, since: string, donorSecret: Buffer | null, maxPages?: number): Promise<PlatformRead> {
  if (platform === "donorbox") return readDonorbox(c, since, donorSecret, maxPages);
  if (platform === "bloomerang") return readBloomerang(c.apiKey, since, donorSecret, maxPages);
  return readGivebutter(c.apiKey, since, donorSecret, maxPages);
}

// Checks pasted credentials with one page, before they're kept, and gives
// back what to keep (for Engaging Networks, with the region that took it).
export async function testCredentials(platform: Platform, c: Credentials, since: string): Promise<Credentials> {
  if (platform === "engagingnetworks") return { apiKey: c.apiKey, login: await findEnRegion(c.apiKey) };
  // EveryAction: listing the export's fields checks the key and its access to exports.
  if (platform === "actionnetwork") {
    await anCheck(c.apiKey);
    return c;
  }
  if (platform === "everyaction") {
    await eaFields(c);
    return c;
  }
  await readPlatform(platform as DonationPlatform, c, since, null, 1);
  return c;
}
