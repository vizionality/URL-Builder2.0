"use client";

import { useEffect } from "react";

// While the page prints, its title is `title` (null: unchanged). Browsers name
// a PDF saved from the print dialog after the page's title, so a printed
// report saves as "Acme report, November 2026.pdf".
export function usePrintTitle(title: string | null): void {
  useEffect(() => {
    if (!title) return;
    let before: string | null = null;
    const start = () => {
      before ??= document.title;
      document.title = title;
    };
    const end = () => {
      if (before !== null) document.title = before;
      before = null;
    };
    window.addEventListener("beforeprint", start);
    window.addEventListener("afterprint", end);
    return () => {
      window.removeEventListener("beforeprint", start);
      window.removeEventListener("afterprint", end);
      end();
    };
  }, [title]);
}
