// The only file that reads or writes form_submissions (migration
// 20270105_form_submissions.sql). Server-only, scoped by owner and client.
import { createAdminClient } from "@/lib/supabase/admin";
import { chunked } from "@/lib/db-paging";
import type { FormSource, StoredSubmission, Submission } from "@/lib/form-submissions";

export const FORMS_MIGRATION = "20270105_form_submissions.sql";

export class FormsSetupError extends Error {
  constructor() {
    super(`The form submissions table is missing. Run supabase/migrations/${FORMS_MIGRATION} in Supabase.`);
    this.name = "FormsSetupError";
  }
}

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new FormsSetupError();
  throw error;
}

// Adds or updates submissions (by source and ID).
export async function upsertSubmissions(ownerId: string, clientId: string, source: FormSource, list: Submission[]): Promise<number> {
  const db = createAdminClient();
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const rows = list.filter((s) => !seen.has(s.externalId) && seen.add(s.externalId));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("form_submissions").upsert(
      rows.slice(i, i + 500).map((s) => ({
        owner_id: ownerId,
        client_id: clientId,
        source,
        external_id: s.externalId,
        submitted_at: s.submittedAt,
        form_kind: s.kind,
        form_type: s.formType,
        page_id: s.pageId,
        page_name: s.pageName,
        supporter_key: s.supporterKey,
        new_supporter: s.newSupporter,
        appeal_code: s.appealCode,
        utm_source: s.utm.source,
        utm_medium: s.utm.medium,
        utm_campaign: s.utm.campaign,
        utm_content: s.utm.content,
        utm_term: s.utm.term,
        updated_at: now,
      })),
      { onConflict: "owner_id,client_id,source,external_id" }
    );
    check(error);
  }
  return rows.length;
}

export async function deleteSubmissions(ownerId: string, clientId: string, source: FormSource, ids?: string[]): Promise<void> {
  const db = createAdminClient();
  if (!ids) {
    check((await db.from("form_submissions").delete().eq("owner_id", ownerId).eq("client_id", clientId).eq("source", source)).error);
    return;
  }
  for (const part of chunked(ids)) {
    check((await db.from("form_submissions").delete().eq("owner_id", ownerId).eq("client_id", clientId).eq("source", source).in("external_id", part)).error);
  }
}

const MAX_ROWS = 200_000;

// The client's submissions in [start, end] (days in UTC), 1,000 at a time.
export async function submissionRows(ownerId: string, clientId: string, start: string, end: string): Promise<StoredSubmission[]> {
  const db = createAdminClient();
  const out: StoredSubmission[] = [];
  for (let from = 0; out.length < MAX_ROWS; from += 1000) {
    const { data, error } = await db
      .from("form_submissions")
      .select("submitted_at, form_kind, page_name, supporter_key, new_supporter, appeal_code, utm_source, utm_medium, utm_campaign")
      .eq("owner_id", ownerId)
      .eq("client_id", clientId)
      .gte("submitted_at", `${start}T00:00:00Z`)
      .lte("submitted_at", `${end}T23:59:59.999Z`)
      .order("submitted_at")
      .order("source")
      .order("external_id")
      .range(from, from + 999);
    check(error);
    out.push(...((data ?? []) as StoredSubmission[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function submissionCount(ownerId: string, clientId: string): Promise<number> {
  const { count, error } = await createAdminClient()
    .from("form_submissions")
    .select("external_id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .eq("client_id", clientId);
  check(error);
  return count ?? 0;
}
