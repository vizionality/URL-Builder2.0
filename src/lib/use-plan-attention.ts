"use client";

// What needs the signed-in person in Campaign Plans: their plans the client
// asked changes to, approved (to set up) or left comments on, and the launch
// reminders due by today (this device's date), across their clients. One
// shared copy (lib/use-attention.ts) for the sidebar, the phone menu and the
// plans list.
import type { PlanAttention } from "@/lib/campaign-plan-review";
import { localToday } from "@/lib/dates";
import { attentionStore, useAttentionStore } from "@/lib/use-attention";

export type ClientPlanAttention = PlanAttention & { slug: string; name: string };
export type PlansAttention = { total: number; clients: ClientPlanAttention[] };

const store = attentionStore<PlansAttention>(() => `/api/campaign-plans/attention?today=${localToday()}`);

// After a reply, a resolve, a version sent, a status change or a launch step ticked.
export function refreshPlanAttention(): void {
  store.refresh();
}

// Null until loaded, and for people who don't send plans (viewers).
export function usePlanAttention(enabled: boolean): PlansAttention | null {
  return useAttentionStore(store, enabled);
}
