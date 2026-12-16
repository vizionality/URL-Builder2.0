// Competitor Ads storage (`competitors`, migration 20261223_competitors.sql;
// RLS-no-policies, only this file queries it, always with the service role).
import { createAdminClient } from "@/lib/supabase/admin";
import type { CompetitorAd } from "@/lib/competitor-ads";

export const COMPETITORS_MIGRATION = "20261223_competitors.sql";
export const MAX_COMPETITORS = 20;

export class CompetitorsSetupError extends Error {
  constructor() {
    super(`Run supabase/migrations/${COMPETITORS_MIGRATION} in Supabase to turn on Competitor Ads.`);
    this.name = "CompetitorsSetupError";
  }
}

export type CompetitorRow = {
  id: string;
  name: string;
  meta_page_id: string | null;
  meta_page_name: string | null;
  google_advertiser_id: string | null;
  google_domain: string | null;
  ads: CompetitorAd[] | null;
  fetched_at: string | null;
  fetch_error: string | null;
  created_at: string;
};
const COLUMNS = "id, name, meta_page_id, meta_page_name, google_advertiser_id, google_domain, ads, fetched_at, fetch_error, created_at";

function check(error: { code?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new CompetitorsSetupError();
  throw error;
}

export async function listCompetitors(ownerId: string, clientId: string): Promise<CompetitorRow[]> {
  const { data, error } = await createAdminClient()
    .from("competitors")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .order("created_at")
    .limit(MAX_COMPETITORS);
  check(error);
  return (data ?? []) as CompetitorRow[];
}

export async function getCompetitor(ownerId: string, clientId: string, id: string): Promise<CompetitorRow | null> {
  const { data, error } = await createAdminClient()
    .from("competitors")
    .select(COLUMNS)
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .maybeSingle();
  check(error);
  return (data as CompetitorRow | null) ?? null;
}

export async function addCompetitor(
  ownerId: string,
  clientId: string,
  row: Pick<CompetitorRow, "name" | "meta_page_id" | "meta_page_name" | "google_advertiser_id" | "google_domain">,
  addedBy: string | null
): Promise<CompetitorRow> {
  const { data, error } = await createAdminClient()
    .from("competitors")
    .insert({ owner_id: ownerId, client_id: clientId, ...row, added_by_email: addedBy })
    .select(COLUMNS)
    .single();
  check(error);
  return data as CompetitorRow;
}

export async function removeCompetitor(ownerId: string, clientId: string, id: string): Promise<CompetitorRow | null> {
  const { data, error } = await createAdminClient()
    .from("competitors")
    .delete()
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  check(error);
  return (data as CompetitorRow | null) ?? null;
}

// A refresh: the new list, or (ads null) only the error, keeping the last list.
export async function saveCompetitorAds(ownerId: string, id: string, ads: CompetitorAd[] | null, fetchError: string | null) {
  const patch = ads ? { ads, fetched_at: new Date().toISOString(), fetch_error: fetchError } : { fetch_error: fetchError };
  const { error } = await createAdminClient().from("competitors").update(patch).eq("owner_id", ownerId).eq("id", id);
  check(error);
}
