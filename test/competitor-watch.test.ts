import { describe, expect, it } from "vitest";
import { newLaunches, type CompetitorAd } from "@/lib/competitor-ads";
import { launchAnomalies } from "@/lib/competitor-alerts";
import { isAckableId } from "@/lib/anomalies";

const ad = (id: string, start: string, over: Partial<CompetitorAd> = {}): CompetitorAd => ({
  platform: "meta", id, start, last: "2026-12-16", days: 1, active: true, format: "image", placements: [],
  text: "", title: "", cta: "", link: "", image: "", url: "", ...over,
});

describe("new launches", () => {
  const before = [ad("1", "2026-11-01"), ad("2", "2026-12-01")];

  it("lists ads the read before didn't have that started since about then", () => {
    const now = [ad("1", "2026-11-01"), ad("3", "2026-12-14"), ad("4", "2026-12-08"), ad("5", "2026-10-01"), ad("1", "2026-12-15", { platform: "google" })];
    expect(newLaunches(before, "2026-12-09T11:00:00Z", now).map((a) => `${a.platform}:${a.id}`)).toEqual(["meta:3", "meta:4", "google:1"]);
  });

  it("calls nothing new on a first read", () => {
    expect(newLaunches(null, null, [ad("9", "2026-12-15")])).toEqual([]);
  });
});

describe("launch alerts", () => {
  it("makes one ackable alert per competitor and read", () => {
    const [a, ...rest] = launchAnomalies([
      { id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "Stove Shoppe", new_ads_on: "2026-12-16", new_ads: [ad("3", "2026-12-14", { title: "Winter sale" }), ad("4", "2026-12-15", { platform: "google", format: "video" })] },
      { id: "x", name: "Quiet Co", new_ads_on: "2026-12-16", new_ads: [] },
    ]);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({
      kind: "competitor_new_ads",
      source: "competitors",
      severity: "info",
      title: "Stove Shoppe launched 2 new ads",
      detail: '1 on Meta, 1 on Google (image, video). For example: "Winter sale".',
      figure: "2",
      startedOn: "2026-12-16",
      link: { kind: "path", path: "/competitor-ads", label: "Open Competitor Ads" },
    });
    expect(isAckableId(a.id)).toBe(true);
  });
});
