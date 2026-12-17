import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { THEME_KEY, THEME_SCRIPT, isTheme } from "@/lib/theme";

describe("dark mode", () => {
  it("knows the three choices", () => {
    expect(["system", "light", "dark"].every(isTheme)).toBe(true);
    expect(isTheme("blue")).toBe(false);
  });

  it("puts the dark class on before the app paints, from the saved choice or the device", () => {
    expect(THEME_SCRIPT).toContain(THEME_KEY);
    expect(THEME_SCRIPT).toContain("prefers-color-scheme: dark");
    expect(THEME_SCRIPT).toContain('classList.add("dark")');
  });

  it("keeps dark styles to the screen, so printing stays light", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const dark = css.slice(css.indexOf("Dark mode"));
    expect(dark).toMatch(/@media screen \{\s*html\.dark \{/);
    for (const rule of dark.match(/[^{}]*html\.dark[^{]*\{/g) ?? []) expect(rule).not.toMatch(/@media print/);
  });
});
