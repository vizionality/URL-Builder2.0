// Monthly report summaries (migration 20261015_client_reports.sql). Server-only:
// every query goes through the service role, scoped by owner and client.
// updated_at has no trigger: every write sets it, and a save only goes through
// while the summary is as the person last read it.
import { createAdminClient } from "@/lib/supabase/admin";
import type { SavedSummary } from "@/lib/client-report";

export const REPORTS_MIGRATION = "20261015_client_reports.sql";

// The table doesn't exist yet: the migration hasn't been run.
export class ReportsSetupError extends Error {
  constructor() {
    super(`Report summaries need their table. Run supabase/migrations/${REPORTS_MIGRATION} in Supabase.`);
    this.name = "ReportsSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new ReportsSetupError();
  throw error;
}

const COLUMNS = "month, summary, data_through, generated_by, generated_at, edited_by, edited_at, updated_at";

type DbRow = {
  month: string;
  summary: string;
  data_through: string | null;
  generated_by: string | null;
  generated_at: string | null;
  edited_by: string | null;
  edited_at: string | null;
  updated_at: string;
};

const toSummary = (r: DbRow): SavedSummary => ({
  month: String(r.month).slice(0, 7),
  summary: r.summary,
  dataThrough: r.data_through ? String(r.data_through).slice(0, 10) : null,
  generatedBy: r.generated_by,
  generatedAt: r.generated_at,
  editedBy: r.edited_by,
  editedAt: r.edited_at,
  updatedAt: r.updated_at,
});

const day = (month: string) => `${month}-01`;

export async function getSummary(ownerId: string, clientId: string, month: string): Promise<SavedSummary | null> {
  const { data, error } = await createAdminClient()
    .from("client_reports")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("month", day(month))
    .maybeSingle();
  check(error);
  return data ? toSummary(data as DbRow) : null;
}

// Claude's summary (it replaces any edits), or one a person wrote or edited.
export type SummaryWrite =
  | { kind: "generated"; summary: string; dataThrough: string; by: string | null }
  | { kind: "edited"; summary: string; by: string | null };

// Saves a month's summary while it is as last read: `expected` is the
// updatedAt the person read, null when there was none. Null back: someone
// saved or removed it since, and nothing was written.
export async function saveSummary(
  ownerId: string,
  clientId: string,
  month: string,
  s: SummaryWrite,
  expected: string | null
): Promise<SavedSummary | null> {
  const now = new Date().toISOString();
  const fields =
    s.kind === "generated"
      ? { summary: s.summary, data_through: s.dataThrough, generated_by: s.by, generated_at: now, edited_by: null, edited_at: null, updated_at: now }
      : { summary: s.summary, edited_by: s.by, edited_at: now, updated_at: now };
  const admin = createAdminClient();
  if (expected) {
    const { data, error } = await admin
      .from("client_reports")
      .update(fields)
      .eq("owner_id", ownerId)
      .eq("client_id", clientId)
      .eq("month", day(month))
      .eq("updated_at", expected)
      .select(COLUMNS)
      .maybeSingle();
    check(error);
    return data ? toSummary(data as DbRow) : null;
  }
  const { data, error } = await admin
    .from("client_reports")
    .insert({ owner_id: ownerId, client_id: clientId, month: day(month), ...fields })
    .select(COLUMNS)
    .maybeSingle();
  // Someone saved one for this month first.
  if (error?.code === "23505") return null;
  check(error);
  return data ? toSummary(data as DbRow) : null;
}

// Removes a month's summary while it is as last read. False: it changed or
// was already gone.
export async function deleteSummary(ownerId: string, clientId: string, month: string, expected: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("client_reports")
    .delete()
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("month", day(month))
    .eq("updated_at", expected)
    .select("month");
  check(error);
  return Boolean(data?.length);
}
