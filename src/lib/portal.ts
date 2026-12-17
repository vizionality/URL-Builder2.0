import { getAppUser } from "@/lib/team";
// Read-only client portals: a share link (random token, optional password)
// that shows one client's dashboards without an account. Server-only.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientParam } from "@/lib/clients";
import { accountPaused } from "@/lib/billing-store";

export type Share = {
  id: string;
  user_id: string;
  client_slug: string;
  token: string;
  password_hash: string | null;
  created_at: string;
  revoked_at: string | null;
};

export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

export function checkPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const got = scryptSync(password, salt, 32);
  const want = Buffer.from(hash, "hex");
  return want.length === got.length && timingSafeEqual(got, want);
}

// Cookie proving the password was entered for this link (changes if the
// password changes).
export function unlockCookieName(share: Pick<Share, "id">): string {
  return `portal_${share.id.replace(/-/g, "")}`;
}
export function unlockCookieValue(share: Pick<Share, "token" | "password_hash">): string {
  return createHash("sha256").update(`${share.token}:${share.password_hash ?? ""}`).digest("hex");
}

// Whether a value can be a portal link's token (newToken's shape).
export function isShareToken(token: string | null | undefined): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(token);
}

export async function getShareByToken(token: string | null | undefined): Promise<Share | null> {
  if (!isShareToken(token)) return null;
  const { data } = await createAdminClient()
    .from("client_shares")
    .select("*")
    .eq("token", token)
    .is("revoked_at", null)
    .maybeSingle();
  return (data as Share) ?? null;
}

export type PortalLink = { id: string; token: string; hasPassword: boolean; createdAt: string };

// A client's active portal links, newest first.
export async function listActiveShares(userId: string, slug: string): Promise<PortalLink[]> {
  const { data, error } = await createAdminClient()
    .from("client_shares")
    .select("id, token, password_hash, created_at")
    .eq("user_id", userId)
    .eq("client_slug", slug)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((s) => ({ id: s.id, token: s.token, hasPassword: Boolean(s.password_hash), createdAt: s.created_at }));
}

export async function isUnlocked(share: Share): Promise<boolean> {
  if (!share.password_hash) return true;
  const c = (await cookies()).get(unlockCookieName(share))?.value;
  return c === unlockCookieValue(share);
}

// Who a data request is for: the signed-in user and the client in the URL,
// or (read-only routes, `share=<token>`) the link's owner and client.
export async function requestUser(
  request: Request,
  { allowShare = false }: { allowShare?: boolean } = {}
): Promise<{ user: { id: string } | null; clientSlug: string | null; viaShare: boolean }> {
  const token = new URL(request.url).searchParams.get("share");
  if (allowShare && token) {
    const share = await getShareByToken(token);
    // A paused account (its subscription ended) shows its client nothing.
    if (share && (await isUnlocked(share)) && !(await accountPaused(share.user_id))) {
      return { user: { id: share.user_id }, clientSlug: share.client_slug, viaShare: true };
    }
    return { user: null, clientSlug: null, viaShare: true };
  }
  const user = await getAppUser();
  return { user: user ? { id: user.id } : null, clientSlug: clientParam(request), viaShare: false };
}
