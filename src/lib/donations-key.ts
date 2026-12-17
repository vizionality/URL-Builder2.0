// DONATIONS_KEY: 32 random bytes in base64 (`openssl rand -base64 32`), server
// only. It encrypts the donation platforms' API keys (AES-256-GCM, the same
// format as the Meta token) and keys the donor codes (HMAC-SHA256). Changing
// it means pasting the API keys again and starting donor codes over.
import { decryptToken, encryptToken, hasTokenKey } from "@/lib/meta-crypto";

const raw = () => process.env.DONATIONS_KEY;

export const hasDonationsKey = () => hasTokenKey(raw());
export const encryptPlatformKey = (apiKey: string) => encryptToken(apiKey, raw());
export const decryptPlatformKey = (stored: string) => decryptToken(stored, raw());

// The key for donor codes, or null without a valid DONATIONS_KEY.
export function donorSecret(): Buffer | null {
  if (!hasDonationsKey()) return null;
  return Buffer.from((raw() as string).trim(), "base64");
}
