"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { setTheme, useTheme, type Theme } from "@/lib/theme";

const OPTIONS: { id: Theme; label: string; Icon: typeof Sun }[] = [
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
  { id: "system", label: "Match my device", Icon: Monitor },
];

// Light, Dark or Match my device. `compact` shows icons only (the sidebar).
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const theme = useTheme();
  return (
    <div role="radiogroup" aria-label="Appearance" className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
      {OPTIONS.map(({ id, label, Icon }) => {
        const on = theme === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={label}
            title={label}
            onClick={() => setTheme(id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
              on ? "bg-white text-green-700 shadow-sm ring-1 ring-zinc-200" : "text-zinc-500 hover:text-zinc-800"
            }`}
          >
            <Icon size={14} aria-hidden />
            {!compact && label}
          </button>
        );
      })}
    </div>
  );
}
