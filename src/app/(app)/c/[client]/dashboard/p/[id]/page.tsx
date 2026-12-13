"use client";

import { use } from "react";
import { GaDashboard } from "@/components/dashboard/GaDashboard";
import { useDashboardPages } from "@/components/dashboard/DashboardTabs";
import { cleanPages } from "@/lib/dashboard-pages";

// A custom dashboard page: the Google Analytics report with cards of its own,
// picked from the same widget catalog. Its name comes from the client's page
// list (the layout route also gives it, for a browser that hasn't got the
// list yet).
export default function CustomDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [pages] = useDashboardPages();
  const page = cleanPages(pages).find((p) => p.id === id);
  // A fresh dashboard per page, so nothing (undo, filters, the open chat)
  // carries over from the page before.
  return <GaDashboard key={id} customPage={{ id, name: page?.name ?? null }} />;
}
