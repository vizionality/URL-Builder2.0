// Alerts for Competitor Ads' new launches (Anomalies tab, and so the daily
// email): one per competitor and read that found ads it hadn't run before.
// Pure, unit-tested.
import type { Anomaly } from "@/lib/anomalies";
import type { CompetitorAd } from "@/lib/competitor-ads";

export const LAUNCH_ALERT_DAYS = 7;

export function launchAnomalies(rows: { id: string; name: string; new_ads?: CompetitorAd[] | null; new_ads_on?: string | null }[]): Anomaly[] {
  const out: Anomaly[] = [];
  for (const r of rows) {
    const ads = r.new_ads ?? [];
    if (!ads.length || !r.new_ads_on) continue;
    const meta = ads.filter((a) => a.platform === "meta").length;
    const google = ads.length - meta;
    const formats = [...new Set(ads.map((a) => a.format))].slice(0, 3).join(", ");
    const sample = ads.find((a) => a.title || a.text);
    out.push({
      id: `competitor_new_ads:${r.id}:${r.new_ads_on}`,
      kind: "competitor_new_ads",
      source: "competitors",
      platform: "competitors",
      severity: "info",
      status: "active",
      title: `${r.name} launched ${ads.length} new ${ads.length === 1 ? "ad" : "ads"}`,
      detail: [
        [meta ? `${meta} on Meta` : "", google ? `${google} on Google` : ""].filter(Boolean).join(", ") + (formats ? ` (${formats})` : "") + ".",
        sample ? `For example: "${(sample.title || sample.text).slice(0, 120)}".` : "",
      ]
        .filter(Boolean)
        .join(" "),
      account: null,
      subject: r.name,
      figure: String(ads.length),
      figureNote: "new since the read before",
      startedOn: r.new_ads_on,
      lastSeenOn: r.new_ads_on,
      link: { kind: "path", path: "/competitor-ads", label: "Open Competitor Ads" },
      ackable: true,
      acknowledgedAt: null,
      acknowledgedBy: null,
    });
  }
  return out;
}
