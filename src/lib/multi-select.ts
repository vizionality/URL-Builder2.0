// Selection rules for the dashboard's search-and-select filters
// (components/dashboard/MultiSelect.tsx). An empty selection means "all".

export type PanelItem = { name: string; sessions: number | null };

// Same values, in any order.
function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v));
}

// The panel's rows. Selected values the list doesn't have (set by clicking a
// chart, or not among the top values for these dates) come first, so they can
// be seen and unticked, and opening and closing the panel never drops them.
export function panelItems(options: { name: string; sessions: number }[], selected: string[]): PanelItem[] {
  const listed = new Set(options.map((o) => o.name));
  const extra = selected.filter((n) => !listed.has(n)).map((name) => ({ name, sessions: null }));
  return [...extra, ...options];
}

// The new selection when the panel closes with `checked` ticked, or null when
// nothing changed (so no report is asked for again).
export function closedSelection(all: string[], checked: Set<string>, selected: string[]): string[] | null {
  const next = all.filter((n) => checked.has(n));
  if (sameSet(next, selected.length ? selected : all)) return null;
  // Everything (or nothing) checked means no filter.
  const normalized = next.length === all.length || next.length === 0 ? [] : next;
  return sameSet(normalized, selected) ? null : normalized;
}
