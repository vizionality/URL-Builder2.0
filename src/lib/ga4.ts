"use client";

import { api } from "@/lib/client-scope";
import { addDays, todayUtc } from "@/lib/dates";
import { useEffect, useState } from "react";

// The reports /api/ga4/report runs: sessions by campaign (Campaign Sessions)
// and campaign x source x medium (UTM Options' Import from GA4).
export type Ga4ReportType = "campaign-sessions" | "utm-breakdown";

// GA4 uses parenthesized placeholders like "(direct)", "(not set)", "(organic)"
// and "(none)" for traffic with no real UTM value. Those aren't UTM options.
function isRealUtmValue(value: string): boolean {
  const v = value.trim();
  return v !== "" && !v.startsWith("(");
}

// Pulls the campaign/source/medium breakdown from GA4 and returns the distinct
// real UTM values, ready to merge into UTM Options.
export async function fetchUtmBreakdown(params: {
  startDate: string;
  endDate: string;
}): Promise<{ sources: string[]; mediums: string[]; campaigns: string[] }> {
  const { rows } = await fetchGa4Report({ ...params, reportType: "utm-breakdown" });
  const sources = new Set<string>();
  const mediums = new Set<string>();
  const campaigns = new Set<string>();
  for (const row of rows) {
    const [campaign, source, medium] = row.dimensions;
    if (campaign && isRealUtmValue(campaign)) campaigns.add(campaign.trim());
    if (source && isRealUtmValue(source)) sources.add(source.trim());
    if (medium && isRealUtmValue(medium)) mediums.add(medium.trim());
  }
  return {
    sources: [...sources],
    mediums: [...mediums],
    campaigns: [...campaigns],
  };
}

type Ga4ReportRow = {
  dimensions: string[];
  metrics: string[];
};

async function fetchGa4Report(params: {
  startDate: string;
  endDate: string;
  reportType: Ga4ReportType;
}): Promise<{ rows: Ga4ReportRow[] }> {
  const res = await fetch(api("/api/ga4/report"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error ?? "Failed to fetch GA4 report.");
  }
  return data;
}

// The last `days` days, ending today (UTC).
export function defaultDateRange(days = 28) {
  const endDate = todayUtc();
  return { startDate: addDays(endDate, -(days - 1)), endDate };
}

// GA4 sessions grouped by campaign name (case-insensitive keys), for checking
// whether a given campaign is actually receiving sessions.
export function useGa4CampaignSessions(
  propertyId: string,
  startDate: string,
  endDate: string
) {
  const [state, setState] = useState<{
    loading: boolean;
    error: string | null;
    sessionsByCampaign: Map<string, number> | null;
  }>({ loading: false, error: null, sessionsByCampaign: null });

  useEffect(() => {
    if (!propertyId) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mark loading before the async fetch starts
    setState((s) => ({ ...s, loading: true, error: null }));
    fetchGa4Report({ startDate, endDate, reportType: "campaign-sessions" })
      .then((res) => {
        if (cancelled) return;
        const map = new Map<string, number>();
        for (const row of res.rows) {
          const name = (row.dimensions[0] ?? "").trim();
          if (!name) continue;
          const sessions = Math.round(Number(row.metrics[0] ?? 0));
          map.set(name.toLowerCase(), (map.get(name.toLowerCase()) ?? 0) + sessions);
        }
        setState({ loading: false, error: null, sessionsByCampaign: map });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({
          loading: false,
          error: err instanceof Error ? err.message : "Failed to load GA4 data.",
          sessionsByCampaign: null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [propertyId, startDate, endDate]);

  return state;
}
