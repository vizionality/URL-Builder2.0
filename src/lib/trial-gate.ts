// The proxy's check that a trial account only opens what its trial includes (lib/trial.ts). Server-only.
//
// Only paths a trial might not open reach the database: the pages and routes every trial may use are let through
// without a read. The answer is kept for a minute per signed-in person, so a page full of requests reads once, except
// an ended trial's, so paying opens the account on the next request. A
// failed read lets the request through: a database hiccup must not lock paying accounts out of their own data.
import { createAdminClient } from "@/lib/supabase/admin";
import { getPlanInfo } from "@/lib/google-accounts";
import { trialAllows, type TrialState } from "@/lib/trial";

const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;
const remembered = new Map<string, { trial: TrialState | null; until: number }>();

// The account's trial (null for any other plan), as seen by the signed-in person: a team member's is the owner's.
async function trialFor(userId: string, createdAt: string | undefined): Promise<TrialState | null> {
  const now = Date.now();
  const hit = remembered.get(userId);
  if (hit && hit.until > now) return hit.trial;
  const admin = createAdminClient();
  const { data: member } = await admin.from("team_members").select("owner_id").eq("member_user_id", userId).maybeSingle();
  const ownerId = (member?.owner_id as string | undefined) ?? userId;
  const info = await getPlanInfo(ownerId, ownerId === userId ? createdAt : null, now);
  if (remembered.size >= MAX_ENTRIES) remembered.clear();
  if (!info.trial?.expired) remembered.set(userId, { trial: info.trial, until: now + TTL_MS });
  return info.trial;
}

export type TrialGate = { allowed: true } | { allowed: false; expired: boolean };

// Whether this signed-in person may open `pathname`.
export async function trialGate(userId: string, createdAt: string | undefined, pathname: string): Promise<TrialGate> {
  // Open even in an ended trial: no read needed.
  if (trialAllows(pathname, true)) return { allowed: true };
  try {
    const trial = await trialFor(userId, createdAt);
    if (!trial || trialAllows(pathname, trial.expired)) return { allowed: true };
    return { allowed: false, expired: trial.expired };
  } catch {
    return { allowed: true };
  }
}
