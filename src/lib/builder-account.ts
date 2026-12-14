import { createHash } from "node:crypto";

// Whose browser copy of the builder data this is: a one-way code from the
// person signed in (never their id itself), which the browser keeps beside its
// copy (lib/storage.ts). Data kept for someone else, as on a shared computer,
// is cleared there before anything is read or uploaded.
export function accountTag(sessionUserId: string): string {
  return createHash("sha256").update(`builder-data:${sessionUserId}`).digest("hex").slice(0, 16);
}
