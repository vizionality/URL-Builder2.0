import { describe, expect, it } from "vitest";
import { introSteps, PAGE_INTROS } from "@/lib/intro-tour";
import { NAV_ITEMS } from "@/lib/nav";
import { tierAllows } from "@/lib/tiers";

const trial = (expired: boolean) => ({ endsAt: "2027-01-16T00:00:00Z", expired, daysLeft: expired ? 0 : 30 });
const labels = (steps: ReturnType<typeof introSteps>) => steps.flatMap((s) => s.items ?? []).map((i) => i.label);
const last = (steps: ReturnType<typeof introSteps>) => steps[steps.length - 1];

describe("the app's intro", () => {
  it("has a line for every page in the sidebar's groups, and no others", () => {
    const pages = NAV_ITEMS.filter((i) => ["reporting", "build", "ads"].includes(i.section)).map((i) => i.href);
    expect(Object.keys(PAGE_INTROS).sort()).toEqual([...pages].sort());
  });

  it("names the nonprofit pages only for a nonprofit", () => {
    expect(labels(introSteps({ role: "owner", trial: null, nonprofit: false }))).not.toContain("Donations");
    expect(labels(introSteps({ role: "owner", trial: null, nonprofit: true }))).toEqual(expect.arrayContaining(["Donations", "Ad Grants Health"]));
  });

  it("sends an admin to Onboarding, and a viewer nowhere they can't go", () => {
    expect(last(introSteps({ role: "admin", trial: null, nonprofit: false })).action?.href).toBe("/onboarding");
    const viewer = introSteps({ role: "viewer", trial: null, nonprofit: false });
    expect(last(viewer).action).toBeUndefined();
    expect(labels(viewer)).not.toContain("UTM Builder");
  });

  it("only offers pages the plan opens, and marks the rest", () => {
    for (const expired of [false, true]) {
      const tier = expired ? "ended" : "trial";
      const steps = introSteps({ role: "owner", trial: trial(expired), nonprofit: true });
      expect(tierAllows(last(steps).action!.href, tier)).toBe(true);
      const items = steps.flatMap((s) => s.items ?? []);
      for (const i of items) {
        const href = NAV_ITEMS.find((n) => n.label === i.label)!.href;
        expect(i.locked, i.label).toBe(!tierAllows(href, tier));
      }
    }
    const essentials = introSteps({ role: "owner", trial: null, nonprofit: true, tier: "essentials" });
    const locked = essentials.flatMap((s) => s.items ?? []).filter((i) => i.locked).map((i) => i.label);
    expect(locked).toEqual(expect.arrayContaining(["Content", "Audiences", "Competitor Ads"]));
    expect(locked).not.toContain("Campaign Plans");
    expect(locked).not.toContain("Ad Grants Health");
  });

  it("mentions the trial only on one", () => {
    const titles = (t: ReturnType<typeof trial> | null) => introSteps({ role: "owner", trial: t, nonprofit: false }).map((s) => s.title);
    expect(titles(null).join()).not.toMatch(/free/);
    expect(titles(trial(false))).toContain("Your free trial");
    expect(titles(trial(true))).toContain("Your free trial has ended");
  });
});
