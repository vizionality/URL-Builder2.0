"use client";

import { useEffect } from "react";
import { applyTheme, readTheme } from "@/lib/theme";

// Keeps the app's theme on <html> while an app page is open: follows the
// device when the choice is Match my device, and takes the dark class off
// when the person leaves the app for a page that's always light.
export function ThemeSync() {
  useEffect(() => {
    applyTheme();
    let media: MediaQueryList | null = null;
    const onChange = () => readTheme() === "system" && applyTheme("system");
    try {
      media = window.matchMedia("(prefers-color-scheme: dark)");
      media.addEventListener("change", onChange);
    } catch {
      media = null;
    }
    return () => {
      media?.removeEventListener("change", onChange);
      document.documentElement.classList.remove("dark");
    };
  }, []);
  return null;
}
