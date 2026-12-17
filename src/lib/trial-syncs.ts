// Which accounts the nightly syncs skip: those whose 30-day trial has ended (lib/trial.ts). Their free plan keeps only
// the GA4 dashboard and the UTM Builder, which read Google Analytics live, so syncing their Google Ads, Meta and
// donation accounts would spend the shared Google Ads API budget and the platforms' rate limits on pages they can't
// open. Opening an account up (a user_plans row) starts its syncs again the next night. Server-only.
import { getPlanInfo } from "@/lib/google-accounts";

// The owners among `ownerIds` whose trial has ended. A failed plan read keeps the owner syncing: a database hiccup
// must not stop a paying account's data.
export async function endedTrialOwners(ownerIds: Iterable<string>, now = Date.now()): Promise<Set<string>> {
  const unique = [...new Set(ownerIds)];
  const ended = new Set<string>();
  await Promise.all(
    unique.map(async (id) => {
      const info = await getPlanInfo(id, null, now).catch(() => null);
      if (info?.trial?.expired) ended.add(id);
    })
  );
  return ended;
}

// `rows` without those whose owner's trial has ended, and how many were left out.
export async function withoutEndedTrials<T>(rows: T[], ownerOf: (row: T) => string): Promise<{ rows: T[]; paused: number }> {
  const ended = await endedTrialOwners(rows.map(ownerOf));
  const kept = rows.filter((r) => !ended.has(ownerOf(r)));
  return { rows: kept, paused: rows.length - kept.length };
}
