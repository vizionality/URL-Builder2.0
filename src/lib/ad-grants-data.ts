// Reads one Ad Grants account's state for Ad Grants Health and the alerts
// (lib/anomaly-checks.ts): the months from the synced campaign rows, the
// structure the last sync read and the hand checklist's ticks. Synced data
// only, never a Google Ads request. Server-only.
import { todayIn } from "@/lib/dates";
import { AdsSetupError, grantChecklist, grantStructure, reportRows, type AdsAccountRow } from "@/lib/google-ads-store";
import { adsDataEnd, adsDataStart } from "@/lib/google-ads-report";
import { checklistDue, grantCheck, grantFrom, type ChecklistItem, type GrantCheck } from "@/lib/ad-grants";
import { structureChecks, type StructureState } from "@/lib/ad-grants-structure";

export type GrantData = {
  today: string;
  dataStart: string | null;
  dataEnd: string | null;
  check: GrantCheck;
  structure: StructureState;
  // Null before the 20261218 migration.
  checklist: ChecklistItem[] | null;
};

// A table a later migration adds that isn't there yet reads as "setup".
async function orSetup<T>(p: Promise<T>): Promise<T | "setup"> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof AdsSetupError) return "setup";
    throw e;
  }
}

// `months`: how many months back the check covers (the page shows 13, the
// alerts need this one and the two before).
export async function grantData(ownerId: string, a: AdsAccountRow, months?: number): Promise<GrantData> {
  const today = todayIn(a.time_zone);
  const dataStart = adsDataStart(a.time_zone, a.backfilled_at);
  const dataEnd = adsDataEnd(a.time_zone, a.last_synced_at);
  let from = grantFrom(today, months);
  if (dataStart && dataStart > from) from = dataStart;
  const [rows, saved, ticks] = await Promise.all([
    dataEnd && from <= dataEnd ? reportRows(ownerId, [a.customer_id], from, dataEnd) : [],
    orSetup(grantStructure(ownerId, a.customer_id)),
    orSetup(grantChecklist(ownerId, a.customer_id)),
  ]);
  const structure: StructureState =
    saved === "setup"
      ? { state: "setup" }
      : !saved?.snapshot
        ? { state: "waiting", error: saved?.error ?? null }
        : {
            state: "ok",
            readAt: saved.read_at,
            error: saved.error,
            campaigns: saved.snapshot.campaigns.length,
            checks: structureChecks(saved.snapshot, { usd: a.currency_code === "USD" }),
          };
  return {
    today,
    dataStart,
    dataEnd,
    check: grantCheck(rows, { today, dataStart, dataEnd, count: months }),
    structure,
    checklist: ticks === "setup" ? null : checklistDue(ticks, today),
  };
}
