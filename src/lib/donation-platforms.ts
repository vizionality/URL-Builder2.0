// One read from whichever platform a connection is for.
import type { Credentials, Platform } from "@/lib/donations";
import type { PlatformRead } from "@/lib/donation-api";
import { readGivebutter } from "@/lib/givebutter";
import { readDonorbox } from "@/lib/donorbox";
import { readBloomerang } from "@/lib/bloomerang";

export function readPlatform(platform: Platform, c: Credentials, since: string, donorSecret: Buffer | null, maxPages?: number): Promise<PlatformRead> {
  if (platform === "donorbox") return readDonorbox(c, since, donorSecret, maxPages);
  if (platform === "bloomerang") return readBloomerang(c.apiKey, since, donorSecret, maxPages);
  return readGivebutter(c.apiKey, since, donorSecret, maxPages);
}

// Checks pasted credentials with one page, before they're kept.
export async function testCredentials(platform: Platform, c: Credentials, since: string): Promise<void> {
  await readPlatform(platform, c, since, null, 1);
}
