// Server-side client (agency) records. Each client has its own GA4 property
// and Search Console site; the Google login stays in ga4_connections.
import { createAdminClient } from "@/lib/supabase/admin";
import { isSlug, uniqueSlug } from "@/lib/client-slug";
import { canSeeClient } from "@/lib/roles";
import { getAppUser } from "@/lib/team";
import { UNNAMED_CLIENT, isNonprofit, profileOf } from "@/lib/onboarding";

// A team member limited to some clients only sees those (when the request is
// theirs; portal links and background reads pass through). If the signed-in
// person can't be looked up, no client is visible: never all of them.
async function allowedFor(userId: string): Promise<string[] | null> {
  let me;
  try {
    me = await getAppUser();
  } catch {
    return [];
  }
  return me && me.id === userId ? me.clients : null;
}

export type ClientRecord = {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  property_id: string | null;
  property_name: string | null;
  gsc_site_url: string | null;
  // The Google logins the property and the Search Console site come from.
  google_account_id: string | null;
  gsc_google_account_id: string | null;
  // Only admins (and the owner) change a locked client's dashboard layout.
  layout_locked?: boolean;
  // Whether the client's bot filter rules apply to reports.
  bot_filter_enabled?: boolean;
  // An admin let Claude see the client's Google Ads images when it picks
  // images for campaign plans (migration 20261215_claude_ads_images.sql; the
  // column is missing until it runs).
  claude_ads_images?: boolean;
  // What kind of organization it is (migration 20261219_client_profile.sql;
  // missing until it runs): lib/onboarding.ts reads them with profileOf.
  org_types?: string[];
  main_org_type?: string | null;
  sector?: string | null;
  // The tracking template the Campaign Audit expects the client's Google Ads
  // accounts to use; null for the app's default (migration
  // 20261221_campaign_audit.sql; missing until it runs).
  audit_tracking_template?: string | null;
};

export const CLAUDE_ADS_IMAGES_MIGRATION = "20261215_claude_ads_images.sql";

const COLUMNS = "*";
type ClientFields = Partial<
  Pick<
    ClientRecord,
    | "name"
    | "domain"
    | "property_id"
    | "property_name"
    | "gsc_site_url"
    | "google_account_id"
    | "gsc_google_account_id"
    | "layout_locked"
    | "bot_filter_enabled"
    | "claude_ads_images"
    | "org_types"
    | "main_org_type"
    | "sector"
    | "audit_tracking_template"
  >
>;

// The user's clients, oldest first. A user with none gets one, seeded from
// their current GA4 / Search Console selection, so client URLs always work.
export async function listClients(userId: string): Promise<ClientRecord[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("clients")
    .select(COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  if (data && data.length > 0) {
    const allowed = await allowedFor(userId);
    return (data as ClientRecord[]).filter((c) => canSeeClient(allowed, c.slug));
  }
  const { data: conn } = await admin
    .from("ga4_connections")
    .select("property_id, property_name, gsc_site_url")
    .eq("user_id", userId)
    .maybeSingle();
  const name = (conn?.property_name as string | null) || UNNAMED_CLIENT;
  const { data: account } = await admin
    .from("google_accounts")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const first = await createClientRecord(userId, name, {
    google_account_id: (account?.id as string | undefined) ?? null,
    gsc_google_account_id: (account?.id as string | undefined) ?? null,
    property_id: (conn?.property_id as string | null) ?? null,
    property_name: (conn?.property_name as string | null) ?? null,
    gsc_site_url: (conn?.gsc_site_url as string | null) ?? null,
  });
  return [first];
}

export async function getClientBySlug(userId: string, slug: string | null | undefined): Promise<ClientRecord | null> {
  if (!isSlug(slug)) return null;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("clients")
    .select(COLUMNS)
    .eq("user_id", userId)
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const allowed = await allowedFor(userId);
  return canSeeClient(allowed, slug) ? (data as ClientRecord) : null;
}

// Whether any of the account's clients is a nonprofit (Onboarding), for the plan cards. Only reads: an account
// without clients gets none here. False when it can't be read.
export async function hasNonprofitClient(userId: string): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().from("clients").select(COLUMNS).eq("user_id", userId);
    if (error) return false;
    return (data as ClientRecord[]).some((c) => isNonprofit(profileOf(c)));
  } catch {
    return false;
  }
}

// A client by its id, for a link that already names it (a campaign plan's
// review link): whoever holds the link sees it, so it isn't limited to the
// clients the signed-in person can see.
export async function getClientForLink(userId: string, id: string): Promise<ClientRecord | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await createAdminClient().from("clients").select(COLUMNS).eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as ClientRecord | null) ?? null;
}

export async function createClientRecord(
  userId: string,
  name: string,
  fields: Omit<ClientFields, "name"> = {}
): Promise<ClientRecord> {
  const admin = createAdminClient();
  const { data: existing } = await admin.from("clients").select("slug").eq("user_id", userId);
  const slug = uniqueSlug(name, (existing ?? []).map((r) => r.slug as string));
  const { data, error } = await admin
    .from("clients")
    .insert({ user_id: userId, slug, name: name.trim().slice(0, 80) || "Client", ...fields })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return data as ClientRecord;
}

export async function updateClient(
  userId: string,
  slug: string,
  fields: ClientFields
): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("clients")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("slug", slug);
  if (error) throw error;
}

// The client named by a request's `client` query param (set by the browser's
// api() helper on every client-scoped call).
export function clientParam(request: Request): string | null {
  return new URL(request.url).searchParams.get("client");
}
