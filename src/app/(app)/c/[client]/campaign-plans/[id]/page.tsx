"use client";

import { use } from "react";
import { PlanPage } from "@/components/campaign-plans/PlanPage";

// One campaign plan. A fresh page per plan, so nothing (the open tab, an
// editor) carries over from the plan before.
export default function CampaignPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <PlanPage key={id} id={id} />;
}
