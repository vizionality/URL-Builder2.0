import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { createAdminClient } from "@/lib/supabase/admin";
import { linkedAccounts } from "@/lib/google-ads-store";
import { goalRows } from "@/lib/goals-store";
import { profileOf, setupSteps, type SetupState } from "@/lib/onboarding";

// The Onboarding page: the client's organization profile and how far its setup
// has got (each step read from where it's saved; nothing is stored here). Any
// team member who can see the client; share links get nothing. A source that
// can't be read counts as not done.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  const [ads, goals, team] = await Promise.all([
    linkedAccounts(me.id, client.id).catch(() => []),
    goalRows(me.id, client.id).catch(() => []),
    createAdminClient()
      .from("team_members")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", me.id)
      .then(({ count }) => count ?? 0, () => 0),
  ]);
  const row = client as typeof client & { tracking_key?: string | null };
  const state: SetupState = {
    profile: profileOf(client),
    ga4: Boolean(client.property_id),
    searchConsole: Boolean(client.gsc_site_url),
    adsLinked: ads.length,
    adGrantsMarked: ads.filter((a) => a.ad_grants).length,
    trackingKey: row.tracking_key === undefined ? null : Boolean(row.tracking_key),
    teamMembers: team,
    goals: goals.length > 0,
  };
  return NextResponse.json({
    client: { name: client.name, domain: client.domain },
    profile: state.profile,
    // The profile columns are missing until the migration runs.
    profileSetup: Array.isArray(client.org_types),
    // The GA4 key event that counts as a donation; its column is missing
    // until migration 20261221_client_donation_event.sql runs.
    donationEvent: client.donation_event ?? null,
    donationSetup: client.donation_event !== undefined,
    steps: setupSteps(state),
  });
}
