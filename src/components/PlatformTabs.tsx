"use client";

import { PageTabs } from "@/components/PageTabs";

// Google Ads / Meta tabs on the Search Terms and Campaign Audit pages (more
// platforms later). Paths are client-relative.
export const SEARCH_TERMS_TABS = [
  { href: "/search-terms", label: "Google Ads" },
  { href: "/search-terms/meta", label: "Meta" },
] as const;

export const AUDIT_TABS = [
  { href: "/campaign-audit", label: "Google Ads" },
  { href: "/campaign-audit/meta", label: "Meta" },
] as const;

export function PlatformTabs({ tabs }: { tabs: readonly { href: string; label: string }[] }) {
  return <PageTabs label="Ad platforms" tabs={tabs} />;
}
