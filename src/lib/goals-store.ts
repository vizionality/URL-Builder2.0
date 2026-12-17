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
// The donation goals (migration 20270104_goals_donations.sql); read without
// them until it runs.
const DONATION_COLUMNS = "raised, new_donors, donations_currency";
// The form goals (migration 20270106_goals_forms.sql).
const FORM_COLUMNS = "form_submissions, new_supporters";
const missingColumn = (e: { code?: string } | null) => ["42703", "PGRST204"].includes(e?.code ?? "");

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
  raised?: number | string | null;
  new_donors?: number | string | null;
  donations_currency?: string | null;
  form_submissions?: number | string | null;
  new_supporters?: number | string | null;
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
    raised: goal(r.raised),
    newDonors: goal(r.new_donors),
    formSubmissions: goal(r.form_submissions),
    newSupporters: goal(r.new_supporters),
    currency: r.currency,
    donationsCurrency: r.donations_currency ?? null,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  };
}

// Every saved row of these clients, oldest month first, by client id.
export async function goalRowsByClient(ownerId: string, clientIds: string[]): Promise<Map<string, GoalRow[]>> {
  const out = new Map<string, GoalRow[]>();
  if (!clientIds.length) return out;
  const admin = createAdminClient();
  // Every column, else without the form goals', else without the donation
  // goals' too (whichever migrations haven't run).
  const tiers = [`${COLUMNS}, ${DONATION_COLUMNS}, ${FORM_COLUMNS}`, `${COLUMNS}, ${DONATION_COLUMNS}`, COLUMNS];
  let tier = 0;
  let columns = tiers[0];
  for (let from = 0; ; from += 1000) {
    const read = () =>
      admin
        .from("client_goals")
        .select(columns)
        .eq("owner_id", ownerId)
        .in("client_id", clientIds)
        .order("client_id")
        .order("month")
        .range(from, from + 999);
    let { data, error } = await read();
    while (missingColumn(error) && tier < tiers.length - 1) {
      columns = tiers[++tier];
      ({ data, error } = await read());
    }
    check(error);
    const rows = (data ?? []) as unknown as DbRow[];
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
  expected: string | null,
  donationsCurrency: string | null = null
): Promise<boolean> {
  const donation = values.raised != null || values.newDonors != null;
  const form = values.formSubmissions != null || values.newSupporters != null;
  const core = {
    leads: values.leads,
    sessions: values.sessions,
    ads_spend: values.adsSpend,
    ads_cpl: values.adsCpl,
    currency,
    updated_by: by,
    updated_at: new Date().toISOString(),
  };
  const withDonations = {
    ...core,
    raised: values.raised ?? null,
    new_donors: values.newDonors ?? null,
    donations_currency: values.raised != null ? donationsCurrency : null,
  };
  const all = { ...withDonations, form_submissions: values.formSubmissions ?? null, new_supporters: values.newSupporters ?? null };
  // Before a goals migration runs, a save without its goals still goes through.
  const tiers: Record<string, unknown>[] = [all];
  if (!form) tiers.push(withDonations);
  if (!form && !donation) tiers.push(core);
  const table = () => createAdminClient().from("client_goals");
  if (expected === null) {
    const insert = (fields: Record<string, unknown>) => table().insert({ owner_id: ownerId, client_id: clientId, month: `${month}-01`, ...fields });
    let { error } = await insert(tiers[0]);
    for (let i = 1; missingColumn(error) && i < tiers.length; i++) ({ error } = await insert(tiers[i]));
    // Someone saved this month first.
    if (error?.code === "23505") return false;
    check(error);
    return true;
  }
  const update = (fields: Record<string, unknown>) =>
    table().update(fields).eq("owner_id", ownerId).eq("client_id", clientId).eq("month", `${month}-01`).eq("updated_at", expected).select("client_id");
  let { data, error } = await update(tiers[0]);
  for (let i = 1; missingColumn(error) && i < tiers.length; i++) ({ data, error } = await update(tiers[i]));
  check(error);
  return Boolean(data?.length);
}
