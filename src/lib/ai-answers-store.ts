// Ask AI answers (migration 20261007_ai_answers.sql). Server-only: every read
// and write goes through the service role, always filtered by owner and client.
import { createAdminClient } from "@/lib/supabase/admin";

// The table or its newest column doesn't exist yet: a migration hasn't been run.
export class AiSetupError extends Error {
  constructor() {
    super(
      "Ask AI needs its table. Run supabase/migrations/20261007_ai_answers.sql and 20261008_ai_answers_card.sql in Supabase."
    );
    this.name = "AiSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new AiSetupError();
  throw error;
}

export type AiAnswerRow = {
  id: string;
  owner_id: string;
  client_id: string;
  parent_id: string | null;
  cache_key: string;
  // The dashboard card it was asked on (null: before the chat).
  widget_id: string | null;
  metric: string;
  start_date: string;
  end_date: string;
  filters: string;
  question: string | null;
  answer: string;
  status: "ok" | "refused" | "cut";
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | string;
  asked_by: string | null;
  created_at: string;
};

// Every read selects widget_id, so a missing migration shows up before any AI call.
const COLUMNS =
  "id, owner_id, client_id, parent_id, cache_key, widget_id, metric, start_date, end_date, filters, question, answer, status, model, input_tokens, output_tokens, cost_usd, asked_by, created_at";

// The newest answer saved under a cache key.
export async function latestAnswer(ownerId: string, clientId: string, cacheKey: string): Promise<AiAnswerRow | null> {
  const { data, error } = await createAdminClient()
    .from("ai_answers")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("cache_key", cacheKey)
    .eq("status", "ok")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  check(error);
  return (data as AiAnswerRow | null) ?? null;
}

export async function getAnswer(ownerId: string, clientId: string, id: string): Promise<AiAnswerRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await createAdminClient()
    .from("ai_answers")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  return (data as AiAnswerRow | null) ?? null;
}

// One card's chat with one set of filters: its latest answers, newest first.
export async function listCardAnswers(
  ownerId: string,
  clientId: string,
  widgetId: string,
  filters: string
): Promise<AiAnswerRow[]> {
  const { data, error } = await createAdminClient()
    .from("ai_answers")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("widget_id", widgetId)
    .eq("filters", filters)
    .eq("status", "ok")
    .order("created_at", { ascending: false })
    .limit(30);
  check(error);
  return (data ?? []) as AiAnswerRow[];
}

// What the account's answers cost since `sinceIso` (every client, every status).
export async function spendSince(ownerId: string, sinceIso: string): Promise<number> {
  const admin = createAdminClient();
  let total = 0;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("ai_answers")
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

export async function saveAnswer(row: Omit<AiAnswerRow, "id" | "created_at">): Promise<AiAnswerRow> {
  const { data, error } = await createAdminClient().from("ai_answers").insert(row).select(COLUMNS).single();
  check(error);
  return data as AiAnswerRow;
}
