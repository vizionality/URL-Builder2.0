import { describe, expect, it } from "vitest";
import { readBidding, readPins, readTargeting } from "@/lib/campaign-plan-settings";

describe("reading a plan's bidding", () => {
  it("takes the strategy it starts on, with its cap", () => {
    expect(
      readBidding("Maximize clicks with a $4.00 maximum CPC for the first 3 weeks, then Maximize conversions once there are 15 or more sign-ups."),
    ).toEqual({ strategy: "Maximize clicks", maxCpc: 4, target: null });
    expect(readBidding("Maximise clicks, max CPC bid limit of $2.50")).toEqual({ strategy: "Maximize clicks", maxCpc: 2.5, target: null });
    expect(readBidding("Maximize clicks")).toEqual({ strategy: "Maximize clicks", maxCpc: null, target: null });
  });

  it("reads targets, and doesn't mistake one strategy for another", () => {
    expect(readBidding("Target CPA of $35")).toEqual({ strategy: "Target CPA", maxCpc: null, target: 35 });
    expect(readBidding("Target ROAS 400%")).toEqual({ strategy: "Target ROAS", maxCpc: null, target: 400 });
    expect(readBidding("Maximize conversion value, later a target ROAS")?.strategy).toBe("Maximize conversion value");
    expect(readBidding("Maximize conversions")?.strategy).toBe("Maximize conversions");
    expect(readBidding("Manual CPC at $1.20")).toEqual({ strategy: "Manual CPC", maxCpc: null, target: null });
    // A cap written for the next strategy isn't the first one's.
    expect(readBidding("Maximize conversions, then maximize clicks with a $3 max CPC")?.maxCpc).toBeNull();
  });

  it("reads nothing it doesn't know", () => {
    expect(readBidding("")).toBeNull();
    expect(readBidding("Whatever works best")).toBeNull();
  });
});

describe("reading a plan's locations", () => {
  it("reads countries", () => {
    expect(readTargeting("United States (presence only)")).toEqual({ countries: [{ name: "United States", id: 2840 }] });
    expect(readTargeting("US and Canada")).toEqual({
      countries: [
        { name: "United States", id: 2840 },
        { name: "Canada", id: 2124 },
      ],
    });
    expect(readTargeting("U.S.")?.countries).toEqual([{ name: "United States", id: 2840 }]);
    expect(readTargeting("UK; Ireland")?.countries.map((c) => c.name)).toEqual(["United Kingdom", "Ireland"]);
    expect(readTargeting("Australia (presence or interest)")?.countries.map((c) => c.id)).toEqual([2036]);
  });

  it("reads nothing with a place that isn't a country", () => {
    expect(readTargeting("Massachusetts")).toBeNull();
    expect(readTargeting("United States, Boston")).toBeNull();
    expect(readTargeting("25 miles around Denver")).toBeNull();
    expect(readTargeting("North America")).toBeNull();
    expect(readTargeting("")).toBeNull();
  });
});

describe("reading the pins in an ad's notes", () => {
  it("reads headline and description pins", () => {
    const pins = readPins("Pin: headline 2 to position 1. Pin description 1 in position 2.");
    expect([...pins.headlines]).toEqual([[2, 1]]);
    expect([...pins.descriptions]).toEqual([[1, 2]]);
  });

  it("needs the word pin, and a position Google has", () => {
    expect(readPins("Headline 1 to position 1 would be nice").headlines.size).toBe(0);
    expect(readPins("Pin headline 1 to position 4").headlines.size).toBe(0);
    expect(readPins("Pin description 1 to position 3").descriptions.size).toBe(0);
  });
});
