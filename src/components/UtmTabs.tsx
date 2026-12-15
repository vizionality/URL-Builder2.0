"use client";

import { PageTabs } from "@/components/PageTabs";
import { UTM_TABS } from "@/lib/nav";

// The UTM Builder's tabs (Single URL, Bulk Builder, Campaign Creator, UTM
// Options), under the header of each of the four pages.
export function UtmTabs() {
  return <PageTabs label="UTM Builder pages" tabs={UTM_TABS} tour="utm-tabs" />;
}
