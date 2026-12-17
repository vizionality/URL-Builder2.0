"use client";

import { useClientPath } from "@/lib/client-scope";
import { api } from "@/lib/client-scope";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { usePathname } from "next/navigation";
import { currentClient, useClientList } from "@/lib/use-client-list";
import { splitClientPath } from "@/lib/client-slug";
import { Header } from "@/components/Header";
import { AttributionIcon, DonationsIcon, GoogleAdsIcon, GoogleAnalyticsIcon, MetaIcon, SearchConsoleIcon } from "@/components/integrations/IntegrationIcons";

type Connection = { connected: boolean; propertyId?: string; gscSiteUrl?: string | null };
type AdsStatus = { accounts: { status: string; pending: boolean }[] };
type MetaStatus = { connected: boolean; needsReconnect: boolean; linked: unknown[] };

// Integrations: one tile per platform; each opens its setup page.
export default function IntegrationsPage() {
  const to = useClientPath();
  // Donations is for nonprofit clients only, like its sidebar item.
  const nonprofit = currentClient(useClientList(), splitClientPath(usePathname()).slug)?.nonprofit === true;
  const [conn, setConn] = useState<Connection | null>(null);
  const [ads, setAds] = useState<AdsStatus | null>(null);
  const [meta, setMeta] = useState<MetaStatus | null | false>(null);
  useEffect(() => {
    fetch(api("/api/ga4/connection"))
      .then((r) => r.json())
      .then(setConn)
      .catch(() => setConn({ connected: false }));
    fetch(api("/api/google-ads/status"))
      .then((r) => r.json())
      .then((d) => setAds({ accounts: Array.isArray(d.accounts) ? d.accounts : [] }))
      .catch(() => setAds({ accounts: [] }));
    fetch(api("/api/meta/accounts"))
      .then((r) => (r.ok ? r.json() : false))
      .then(setMeta)
      .catch(() => setMeta(false));
  }, []);

  const tiles = [
    {
      href: to("/integrations/google-analytics"),
      name: "Google Analytics",
      description: "GA4 sessions, users and conversions for the dashboard.",
      Icon: GoogleAnalyticsIcon,
      status: !conn ? null : conn.connected && conn.propertyId ? "Connected" : conn.connected ? "Pick a property" : "Not connected",
    },
    {
      href: to("/integrations/search-console"),
      name: "Google Search Console",
      description: "Clicks, impressions, CTR and position for the SEO Dashboard.",
      Icon: SearchConsoleIcon,
      status: !conn ? null : conn.gscSiteUrl ? "Connected" : conn.connected ? "Pick a site" : "Not connected",
    },
    {
      href: to("/integrations/google-ads"),
      name: "Google Ads",
      description: "Campaign cost, clicks and conversions, synced every night. Read-only.",
      Icon: GoogleAdsIcon,
      status: !ads
        ? null
        : ads.accounts.length === 0
          ? "Not connected"
          : ads.accounts.some((a) => a.status !== "ok")
            ? "Needs attention"
            : ads.accounts.some((a) => a.pending)
              ? "Syncing"
              : "Connected",
    },
    {
      href: to("/integrations/meta-ads"),
      name: "Meta Ads",
      description: "Facebook and Instagram ad spend and results. Read-only.",
      Icon: MetaIcon,
      status: !meta
        ? null
        : !meta.connected
          ? "Not connected"
          : meta.needsReconnect
            ? "Needs attention"
            : meta.linked.length === 0
              ? "Pick ad accounts"
              : "Connected",
    },
    ...(nonprofit
      ? [
          {
            href: to("/integrations/donations"),
            name: "Donations",
            description: "Givebutter, Donorbox and Bloomerang donations and Engaging Networks, EveryAction and Action Network form submissions, synced nightly. Read-only.",
            Icon: DonationsIcon,
            status: null,
          },
        ]
      : []),
    {
      href: to("/integrations/attribution"),
      name: "Attribution tracking",
      description: "One-line GTM snippet for multi-touch attribution of leads and sales.",
      Icon: AttributionIcon,
      status: null,
    },
  ];

  return (
    <>
      <Header title="Integrations" subtitle="Connect external data sources" />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tiles.map(({ href, name, description, Icon, status }) => (
            <Link
              key={href}
              href={href}
              className="group flex items-center gap-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm transition-colors hover:border-green-300 hover:bg-green-50/30"
            >
              <Icon className="h-11 w-11 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-zinc-900">{name}</p>
                <p className="mt-0.5 text-sm text-zinc-500">{description}</p>
                {status && (
                  <span
                    className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                      status === "Connected" ? "bg-green-100 text-green-700" : "bg-zinc-100 text-zinc-600"
                    }`}
                  >
                    {status}
                  </span>
                )}
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-zinc-300 group-hover:text-green-600" />
            </Link>
          ))}
        </div>
      </main>
    </>
  );
}
