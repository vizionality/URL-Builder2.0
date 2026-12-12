import { describe, expect, it } from "vitest";
import { closedSelection, panelItems } from "@/lib/multi-select";

const options = [
  { name: "google", sessions: 900 },
  { name: "facebook", sessions: 300 },
  { name: "newsletter", sessions: 50 },
];
const names = (items: { name: string }[]) => items.map((o) => o.name);

describe("panelItems", () => {
  it("lists selected values the list doesn't have first, without a session count", () => {
    const items = panelItems(options, ["chatgpt.com", "google"]);
    expect(items[0]).toEqual({ name: "chatgpt.com", sessions: null });
    expect(names(items)).toEqual(["chatgpt.com", "google", "facebook", "newsletter"]);
  });

  it("is just the list when everything selected is in it", () => {
    expect(panelItems(options, ["google"])).toEqual(options);
    expect(panelItems(options, [])).toEqual(options);
  });
});

describe("closedSelection", () => {
  it("keeps a value set by clicking a chart when the panel opens and closes unchanged", () => {
    const selected = ["chatgpt.com"];
    const all = names(panelItems(options, selected));
    expect(closedSelection(all, new Set(selected), selected)).toBeNull();
  });

  it("keeps it while the lists haven't loaded", () => {
    const selected = ["chatgpt.com"];
    const all = names(panelItems([], selected));
    expect(closedSelection(all, new Set(selected), selected)).toBeNull();
  });

  it("changes nothing when no filter was set and every box stays ticked", () => {
    const all = names(options);
    expect(closedSelection(all, new Set(all), [])).toBeNull();
  });

  it("treats everything ticked as no filter", () => {
    const selected = ["chatgpt.com"];
    const all = names(panelItems(options, selected));
    expect(closedSelection(all, new Set(all), selected)).toEqual([]);
  });

  it("treats nothing ticked as no filter", () => {
    expect(closedSelection(names(options), new Set(), ["google"])).toEqual([]);
  });

  it("drops a chart value when it's unticked", () => {
    const selected = ["chatgpt.com", "google"];
    const all = names(panelItems(options, selected));
    expect(closedSelection(all, new Set(["google"]), selected)).toEqual(["google"]);
  });

  it("adds values ticked in the list alongside a chart value", () => {
    const selected = ["chatgpt.com"];
    const all = names(panelItems(options, selected));
    expect(closedSelection(all, new Set(["chatgpt.com", "facebook"]), selected)).toEqual(["chatgpt.com", "facebook"]);
  });

  it("doesn't ask again when only the order differs", () => {
    const selected = ["facebook", "google"];
    expect(closedSelection(names(options), new Set(selected), selected)).toBeNull();
  });
});
