// The proxy's check that an account only opens what its plan includes (lib/tiers.ts). Server-only.
//
// Only paths some plan locks reach the database: the pages and routes every plan may use are let through without a
// read. The answer is kept for a minute per signed-in person, so a page full of requests reads once, except an ended
// trial's, so paying opens the account on the next request. A failed read lets the request through: a database hiccup
// must not lock paying accounts out of their own data.
import { createAdminClient } from "@/lib/supabase/admin";
import { getPlanInfo } from "@/lib/google-accounts";
import { lockReason, lockedLabel, mayBeLocked, tierOf, type LockReason, type Tier } from "@/lib/tiers";

const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;
const remembered = new Map<string, { tier: Tier; until: number }>();

// The account's tier, as seen by the signed-in person: a team member's is the owner's.
async function tierFor(userId: string, createdAt: string | undefined): Promise<Tier> {
  const now = Date.now();
  const hit = remembered.get(userId);
  if (hit && hit.until > now) return hit.tier;
  const admin = createAdminClient();
  const { data: member } = await admin.from("team_members").select("owner_id").eq("member_user_id", userId).maybeSingle();
  const ownerId = (member?.owner_id as string | undefined) ?? userId;
  const info = await getPlanInfo(ownerId, ownerId === userId ? createdAt : null, now);
  const tier = tierOf(info.plan, info.trial);
  if (remembered.size >= MAX_ENTRIES) remembered.clear();
  if (tier !== "ended") remembered.set(userId, { tier, until: now + TTL_MS });
  return tier;
}

export type TierGate = { allowed: true } | { allowed: false; reason: LockReason; label: string | null };

// Whether this signed-in person may open `pathname`.
export async function tierGate(userId: string, createdAt: string | undefined, pathname: string): Promise<TierGate> {
  if (!mayBeLocked(pathname)) return { allowed: true };
  try {
    const tier = await tierFor(userId, createdAt);
    const reason = lockReason(pathname, tier);
    if (!reason) return { allowed: true };
    return { allowed: false, reason, label: lockedLabel(pathname, tier) };
  } catch {
    return { allowed: true };
  }
}
