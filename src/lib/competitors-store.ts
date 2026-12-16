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
  // From the weekly watch migration (missing before it runs).
  new_ads?: CompetitorAd[] | null;
  new_ads_on?: string | null;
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

export class WatchSetupError extends Error {
  constructor() {
    super("Run supabase/migrations/20261225_competitor_watch.sql in Supabase to turn on the weekly watch.");
    this.name = "WatchSetupError";
  }
}
const missing = (error: { code?: string } | null) => ["42P01", "PGRST205", "PGRST204", "42703"].includes(error?.code ?? "");

// New launches from a refresh, on their own so a refresh still saves before
// the watch migration runs (false then).
export async function saveNewAds(ownerId: string, id: string, ads: CompetitorAd[], on: string): Promise<boolean> {
  const { error } = await createAdminClient()
    .from("competitors")
    .update(ads.length ? { new_ads: ads, new_ads_on: on } : { new_ads: null, new_ads_on: null })
    .eq("owner_id", ownerId)
    .eq("id", id);
  if (missing(error)) return false;
  if (error) throw error;
  return true;
}

// The client's recent launches (for alerts): competitors with new ads on or after the day.
export async function recentLaunches(ownerId: string, clientId: string, since: string): Promise<Pick<CompetitorRow, "id" | "name" | "new_ads" | "new_ads_on">[]> {
  const { data, error } = await createAdminClient()
    .from("competitors")
    .select("id, name, new_ads, new_ads_on")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .gte("new_ads_on", since)
    .limit(MAX_COMPETITORS);
  if (missing(error)) return [];
  if (error) throw error;
  return (data ?? []) as Pick<CompetitorRow, "id" | "name" | "new_ads" | "new_ads_on">[];
}

// The weekly watch: on for a client, or not (null when the migration hasn't run).
export async function watchOn(ownerId: string, clientId: string): Promise<boolean | null> {
  const { data, error } = await createAdminClient()
    .from("competitor_watch")
    .select("client_id")
    .eq("owner_id", ownerId)
    .eq("client_id", clientId)
    .maybeSingle();
  if (missing(error)) return null;
  if (error) throw error;
  return Boolean(data);
}

export async function setWatch(ownerId: string, clientId: string, on: boolean, by: string | null): Promise<void> {
  const admin = createAdminClient();
  const { error } = on
    ? await admin.from("competitor_watch").upsert({ owner_id: ownerId, client_id: clientId, enabled_by_email: by, enabled_at: new Date().toISOString() })
    : await admin.from("competitor_watch").delete().eq("owner_id", ownerId).eq("client_id", clientId);
  if (missing(error)) throw new WatchSetupError();
  if (error) throw error;
}

// Every watched client, across accounts (the weekly cron).
export async function watchedClients(): Promise<{ owner_id: string; client_id: string }[]> {
  const { data, error } = await createAdminClient().from("competitor_watch").select("owner_id, client_id").limit(1000);
  if (missing(error)) return [];
  if (error) throw error;
  return (data ?? []) as { owner_id: string; client_id: string }[];
}

// A refresh: the new list, or (ads null) only the error, keeping the last list.
export async function saveCompetitorAds(ownerId: string, id: string, ads: CompetitorAd[] | null, fetchError: string | null) {
  const patch = ads ? { ads, fetched_at: new Date().toISOString(), fetch_error: fetchError } : { fetch_error: fetchError };
  const { error } = await createAdminClient().from("competitors").update(patch).eq("owner_id", ownerId).eq("id", id);
  check(error);
}
