import { describe, it, expect } from "vitest";
import { initiativeNames, suggestPrompt, toSnakeCase, MAX_NAMES } from "@/lib/initiatives";

describe("toSnakeCase", () => {
  it("strips list markers and joins words with underscores", () => {
    expect(toSnakeCase("1. Summer Clearance Sale")).toBe("summer_clearance_sale");
    expect(toSnakeCase("- Back-to-School  Push!")).toBe("back_to_school_push");
    expect(toSnakeCase("  __gear__up__ ")).toBe("gear_up");
  });
});

describe("initiativeNames", () => {
  it("reads one name per line", () => {
    expect(initiativeNames("summer_sale\noutdoor_gear_clearance\n\nsun_season_savings")).toEqual([
      "summer_sale",
      "outdoor_gear_clearance",
      "sun_season_savings",
    ]);
  });

  it("leaves out an introduction line, duplicates and overlong lines", () => {
    const text = ["Here are some names:", "summer_sale", "Summer Sale", "x".repeat(61), "gear_up"].join("\n");
    expect(initiativeNames(text)).toEqual(["summer_sale", "gear_up"]);
  });

  it("keeps at most five", () => {
    const text = Array.from({ length: 8 }, (_, i) => `name_${i}`).join("\n");
    expect(initiativeNames(text)).toHaveLength(MAX_NAMES);
  });

  it("gives nothing for an empty reply", () => {
    expect(initiativeNames("")).toEqual([]);
  });
});

describe("suggestPrompt", () => {
  it("wraps the trimmed description in tags", () => {
    expect(suggestPrompt("  a summer sale \n")).toBe("<description>\na summer sale\n</description>");
  });
});
