"use client";

import { use } from "react";
import { PlanPage } from "@/components/campaign-plans/PlanPage";

// One campaign plan. A fresh page per plan, so nothing (the open tab, an
// editor) carries over from the plan before. `?tab=review` opens on the
// client review (the daily email and the Needs you bar link there).
export default function CampaignPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = use(params);
  const { tab } = use(searchParams);
  return <PlanPage key={id} id={id} initialTab={tab === "review" ? "review" : "plan"} />;
}
