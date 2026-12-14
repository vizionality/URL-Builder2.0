"use client";

import { use } from "react";
import { PlanPage, isTab } from "@/components/campaign-plans/PlanPage";

// One campaign plan. A fresh page per plan, so nothing (the open tab, an
// editor) carries over from the plan before. `?tab=review` opens on the
// client review and `?tab=launch` on the launch steps (the daily email and the
// Needs you bar link there); `?tab=results` on the plan against what ran.
export default function CampaignPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = use(params);
  const { tab } = use(searchParams);
  return <PlanPage key={id} id={id} initialTab={isTab(tab) ? tab : "plan"} />;
}
