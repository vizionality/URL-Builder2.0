import { CHART_WIDGETS, EXISTING_WIDGET_CHARTS, isChartWidget, type ChartType } from "@/lib/chart-widgets";

// The Dashboard's widget catalog and layout rules. A layout is an ordered list
// of widget ids, saved per user + GA4 property; the page renders widgets in
// that order and only asks GA4 for data behind the ones present.

export type WidgetCategory = "Summary" | "Traffic" | "Geography" | "Acquisition" | "Conversions";

// full = spans the row; third = one of three per row on wide screens;
// scorecard = all scorecards share one Summary row.
export type WidgetSize = "full" | "half" | "third" | "scorecard";

export type WidgetDef = {
  id: string;
  title: string;
  description: string;
  category: WidgetCategory;
  size: WidgetSize;
  // Chart type it's listed under in the Customize panel's chart picker.
  chart?: ChartType;
  // Generated per chart type (lib/chart-widgets); listed only when that type is picked.
  generated?: boolean;
  // Scorecards that share their own row instead of the Summary.
  group?: ScorecardGroup;
};

export type ScorecardGroup = "summary" | "ecommerce";
export const GROUP_TITLES: Record<ScorecardGroup, string> = { summary: "Summary", ecommerce: "Ecommerce summary" };

export const WIDGETS: WidgetDef[] = [
  { id: "sc.views", title: "Views", description: "Page and screen views, with % change.", category: "Summary", size: "scorecard" },
  { id: "sc.totalUsers", title: "Total users", description: "Unique users, with % change.", category: "Summary", size: "scorecard" },
  { id: "sc.newUsers", title: "New users", description: "First-time users, with % change.", category: "Summary", size: "scorecard" },
  { id: "sc.sessions", title: "Sessions", description: "Sessions started, with % change.", category: "Summary", size: "scorecard" },
  { id: "sc.engagementRate", title: "Engagement rate", description: "Share of sessions that were engaged.", category: "Summary", size: "scorecard" },
  { id: "sc.avgSessionDuration", title: "Avg session duration", description: "Average length of a session.", category: "Summary", size: "scorecard" },
  { id: "sc.generateLead", title: "Generate Lead", description: "generate_lead events, with % change.", category: "Summary", size: "scorecard" },
  // The client's monthly goals (components/goals/GoalsCard.tsx): not GA4 report data, and
  // not on share links.
  {
    id: "goals",
    title: "Monthly goals",
    description: "Leads, sessions and Google Ads targets for the month, and where each is heading.",
    category: "Summary",
    size: "full",
  },
  { id: "monthly", title: "Monthly Overview", description: "This year vs last year by month, metric switchable.", category: "Traffic", size: "full" },
  { id: "channel", title: "Channel Group", description: "Pie of a metric by default channel group.", category: "Acquisition", size: "third" },
  { id: "states", title: "Top States", description: "Top 8 regions by a chosen metric.", category: "Geography", size: "third" },
  { id: "geo", title: "Geo Map", description: "US map by state, zooms into a city heat map.", category: "Geography", size: "third" },
  { id: "sources", title: "Top Traffic Sources", description: "Source / medium table with a trend.", category: "Acquisition", size: "full" },
  { id: "pages", title: "Landing Pages", description: "Landing page sessions and engagement, with a trend.", category: "Traffic", size: "full" },
  { id: "conversions", title: "Conversions", description: "Key events with % change and a trend.", category: "Conversions", size: "full" },
  // The same three sections split into a table card and a trend card (50/50).
  { id: "sources.table", title: "Top Traffic Sources table", description: "Source / medium pairs, paginated.", category: "Acquisition", size: "half" },
  { id: "sources.trend", title: "Top Traffic Sources trend", description: "Top sources over time.", category: "Acquisition", size: "half" },
  { id: "pages.table", title: "Landing Pages table", description: "Landing page sessions and engagement.", category: "Traffic", size: "half" },
  { id: "pages.trend", title: "Landing Pages trend", description: "Top landing pages over time.", category: "Traffic", size: "half" },
  { id: "conversions.table", title: "Conversions table", description: "Key events with % change.", category: "Conversions", size: "half" },
  { id: "conversions.trend", title: "Conversions trend", description: "Key events over time.", category: "Conversions", size: "half" },
  // Extra GA4 widgets (not in the default layout; see lib/extra-widgets.ts).
  { id: "sc.bounceRate", title: "Bounce rate", description: "Share of sessions that weren't engaged.", category: "Summary", size: "scorecard" },
  { id: "sc.pagesPerSession", title: "Views per session", description: "Average page and screen views per session.", category: "Summary", size: "scorecard" },
  { id: "sc.engagedSessions", title: "Engaged sessions", description: "Sessions over 10s, with a key event, or 2+ views.", category: "Summary", size: "scorecard" },
  { id: "sc.eventCount", title: "Event count", description: "All events fired, with % change.", category: "Summary", size: "scorecard" },
  { id: "sc.keyEvents", title: "Key events", description: "All key events, with % change.", category: "Conversions", size: "scorecard" },
  // The Ecommerce summary row (its own row, under the Summary by default for e-commerce clients).
  { id: "sc.itemViews", title: "View item", description: "view_item events, with % change.", category: "Conversions", size: "scorecard", group: "ecommerce" },
  { id: "sc.addToCarts", title: "Add to cart", description: "add_to_cart events, with % change.", category: "Conversions", size: "scorecard", group: "ecommerce" },
  { id: "sc.checkouts", title: "Begin checkout", description: "begin_checkout events, with % change.", category: "Conversions", size: "scorecard", group: "ecommerce" },
  { id: "sc.purchases", title: "Purchase", description: "purchase events, with % change.", category: "Conversions", size: "scorecard", group: "ecommerce" },
  { id: "sc.purchaseRate", title: "Purchase conversion rate", description: "Purchases per session, with % change.", category: "Conversions", size: "scorecard", group: "ecommerce" },
  { id: "sc.addToCartRate", title: "Add to cart rate", description: "Add to carts per session, with % change.", category: "Conversions", size: "scorecard", group: "ecommerce" },
  { id: "device", title: "Device category", description: "Sessions by desktop, mobile and tablet.", category: "Traffic", size: "third" },
  { id: "newVsReturning", title: "New vs returning", description: "Users split into new and returning.", category: "Traffic", size: "third" },
  { id: "browser", title: "Browsers", description: "Top browsers by sessions.", category: "Traffic", size: "third" },
  { id: "countries", title: "Top Countries", description: "Top countries by sessions.", category: "Geography", size: "third" },
  { id: "cities", title: "Top Cities", description: "Top cities by sessions.", category: "Geography", size: "third" },
  { id: "hourOfDay", title: "Sessions by hour", description: "When visitors arrive, by hour of day.", category: "Traffic", size: "third" },
  { id: "pageTitles", title: "Top Pages", description: "Page titles by views, users and engagement time.", category: "Traffic", size: "full" },
  { id: "campaigns", title: "Campaigns", description: "Session campaigns by sessions, engagement and key events.", category: "Acquisition", size: "full" },
];

// Tag the hand-built widgets with their chart type, then add the generated
// chart-type widgets (every metric / breakdown in every chart that fits).
for (const w of WIDGETS) w.chart = EXISTING_WIDGET_CHARTS[w.id];
WIDGETS.push(...CHART_WIDGETS.map((c) => ({ ...c, generated: true })));

export const WIDGET_BY_ID = new Map(WIDGETS.map((w) => [w.id, w]));

// Today's dashboard, used until a user customizes theirs.
export const DEFAULT_LAYOUT: string[] = [
  "sc.views", "sc.totalUsers", "sc.newUsers", "sc.sessions", "sc.engagementRate",
  "sc.avgSessionDuration", "sc.generateLead",
  "goals",
  "monthly", "channel", "states", "geo",
  // Each section as a table and a trend side by side (the combined full-width
  // cards stay in the catalog).
  "sources.table", "sources.trend", "pages.table", "pages.trend", "conversions.table", "conversions.trend",
];

// Widgets served by /api/ga4/widgets rather than the overview/breakdowns routes.
export const EXTRA_WIDGET_IDS = [
  "sc.bounceRate", "sc.pagesPerSession", "sc.engagedSessions", "sc.eventCount", "sc.keyEvents",
  "sc.itemViews", "sc.addToCarts", "sc.checkouts", "sc.purchases", "sc.purchaseRate", "sc.addToCartRate",
  "device", "newVsReturning", "browser", "countries", "cities", "hourOfDay", "pageTitles", "campaigns",
];
// Widgets served by /api/ga4/widgets: the extras above plus every chart-type widget.
export function extraParts(layout: string[]): string[] {
  return [...EXTRA_WIDGET_IDS.filter((id) => layout.includes(id)), ...layout.filter(isChartWidget)];
}

export const MAX_LAYOUT = 60;

// ---- Widths ------------------------------------------------------------------
// Widgets sit on a 12-column row. Resizing snaps to 25 / 33 / 50 / 75 / 100%.
export const SPANS = [3, 4, 6, 9, 12] as const;
export type Span = (typeof SPANS)[number];

export function defaultSpan(id: string): Span {
  const size = WIDGET_BY_ID.get(id)?.size;
  return size === "third" ? 4 : size === "half" ? 6 : 12;
}

// Nearest allowed span to a fractional column count.
export function snapSpan(cols: number): Span {
  return SPANS.reduce((best, s) => (Math.abs(s - cols) < Math.abs(best - cols) ? s : best), SPANS[0] as Span);
}

// ---- Empty slots ---------------------------------------------------------------
// Shrinking a widget leaves an empty slot ("gap:<n>") beside it instead of
// pulling the next widget up. It shows as a dashed "drop a widget here" box;
// dropping a widget on it fills it, and it can be removed.
export const GAP_PREFIX = "gap:";
export const MAX_GAPS = 20;
export function isGap(id: string): boolean {
  return /^gap:[a-z0-9]{1,12}$/.test(id);
}
function newGapId(ids: string[]): string {
  let n = 1;
  while (ids.includes(`${GAP_PREFIX}${n}`)) n++;
  return `${GAP_PREFIX}${n}`;
}

// Saved layout entries are "id" or "id|span" (a width in 12ths, 1-12).
function splitEntry(entry: string): { id: string; span: number | null } {
  const [id, raw] = entry.split("|");
  const n = Number(raw);
  return { id, span: Number.isInteger(n) && n >= 1 && n <= 12 ? n : null };
}

// Keep known widget ids, in order, each once, with a valid width if one was
// given. Anything else (a removed widget, a tampered request) is dropped
// rather than failing the whole layout.
export function sanitizeLayout(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of input) {
    if (typeof entry !== "string") continue;
    const { id, span } = splitEntry(entry);
    if (seen.has(id)) continue;
    if (isGap(id)) {
      // An empty slot needs its width, and there's a cap on how many.
      if (!span || out.filter((e) => isGap(e.split("|")[0])).length >= MAX_GAPS) continue;
      seen.add(id);
      out.push(`${id}|${span}`);
      continue;
    }
    if (!WIDGET_BY_ID.has(id)) continue;
    seen.add(id);
    // A scorecard with a width sits on its own in a row (see layoutBlocks).
    out.push(span ? `${id}|${span}` : id);
    if (out.length >= MAX_LAYOUT) break;
  }
  return out;
}

export type Spans = Record<string, number>;

// Slots and scorecards always keep their width in the saved layout: a slot
// needs it, and for a scorecard it means "placed on its own in a row".
function explicitSpan(id: string): boolean {
  return isGap(id) || WIDGET_BY_ID.get(id)?.size === "scorecard";
}

// A scorecard belongs to the Summary row unless it was placed on its own
// (dropped into an empty slot), which gives it a width.
// The row a scorecard shares: the Summary, or its own group's.
export function groupOf(id: string): ScorecardGroup {
  return WIDGET_BY_ID.get(id)?.group ?? "summary";
}
export const ECOMMERCE_SCORECARDS = WIDGETS.filter((w) => w.group === "ecommerce").map((w) => w.id);

export function inSummary(id: string, spans: Spans): boolean {
  return WIDGET_BY_ID.get(id)?.size === "scorecard" && spans[id] == null;
}

// Saved entries -> widget ids in order plus any custom widths.
export function parseLayout(entries: string[]): { ids: string[]; spans: Spans } {
  const ids: string[] = [];
  const spans: Spans = {};
  for (const entry of sanitizeLayout(entries)) {
    const { id, span } = splitEntry(entry);
    ids.push(id);
    if (span && (explicitSpan(id) || span !== defaultSpan(id))) spans[id] = span;
  }
  return { ids, spans };
}

export function serializeLayout(ids: string[], spans: Spans): string[] {
  return ids.map((id) =>
    spans[id] && (explicitSpan(id) || spans[id] !== defaultSpan(id)) ? `${id}|${spans[id]}` : id
  );
}

export function spanOf(id: string, spans: Spans): number {
  return spans[id] ?? defaultSpan(id);
}

export type LayoutBlock =
  | { kind: "scorecards"; group: ScorecardGroup; ids: string[] }
  | { kind: "widget"; id: string }
  | { kind: "gap"; id: string };

// All scorecards share one Summary row, placed where the first scorecard sits
// (so adding a scorecard anywhere joins the existing row instead of starting a
// new one at the bottom). Every other widget, including a scorecard placed on
// its own, is its own block.
export function layoutBlocks(layout: string[], spans: Spans = {}): LayoutBlock[] {
  const out: LayoutBlock[] = [];
  const rows = new Map<ScorecardGroup, { kind: "scorecards"; group: ScorecardGroup; ids: string[] }>();
  for (const id of layout) {
    if (isGap(id)) {
      out.push({ kind: "gap", id });
      continue;
    }
    const def = WIDGET_BY_ID.get(id);
    if (!def) continue;
    if (inSummary(id, spans)) {
      const group = groupOf(id);
      const row = rows.get(group);
      if (row) row.ids.push(id);
      else {
        const block = { kind: "scorecards" as const, group, ids: [id] };
        rows.set(group, block);
        out.push(block);
      }
    } else {
      out.push({ kind: "widget", id });
    }
  }
  return out;
}

// Which server sections a layout needs, so the page skips the rest.
export function overviewParts(layout: string[]): string[] {
  const parts = new Set<string>();
  for (const id of layout) {
    if (EXTRA_WIDGET_IDS.includes(id)) continue;
    if (id.startsWith("sc.")) parts.add("summary");
    else if (["monthly", "channel", "states", "geo"].includes(id)) parts.add(id);
  }
  return [...parts].sort();
}
// A section is fetched if its full-width card or either half is on the layout.
export function breakdownParts(layout: string[]): string[] {
  return ["sources", "pages", "conversions"].filter((p) =>
    layout.some((id) => id === p || id === `${p}.table` || id === `${p}.trend`)
  );
}

// ---- Drag and drop -----------------------------------------------------------

// Drag ids: a widget on the dashboard is its own id; a catalog item in the
// sidebar is "new:<id>". Drop targets: another widget, the dashboard area, or
// the sidebar.
export const NEW_PREFIX = "new:";
export const DASHBOARD_DROP = "drop:dashboard";
export const SIDEBAR_DROP = "drop:sidebar";

// Resize a widget. Shrinking leaves an empty slot for the freed width right
// after it (merged into one already there), so nothing below moves up.
// Growing takes width back from a slot right after it first.
export function resizeWithGap(ids: string[], spans: Spans, id: string, span: number): { ids: string[]; spans: Spans } {
  const old = spanOf(id, spans);
  if (span === old || !ids.includes(id)) return { ids, spans };
  const next = [...ids];
  const nextSpans: Spans = { ...spans, [id]: span };
  const after = next[next.indexOf(id) + 1];
  if (span < old) {
    const freed = old - span;
    if (after && isGap(after)) {
      nextSpans[after] = Math.min(12, spanOf(after, spans) + freed);
    } else {
      const gap = newGapId(next);
      next.splice(next.indexOf(id) + 1, 0, gap);
      nextSpans[gap] = freed;
    }
  } else if (after && isGap(after)) {
    const left = spanOf(after, spans) - (span - old);
    if (left > 0) nextSpans[after] = left;
    else {
      next.splice(next.indexOf(after), 1);
      delete nextSpans[after];
    }
  }
  return { ids: next, spans: nextSpans };
}

export function removeGap(ids: string[], spans: Spans, gap: string): { ids: string[]; spans: Spans } {
  if (!ids.includes(gap)) return { ids, spans };
  const rest = { ...spans };
  delete rest[gap];
  return { ids: ids.filter((i) => i !== gap), spans: rest };
}

// ---- Rows ------------------------------------------------------------------------
// Widgets flow into 12-column rows in order (the Summary row is always full).
// normalizeLayout keeps the rows' shape explicit: any unused width in a row
// becomes an empty slot, neighbouring slots merge, and a row left with only
// slots disappears. So empty space always shows as a "drop a widget here" box,
// and moving or removing a widget never pulls the next row up into its place.

const isScorecard = (id: string) => WIDGET_BY_ID.get(id)?.size === "scorecard";

export function packRows(ids: string[], spans: Spans): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let used = 0;
  const placed = new Set<ScorecardGroup>();
  const close = () => {
    if (row.length) rows.push(row);
    row = [];
    used = 0;
  };
  for (const id of ids) {
    if (inSummary(id, spans)) {
      const group = groupOf(id);
      if (placed.has(group)) {
        // Later scorecards join their row (Summary or its own group's) wherever they sit; they take no width here.
        row.push(id);
        continue;
      }
      placed.add(group);
      close();
      rows.push([id]);
      continue;
    }
    const w = spanOf(id, spans);
    if (used > 0 && used + w > 12) close();
    row.push(id);
    used += w;
  }
  close();
  return rows;
}

export function normalizeLayout(ids: string[], spans: Spans): { ids: string[]; spans: Spans } {
  const outIds: string[] = [];
  const outSpans: Spans = {};
  for (const [id, w] of Object.entries(spans)) if (!isGap(id)) outSpans[id] = w;
  let n = 0;
  const gap = (w: number) => {
    const id = `${GAP_PREFIX}${++n}`;
    outIds.push(id);
    outSpans[id] = w;
  };
  for (const row of packRows(ids, spans)) {
    const summaryCard = (id: string) => inSummary(id, spans);
    if (row.length === 1 && summaryCard(row[0])) {
      outIds.push(row[0]);
      continue;
    }
    const widgets = row.filter((id) => !isGap(id) && !summaryCard(id));
    // A row with no widgets left (only slots) is dropped; any stray
    // scorecards in it still belong to the Summary row.
    if (widgets.length === 0) {
      outIds.push(...row.filter(summaryCard));
      continue;
    }
    let pending = 0; // slot width waiting to be written, so neighbours merge
    let used = 0;
    for (const id of row) {
      if (isGap(id)) {
        pending += spanOf(id, spans);
        continue;
      }
      if (summaryCard(id)) {
        outIds.push(id);
        continue;
      }
      if (pending) gap(pending);
      used += pending + spanOf(id, spans);
      pending = 0;
      outIds.push(id);
    }
    // Whatever width is left in the row (trailing slots included) is one slot.
    const rest = 12 - used;
    if (rest > 0) gap(rest);
  }
  return { ids: outIds, spans: outSpans };
}

// Replace a widget with an empty slot of its width (its row keeps its shape).
function leaveGap(ids: string[], spans: Spans, id: string): { ids: string[]; spans: Spans } {
  const at = ids.indexOf(id);
  if (at < 0 || inSummary(id, spans)) return { ids: ids.filter((i) => i !== id), spans };
  const hole = `${GAP_PREFIX}tmp`;
  const next = [...ids];
  next[at] = hole;
  return { ids: next, spans: { ...spans, [hole]: spanOf(id, spans) } };
}

// Remove a widget, leaving its space as an empty slot.
export function removeWidget(ids: string[], spans: Spans, id: string): { ids: string[]; spans: Spans } {
  const left = leaveGap(ids, spans, id);
  const rest = { ...left.spans };
  delete rest[id];
  return normalizeLayout(left.ids, rest);
}

// Drop plus widths: a widget that isn't full width, dropped onto a full-width
// widget, sits beside it and both snap to 50%. (A full-width widget dropped on
// another is just a reorder.)
export function dropWithSpans(
  ids: string[],
  spans: Spans,
  active: string,
  over: string | null
): { ids: string[]; spans: Spans } {
  const same = { ids, spans };
  if (!over) return same;
  const isNew = active.startsWith(NEW_PREFIX);
  const moved = isNew ? active.slice(NEW_PREFIX.length) : active;

  // Onto the sidebar: remove, leaving its space empty.
  if (!isNew && (over === SIDEBAR_DROP || over.startsWith(NEW_PREFIX))) {
    return ids.includes(active) ? (isGap(active) ? normalizeLayout(ids.filter((i) => i !== active), spans) : removeWidget(ids, spans, active)) : same;
  }

  // A widget dropped on an empty slot fills it, taking the slot's width; if it
  // came from elsewhere on the dashboard, its old spot becomes a slot.
  if (isGap(over) && !isGap(active)) {
    // Any widget can fill a slot; a scorecard dropped here sits on its own.
    if (!WIDGET_BY_ID.get(moved)) return same;
    if (isNew ? ids.includes(moved) : !ids.includes(moved)) return same;
    const width = spanOf(over, spans);
    const base = isNew ? same : leaveGap(ids, spans, moved);
    const next = [...base.ids];
    next[next.indexOf(over)] = moved;
    const nextSpans: Spans = { ...base.spans, [moved]: width };
    delete nextSpans[over];
    return normalizeLayout(next, nextSpans);
  }

  // Moving between rows leaves a slot where the widget was, so the row it
  // left keeps its shape. Within one row it's a plain reorder.
  let next: string[];
  let nextSpans = spans;
  const rows = packRows(ids, spans);
  const rowOf = (id: string) => rows.findIndex((r) => r.includes(id));
  if (!isNew && !isGap(active) && !inSummary(active, spans) && ids.includes(active) && ids.includes(over) && rowOf(active) !== rowOf(over)) {
    const base = leaveGap(ids, spans, active);
    next = [...base.ids];
    next.splice(next.indexOf(over), 0, active);
    nextSpans = base.spans;
  } else {
    next = applyDrop(ids, active, over);
    if (next === ids) return same;
  }
  // A widget that isn't full width, dropped onto a full-width one, pairs 50/50.
  if (isScorecard(moved)) {
    if (inSummary(over, spans)) {
      // Dropped on a Summary scorecard: (re)join the Summary row.
      if (nextSpans[moved] != null) {
        nextSpans = { ...nextSpans };
        delete nextSpans[moved];
      }
    } else if (next.includes(over) && nextSpans[moved] == null) {
      // Dropped beside any other widget: it sits there on its own, 25% wide.
      nextSpans = { ...nextSpans, [moved]: 3 };
    }
  }
  if (next.includes(over) && next.includes(moved) && !isScorecard(over) && !isScorecard(moved) && !isGap(moved)) {
    const pairs = spanOf(over, spans) === 12 && (isNew || spanOf(moved, spans) !== 12);
    if (pairs) nextSpans = { ...nextSpans, [over]: 6, [moved]: 6 };
  }
  return normalizeLayout(next, nextSpans);
}

// The layout after dropping `active` on `over`, or the same array if nothing changes.
export function applyDrop(layout: string[], active: string, over: string | null): string[] {
  if (!over) return layout;
  if (active.startsWith(NEW_PREFIX)) {
    const id = active.slice(NEW_PREFIX.length);
    if (!WIDGET_BY_ID.has(id) || layout.includes(id)) return layout;
    const at = layout.indexOf(over);
    if (at >= 0) return [...layout.slice(0, at), id, ...layout.slice(at)];
    if (over === DASHBOARD_DROP) return [...layout, id];
    return layout;
  }
  if (!layout.includes(active)) return layout;
  // Dragged back to the sidebar: remove it.
  if (over === SIDEBAR_DROP || over.startsWith(NEW_PREFIX)) return layout.filter((w) => w !== active);
  const from = layout.indexOf(active);
  const to = layout.indexOf(over);
  if (to < 0 || from === to) return layout;
  const next = [...layout];
  next.splice(from, 1);
  next.splice(to, 0, active);
  return next;
}

// ---- Version history -------------------------------------------------------------

// What restoring `version` would change, as widget titles, relative to `current`
// (both saved-entry arrays). Widths and empty slots aren't listed.
export function versionDiff(current: string[], version: string[]): { added: string[]; removed: string[] } {
  const ids = (entries: string[]) => new Set(parseLayout(entries).ids.filter((id) => !isGap(id)));
  const cur = ids(current);
  const ver = ids(version);
  const title = (id: string) => WIDGET_BY_ID.get(id)?.title ?? id;
  return {
    added: [...ver].filter((id) => !cur.has(id)).map(title),
    removed: [...cur].filter((id) => !ver.has(id)).map(title),
  };
}

export function widgetCount(entries: string[]): number {
  return parseLayout(entries).ids.filter((id) => !isGap(id)).length;
}
