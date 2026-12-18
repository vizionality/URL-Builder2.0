// The campaigns Create in Google Ads made from a plan (migration
// 20270111_campaign_plan_google_ads.sql): which plan campaign became which
// Google Ads campaign, in which account, who and when. Server-only: every read
// and write goes through the service role, filtered by owner and plan; the
// route checks the plan is the client's first (getPlan).
import { createAdminClient } from "@/lib/supabase/admin";
import { CampaignPlansSetupError, GOOGLE_ADS_MIGRATION } from "@/lib/campaign-plan-store";

const TABLE = "campaign_plan_google_ads";

export type CreatedCampaign = {
  planCampaignId: string;
  customerId: string;
  googleCampaignId: string;
  name: string;
  createdBy: string | null;
  createdAt: string;
};

type Row = {
  plan_campaign_id: string;
  customer_id: string;
  google_campaign_id: string;
  campaign_name: string;
  created_by: string | null;
  created_at: string;
};

function check(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  if (["42P01", "PGRST205", "PGRST204", "42703"].includes(error.code ?? "")) throw new CampaignPlansSetupError(GOOGLE_ADS_MIGRATION);
  throw error;
}

const toCreated = (r: Row): CreatedCampaign => ({
  planCampaignId: r.plan_campaign_id,
  customerId: r.customer_id,
  googleCampaignId: r.google_campaign_id,
  name: r.campaign_name,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

// The plan's campaigns made in Google Ads, oldest first.
export async function createdCampaigns(ownerId: string, planId: string): Promise<CreatedCampaign[]> {
  const { data, error } = await createAdminClient()
    .from(TABLE)
    .select("plan_campaign_id, customer_id, google_campaign_id, campaign_name, created_by, created_at")
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .order("created_at", { ascending: true });
  check(error);
  return ((data ?? []) as Row[]).map(toCreated);
}

// Saves one campaign Google Ads made. False: the plan's campaign was already
// saved (a create that raced another).
export async function saveCreated(
  ownerId: string,
  planId: string,
  c: { planCampaignId: string; customerId: string; googleCampaignId: string; name: string },
  by: { id: string | null; email: string | null },
): Promise<boolean> {
  const { error } = await createAdminClient().from(TABLE).insert({
    plan_id: planId,
    owner_id: ownerId,
    plan_campaign_id: c.planCampaignId,
    customer_id: c.customerId,
    google_campaign_id: c.googleCampaignId,
    campaign_name: c.name.slice(0, 300),
    created_by: by.email?.slice(0, 320) ?? null,
    created_by_id: by.id,
  });
  if (error?.code === "23505") return false;
  check(error);
  return true;
}

// Forgets a campaign (one someone deleted in Google Ads), so it can be made
// again. False: it wasn't saved.
export async function forgetCreated(ownerId: string, planId: string, planCampaignId: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from(TABLE)
    .delete()
    .eq("owner_id", ownerId)
    .eq("plan_id", planId)
    .eq("plan_campaign_id", planCampaignId)
    .select("id");
  check(error);
  return (data ?? []).length > 0;
}
