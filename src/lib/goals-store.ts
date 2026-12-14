// Monthly goals per client (migration 20261014_client_goals.sql). Server-only:
// every query goes through the service role, scoped by owner and client.
import { createAdminClient } from "@/lib/supabase/admin";
import type { GoalRow, GoalValues } from "@/lib/goals";

export const GOALS_MIGRATION = "20261014_client_goals.sql";

// The table doesn't exist yet: the migration hasn't been run.
export class GoalsSetupError extends Error {
  constructor() {
    super(`Goals need their table. Run supabase/migrations/${GOALS_MIGRATION} in Supabase.`);
    this.name = "GoalsSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new GoalsSetupError();
  throw error;
}

const COLUMNS = "client_id, month, leads, sessions, ads_spend, ads_cpl, currency, updated_by, updated_at";

type DbRow = {
  client_id: string;
  month: string;
  leads: number | string | null;
  sessions: number | string | null;
  ads_spend: number | string | null;
  ads_cpl: number | string | null;
  currency: string | null;
  updated_by: string | null;
  updated_at: string | null;
};

// bigint and numeric columns may arrive as strings.
const goal = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

function toRow(r: DbRow): GoalRow {
  return {
    month: String(r.month).slice(0, 7),
    leads: goal(r.leads),
    sessions: goal(r.sessions),
    adsSpend: goal(r.ads_spend),
    adsCpl: goal(r.ads_cpl),
    currency: r.currency,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  };
}

// Every saved row of these clients, oldest month first, by client id.
export async function goalRowsByClient(ownerId: string, clientIds: string[]): Promise<Map<string, GoalRow[]>> {
  const out = new Map<string, GoalRow[]>();
  if (!clientIds.length) return out;
  const admin = createAdminClient();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("client_goals")
      .select(COLUMNS)
      .eq("owner_id", ownerId)
      .in("client_id", clientIds)
      .order("client_id")
      .order("month")
      .range(from, from + 999);
    check(error);
    const rows = (data ?? []) as DbRow[];
    for (const r of rows) {
      const list = out.get(r.client_id) ?? [];
      list.push(toRow(r));
      out.set(r.client_id, list);
    }
    if (rows.length < 1000) return out;
  }
}

export async function goalRows(ownerId: string, clientId: string): Promise<GoalRow[]> {
  return (await goalRowsByClient(ownerId, [clientId])).get(clientId) ?? [];
}

// Saves a client's goals from `month` on (one row per client and month), only
// while that month is still the version read (`expected`: its updated_at
// then, null when it had none). False when someone saved it since.
export async function saveGoalRow(
  ownerId: string,
  clientId: string,
  month: string,
  values: GoalValues,
  currency: string | null,
  by: string | null,
  expected: string | null
): Promise<boolean> {
  const fields = {
    leads: values.leads,
    sessions: values.sessions,
    ads_spend: values.adsSpend,
    ads_cpl: values.adsCpl,
    currency,
    updated_by: by,
    updated_at: new Date().toISOString(),
  };
  const table = createAdminClient().from("client_goals");
  if (expected === null) {
    const { error } = await table.insert({ owner_id: ownerId, client_id: clientId, month: `${month}-01`, ...fields });
    // Someone saved this month first.
    if (error?.code === "23505") return false;
    check(error);
    return true;
  }
  const { data, error } = await table
    .update(fields)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("month", `${month}-01`)
    .eq("updated_at", expected)
    .select("client_id");
  check(error);
  return Boolean(data?.length);
}
