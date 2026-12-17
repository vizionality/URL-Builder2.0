"use client";

// The signed-in app's light or dark look: Light, Dark or Match my device
// (the default), kept in this browser. Only the app's pages wear it: the
// `dark` class goes on <html> while an app page is open (ThemeSync) and comes
// off on the marketing site, client portal links, review and key request links,
// and in print (globals.css keeps dark styles to the screen).
import { useSyncExternalStore } from "react";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_KEY = "vizioniq-theme";

export const isTheme = (v: unknown): v is Theme => typeof v === "string" && (THEMES as readonly string[]).includes(v);

// Run before the app paints (an inline script in the app's layout), so a dark
// page never flashes light.
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");var d=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);if(d)document.documentElement.classList.add("dark")}catch(e){}`;

const listeners = new Set<() => void>();

export function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return isTheme(v) ? v : "system";
  } catch {
    return "system";
  }
}

export function prefersDark(): boolean {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

// Puts the theme on the page now.
export function applyTheme(theme: Theme = readTheme()): void {
  const dark = theme === "dark" || (theme === "system" && prefersDark());
  document.documentElement.classList.toggle("dark", dark);
}

export function setTheme(theme: Theme): void {
  try {
    if (theme === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private windows can refuse storage: the choice lasts until the page closes.
  }
  applyTheme(theme);
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

// The chosen theme ("system" before hydration).
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, readTheme, () => "system");
}
