import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Meta tokens are stored encrypted (AES-256-GCM) with META_TOKEN_KEY, a random
// 32-byte key in base64 kept only in the server's environment. The stored text
// is "v1.<iv>.<tag>.<ciphertext>", each part base64url.

export class MetaKeyError extends Error {
  constructor() {
    super("META_TOKEN_KEY is missing or isn't a 32-byte base64 key.");
    this.name = "MetaKeyError";
  }
}

function key(raw = process.env.META_TOKEN_KEY): Buffer {
  const k = raw ? Buffer.from(raw.trim(), "base64") : Buffer.alloc(0);
  if (k.length !== 32) throw new MetaKeyError();
  return k;
}

export function hasTokenKey(raw = process.env.META_TOKEN_KEY): boolean {
  try {
    key(raw);
    return true;
  } catch {
    return false;
  }
}

export function encryptToken(token: string, raw?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(raw), iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

// Null when the text was changed, made with another key or isn't ours.
export function decryptToken(stored: string, raw?: string): string | null {
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const k = key(raw);
  try {
    const [iv, tag, data] = parts.slice(1).map((p) => Buffer.from(p, "base64url"));
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", k, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
