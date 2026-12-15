import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE, UTM_STARTING_VALUES, cleanProfile, profileOf, profileText, setupProgress, setupSteps, utmStartingValues, type SetupState } from "@/lib/onboarding";

const state = (o: Partial<SetupState> = {}): SetupState => ({
  profile: EMPTY_PROFILE,
  ga4: false,
  searchConsole: false,
  adsLinked: 0,
  adGrantsMarked: 0,
  trackingKey: false,
  teamMembers: 0,
  goals: false,
  ...o,
});

describe("cleanProfile", () => {
  it("keeps known types once, in order, with the main one among them", () => {
    expect(cleanProfile({ types: ["b2b", "nonprofit", "x", "b2b"], main: "b2b", sector: "health" })).toEqual({
      types: ["nonprofit", "b2b"],
      main: "b2b",
      sector: "health",
    });
    expect(cleanProfile({ types: ["ecommerce"], main: "nonprofit", sector: "nope" })).toEqual({ types: ["ecommerce"], main: "ecommerce", sector: null });
    expect(cleanProfile({ types: [] })).toEqual({ types: [], main: null, sector: null });
    expect(cleanProfile(null)).toBeNull();
    expect(cleanProfile({ types: "nonprofit" })).toBeNull();
  });

  it("reads the clients row, columns missing or not", () => {
    expect(profileOf({})).toEqual(EMPTY_PROFILE);
    expect(profileOf({ org_types: ["nonprofit"], main_org_type: null, sector: "environment" })).toEqual({
      types: ["nonprofit"],
      main: "nonprofit",
      sector: "environment",
    });
  });
});

describe("setupSteps", () => {
  it("adds the Ad Grants step for a nonprofit, after Google Ads, and makes Google Ads required", () => {
    const plain = setupSteps(state()).map((s) => s.id);
    expect(plain).toEqual(["profile", "ga4", "gsc", "ads", "attribution", "team", "goals"]);
    const np = setupSteps(state({ profile: { types: ["nonprofit"], main: "nonprofit", sector: null } }));
    expect(np.map((s) => s.id)).toEqual(["profile", "ga4", "gsc", "ads", "grants", "attribution", "team", "goals"]);
    expect(np.find((s) => s.id === "ads")!.optional).toBe(false);
  });

  it("counts the required steps done", () => {
    const steps = setupSteps(
      state({ profile: { types: ["nonprofit"], main: "nonprofit", sector: null }, ga4: true, adsLinked: 2, adGrantsMarked: 1, goals: true })
    );
    expect(setupProgress(steps)).toEqual({ done: 4, total: 5 });
    expect(setupProgress(setupSteps(state()))).toEqual({ done: 0, total: 3 });
  });
});

describe("profileText", () => {
  it("is null until answered, and names the main type and Ad Grants for a nonprofit", () => {
    expect(profileText(EMPTY_PROFILE)).toBeNull();
    const t = profileText({ types: ["nonprofit", "ecommerce"], main: "nonprofit", sector: "environment" })!;
    expect(t).toContain("Organization type: Nonprofit (main), E-commerce; sector: Environment and conservation.");
    expect(t).toContain("Google Ad Grants");
    expect(t).toContain("Shopping");
  });
});

describe("utmStartingValues", () => {
  it("gives each type its own lists, and none without a type", () => {
    expect(utmStartingValues("ecommerce")?.mediums).toContain("shopping");
    expect(utmStartingValues("b2b")?.sources).toContain("linkedin");
    expect(utmStartingValues(null)).toBeNull();
    expect(utmStartingValues("nope")).toBeNull();
    // Lowercase words joined by underscores, like the builder's own values.
    for (const v of Object.values(UTM_STARTING_VALUES)) {
      for (const x of [...v.sources, ...v.mediums, ...v.campaigns]) expect(x).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });
});
