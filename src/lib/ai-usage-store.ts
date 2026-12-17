// AI calls without a table of their own (migration 20261013_ai_usage.sql):
// Campaign Creator's initiative suggestions, the monthly reports' summaries
// and Campaign Plans' drafting, imports, rewrites and fixes.
// One row per Claude call with its cost, so the monthly AI budget counts them.
// Server-only: the service role.
import { createAdminClient } from "@/lib/supabase/admin";

// The table doesn't exist yet: the migration hasn't been run.
export class AiUsageSetupError extends Error {
  constructor() {
    super("AI usage needs its table. Run supabase/migrations/20261013_ai_usage.sql in Supabase.");
    this.name = "AiUsageSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new AiUsageSetupError();
  throw error;
}

export type AiUsageRow = {
  owner_id: string;
  user_id: string | null;
  feature: "initiative_suggestions" | "dashboard_chart" | "competitor_phrases" | "report_summary" | "plan_outline" | "plan_copy" | "plan_rewrite" | "plan_fix" | "plan_images" | "meta_explain";
  status: "ok" | "refused" | "cut";
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
};

export async function recordAiUsage(row: AiUsageRow): Promise<void> {
  const { error } = await createAdminClient().from("ai_usage").insert(row);
  check(error);
}

// What the account's other AI calls cost since `sinceIso`.
export async function usageSpendSince(ownerId: string, sinceIso: string): Promise<number> {
  const admin = createAdminClient();
  let total = 0;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("ai_usage")
      .select("cost_usd")
      .eq("owner_id", ownerId)
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: true })
      .range(from, from + 999);
    check(error);
    const rows = (data ?? []) as { cost_usd: number | string }[];
    for (const r of rows) {
      const n = Number(r.cost_usd);
      if (Number.isFinite(n)) total += n;
    }
    if (rows.length < 1000) return total;
  }
}
