import { forbidUnless, getAppUser, type AppUser } from "@/lib/team";
import { NextRequest, NextResponse } from "next/server";
import { DONATION_MIGRATION, cleanEventName } from "@/lib/main-result";
import { PROFILE_MIGRATION, cleanProfile, orgLabel, profileOf, sectorLabel } from "@/lib/onboarding";
import { CLAUDE_ADS_IMAGES_MIGRATION, createClientRecord, getClientBySlug, listClients, updateClient, type ClientRecord } from "@/lib/clients";
import { getGoogleAccount, getPlan } from "@/lib/google-accounts";
import { canAddClient, PLAN_LIMITS } from "@/lib/plans";
import { atLeast } from "@/lib/roles";
import { recordActivity } from "@/lib/activity-store";
import { isJsonRequest } from "@/lib/request-guard";

// The signed-in user's clients (agency mode), and adding one.
export async function GET() {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  try {
    const [clients, plan] = await Promise.all([listClients(user.id), getPlan(user.id)]);
    return NextResponse.json({
      plan,
      canAddClient: canAddClient(plan, clients.length) && atLeast(user.role, "admin"),
      clientLimit: Number.isFinite(PLAN_LIMITS[plan].clients) ? PLAN_LIMITS[plan].clients : null,
      clients: clients.map((c) => ({
        slug: c.slug,
        name: c.name,
        domain: c.domain,
        propertyId: c.property_id,
        propertyName: c.property_name,
        gscSiteUrl: c.gsc_site_url,
        // The main organization type (Onboarding page): UTM Options' starting values.
        mainType: c.main_org_type ?? null,
      })),
    });
  } catch (err) {
    console.error("clients: list failed:", err);
    return NextResponse.json({ error: "Couldn't load clients. Has the clients migration been run?" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  // Team roles: needs at least admin.
  const me = await getAppUser();
  const denied = me ? forbidUnless(me, "admin") : null;
  if (denied) return denied;
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return NextResponse.json({ error: "Name is required." }, { status: 400 });
  const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const domain = str(body.domain);
  try {
    const [plan, existing] = await Promise.all([getPlan(user.id), listClients(user.id)]);
    if (!canAddClient(plan, existing.length)) {
      return NextResponse.json(
        { error: "Your Business plan includes one client. Upgrade to Agency to add more.", code: "plan_limit" },
        { status: 403 }
      );
    }
    // The Google logins must be this user's own.
    const account = await getGoogleAccount(user.id, str(body.googleAccountId));
    const gscAccount = await getGoogleAccount(user.id, str(body.gscGoogleAccountId));
    const c = await createClientRecord(user.id, name, {
      domain,
      google_account_id: account?.id ?? null,
      property_id: account ? str(body.propertyId, 40) : null,
      property_name: account ? str(body.propertyName) : null,
      gsc_google_account_id: gscAccount?.id ?? null,
      gsc_site_url: gscAccount ? str(body.gscSiteUrl, 500) : null,
    });
    recordActivity(user, "clients.created", {}, c);
    return NextResponse.json({ client: { slug: c.slug, name: c.name } });
  } catch (err) {
    console.error("clients: create failed:", err);
    return NextResponse.json({ error: "Couldn't add the client." }, { status: 500 });
  }
}

// Lock or unlock a client's dashboard layout, set what kind of organization it
// is (Onboarding page, `profile`), or let Claude see the client's
// Google Ads images when it picks images for campaign plans (or stop it).
// Admins and the owner, JSON only.
export async function PATCH(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "admin");
  if (denied) return denied;
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Invalid request." }, { status: 415 });
  const body = await req.json().catch(() => ({}));
  const client = await getClientBySlug(me.id, typeof body.slug === "string" ? body.slug : null);
  if (!client) return NextResponse.json({ error: "Unknown client." }, { status: 404 });
  if (typeof body.claudeAdsImages === "boolean") return adsImages(me, client, body.claudeAdsImages);
  if (body.profile !== undefined) return saveProfile(me, client, body.profile);
  if (body.donationEvent !== undefined) return saveDonationEvent(me, client, body.donationEvent);
  if (typeof body.layoutLocked !== "boolean") return NextResponse.json({ error: "layoutLocked is required." }, { status: 400 });
  try {
    await updateClient(me.id, client.slug, { layout_locked: body.layoutLocked });
  } catch (err) {
    console.error("clients: lock failed:", err);
    return NextResponse.json({ error: "Couldn't change the lock. Has the latest migration been run?" }, { status: 500 });
  }
  if (body.layoutLocked !== (client.layout_locked === true)) {
    recordActivity(me, body.layoutLocked ? "clients.locked" : "clients.unlocked", {}, client);
  }
  return NextResponse.json({ ok: true, layoutLocked: body.layoutLocked });
}

async function adsImages(me: AppUser, client: ClientRecord, on: boolean): Promise<NextResponse> {
  // The column is missing until the migration runs.
  if (typeof client.claude_ads_images !== "boolean") {
    return NextResponse.json({ error: `Run supabase/migrations/${CLAUDE_ADS_IMAGES_MIGRATION} in Supabase first.`, code: "setup" }, { status: 503 });
  }
  try {
    await updateClient(me.id, client.slug, { claude_ads_images: on });
  } catch (err) {
    console.error("clients: Google Ads images switch failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't change it. Try again." }, { status: 500 });
  }
  if (on !== client.claude_ads_images) recordActivity(me, on ? "clients.ads_images_on" : "clients.ads_images_off", {}, client);
  return NextResponse.json({ ok: true, claudeAdsImages: on });
}

async function saveProfile(me: AppUser, client: ClientRecord, v: unknown): Promise<NextResponse> {
  const profile = cleanProfile(v);
  if (!profile) return NextResponse.json({ error: "Pick the organization's type." }, { status: 400 });
  // The columns are missing until the migration runs.
  if (!Array.isArray(client.org_types)) {
    return NextResponse.json({ error: `Run supabase/migrations/${PROFILE_MIGRATION} in Supabase first.`, code: "setup" }, { status: 503 });
  }
  try {
    await updateClient(me.id, client.slug, { org_types: profile.types, main_org_type: profile.main, sector: profile.sector });
  } catch (err) {
    console.error("clients: profile save failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't save it. Try again." }, { status: 500 });
  }
  const before = profileOf(client);
  if (JSON.stringify(before) !== JSON.stringify(profile)) {
    recordActivity(me, "clients.profile", { types: profile.types.map(orgLabel), sector: profile.sector ? sectorLabel(profile.sector) : null }, client);
  }
  return NextResponse.json({ ok: true, profile });
}

// The GA4 key event that counts as a donation; null or "" clears it.
async function saveDonationEvent(me: AppUser, client: ClientRecord, v: unknown): Promise<NextResponse> {
  const event = v === null || v === "" ? null : cleanEventName(v);
  if (v !== null && v !== "" && !event) {
    return NextResponse.json({ error: "Use the GA4 event's name: letters, digits and underscores, starting with a letter." }, { status: 400 });
  }
  // The column is missing until the migration runs.
  if (client.donation_event === undefined) {
    return NextResponse.json({ error: `Run supabase/migrations/${DONATION_MIGRATION} in Supabase first.`, code: "setup" }, { status: 503 });
  }
  try {
    await updateClient(me.id, client.slug, { donation_event: event });
  } catch (err) {
    console.error("clients: donation event save failed:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't save it. Try again." }, { status: 500 });
  }
  if (event !== (client.donation_event ?? null)) recordActivity(me, "clients.donation_event", { event }, client);
  return NextResponse.json({ ok: true, donationEvent: event });
}
