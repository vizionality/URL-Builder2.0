"use client";

import { createContext, useContext, useRef, useState } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Sparkles, X } from "lucide-react";
import { DASHBOARD_DROP, NEW_PREFIX, SIDEBAR_DROP, snapSpan, SPANS, type Span } from "@/lib/dashboard-widgets";

// Read-only dashboards (client portal): no drag handles, resizing or slot boxes.
export const ReadOnlyContext = createContext(false);

// A widget on the dashboard that can be dragged by its grip to reorder, or
// dragged onto the sidebar to remove. Only the grip starts a drag, so charts,
// tables and the map keep their own clicks and drags.
export function SortableWidget({
  id,
  title,
  className = "",
  span,
  onResize,
  onAsk,
  askOpen = false,
  askAt = "top",
  children,
}: {
  id: string;
  title: string;
  className?: string;
  // Width in 12ths of the row (wide screens); omitted for scorecards.
  span?: number;
  onResize?: (span: Span) => void;
  // Ask AI about this card (team members; never on a client share link). The
  // chat opens next to the button.
  onAsk?: (button: HTMLElement) => void;
  // This card's chat is open.
  askOpen?: boolean;
  // Scorecards have narrow labels, so their button sits at the bottom.
  askAt?: "top" | "bottom";
  children: React.ReactNode;
}) {
  const readOnly = useContext(ReadOnlyContext);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled: readOnly });
  const nodeRef = useRef<HTMLDivElement | null>(null);
  // Width while the resize handle is being dragged (committed on release).
  const [preview, setPreview] = useState<number | null>(null);
  const shown = preview ?? span;

  function startResize(e: React.PointerEvent) {
    const node = nodeRef.current;
    const grid = node?.parentElement;
    if (!node || !grid || !onResize) return;
    e.preventDefault();
    e.stopPropagation();
    const left = node.getBoundingClientRect().left;
    const gridWidth = grid.getBoundingClientRect().width;
    let last: number = span ?? 12;
    const move = (ev: PointerEvent) => {
      last = snapSpan(((ev.clientX - left) / gridWidth) * 12);
      setPreview(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setPreview(null);
      if (last !== span) onResize(last as Span);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <div
      ref={(el) => {
        setNodeRef(el);
        nodeRef.current = el;
      }}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        ...(shown ? ({ "--span": shown } as React.CSSProperties) : {}),
      }}
      className={`group relative ${shown ? "lg:[grid-column:span_var(--span)_/_span_var(--span)]" : ""} ${
        isDragging ? "z-10 opacity-40" : ""
      } ${preview ? "rounded-xl ring-2 ring-green-300" : ""} ${className}`}
    >
      {onResize && !readOnly && (
        <>
          {/* Drag the right edge to resize: 25 / 33 / 50 / 75 / 100% of the row. */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize ${title}`}
            aria-valuenow={Math.round(((span ?? 12) / 12) * 100)}
            tabIndex={0}
            onPointerDown={startResize}
            // Keyboard: left/right arrows step through the widths.
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const i = SPANS.indexOf(snapSpan(span ?? 12));
              const next = SPANS[Math.max(0, Math.min(SPANS.length - 1, i + (e.key === "ArrowRight" ? 1 : -1)))];
              if (next !== span) onResize(next);
            }}
            className="absolute -right-3 top-1/2 z-10 hidden h-16 w-3 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center outline-none focus-visible:[&>span]:opacity-100 lg:flex"
          >
            <span className="h-10 w-1 rounded-full bg-zinc-300 opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          {preview && (
            <span className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-md bg-green-600 px-2 py-0.5 text-xs font-medium text-white">
              {Math.round((preview / 12) * 100)}%
            </span>
          )}
        </>
      )}
      {!readOnly && <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move ${title}`}
        className="absolute right-2 top-2 z-10 cursor-grab touch-none rounded p-1 text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600 focus-visible:text-zinc-600 active:cursor-grabbing group-hover:text-zinc-400"
      >
        <GripVertical className="h-4 w-4" />
      </button>}
      {onAsk && (
        <button
          type="button"
          // The chat finds its button by this, and clicks on it toggle the chat.
          data-ask-for={id}
          onClick={(e) => onAsk(e.currentTarget)}
          aria-label={`Ask AI about ${title}`}
          aria-haspopup="dialog"
          aria-expanded={askOpen}
          title="Ask AI about this card"
          className={`absolute z-10 rounded p-1 ${
            askOpen
              ? "bg-green-100 text-green-700 ring-2 ring-green-200"
              : "text-green-600/50 hover:bg-green-50 hover:text-green-700 focus-visible:text-green-700 group-hover:text-green-600"
          } ${askAt === "bottom" ? "bottom-2 right-2" : readOnly ? "right-2 top-2" : "right-9 top-2"}`}
        >
          <Sparkles className="h-4 w-4" />
        </button>
      )}
      {/* Fills the grid cell, and so do the cards in it, so cards in a row share the tallest height. */}
      <div className="h-full [&_[data-card]]:h-full">{children}</div>
    </div>
  );
}

// A catalog item in the sidebar that can be dragged onto the dashboard by
// grabbing anywhere on its card. A drag starts after a small move, so a plain
// click (e.g. on Add) still clicks.
export function CatalogDraggable({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `${NEW_PREFIX}${id}` });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={`Drag ${title} onto the dashboard`}
      className={`flex cursor-grab touch-manipulation items-start gap-1 rounded-lg active:cursor-grabbing ${isDragging ? "opacity-40" : ""}`}
    >
      <span className="mt-2.5 rounded p-0.5 text-zinc-400" aria-hidden>
        <GripVertical className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

// The dashboard area: dropping a catalog item here (not on a widget) adds it at the end.
export function DashboardDropZone({ children }: { children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: DASHBOARD_DROP });
  return (
    <div ref={setNodeRef} className={`rounded-xl ${isOver ? "ring-2 ring-green-300 ring-offset-4" : ""}`}>
      {children}
    </div>
  );
}

// The sidebar: dropping a dashboard widget here removes it.
export function SidebarDropZone({ className, children }: { className: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: SIDEBAR_DROP });
  return (
    <div ref={setNodeRef} className={`${className} ${isOver ? "bg-red-50/60" : ""}`}>
      {children}
    </div>
  );
}

// An empty slot left by shrinking a widget: a dashed box to drop a widget
// into. It can be moved like a widget, or removed to close the space.
export function GapSlot({
  id,
  span,
  onAdd,
  onRemove,
  onAiChart,
}: {
  id: string;
  span: number;
  onAdd: () => void;
  // Ask AI for a chart (analysts and up): resolves to an error to show, or null
  // once the chart fills this space.
  onAiChart?: (request: string) => Promise<string | null>;
  // Omitted for a slot at the end of its row (removing it would change nothing).
  onRemove?: () => void;
}) {
  const readOnly = useContext(ReadOnlyContext);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, isOver } =
    useSortable({ id, disabled: readOnly });
  const [asking, setAsking] = useState(false);
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function create() {
    if (!onAiChart || !request.trim() || busy) return;
    setBusy(true);
    setError(null);
    const problem = await onAiChart(request.trim());
    setBusy(false);
    if (problem) setError(problem);
  }
  if (readOnly) {
    return <div aria-hidden style={{ "--span": span } as React.CSSProperties} className="hidden lg:block lg:[grid-column:span_var(--span)_/_span_var(--span)]" />;
  }
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        ...({ "--span": span } as React.CSSProperties),
      }}
      className={`group relative min-h-48 lg:[grid-column:span_var(--span)_/_span_var(--span)] ${isDragging ? "opacity-40" : ""}`}
    >
      <div
        className={`flex h-full min-h-48 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 text-center transition-colors ${
          isOver ? "border-green-400 bg-green-50" : "border-zinc-300 bg-zinc-50/50"
        }`}
      >
        {asking && onAiChart ? (
          <form
            className="w-full max-w-sm space-y-2 text-left"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <label htmlFor={`ai-chart-${id}`} className="block text-sm font-medium text-zinc-700">
              Describe the chart
            </label>
            <input
              id={`ai-chart-${id}`}
              autoFocus
              value={request}
              maxLength={300}
              onChange={(e) => setRequest(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setAsking(false)}
              placeholder="e.g. conversion rate on a line chart"
              className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none"
            />
            {error && <p className="text-xs text-red-700">{error}</p>}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy || !request.trim()}
                className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
              >
                <Sparkles size={14} aria-hidden />
                {busy ? "Creating…" : "Create chart"}
              </button>
              <button type="button" onClick={() => setAsking(false)} disabled={busy} className="text-sm text-zinc-500 hover:underline">
                Cancel
              </button>
            </div>
            <p className="text-xs text-zinc-400">VizionIQ picks from the dashboard&apos;s charts and metrics; the numbers come from GA4.</p>
          </form>
        ) : (
          <>
            <p className="text-sm text-zinc-500">Empty space. Drag a widget here</p>
            <button
              type="button"
              onClick={onAdd}
              className="text-sm font-medium text-green-700 hover:underline"
            >
              or open Customize
            </button>
            {onAiChart && (
              <button
                type="button"
                onClick={() => setAsking(true)}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700 hover:underline"
              >
                <Sparkles size={14} aria-hidden /> or ask AI for a chart
              </button>
            )}
          </>
        )}
      </div>
      <div className="absolute right-2 top-2 flex items-center gap-0.5">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label="Move empty space"
          className="cursor-grab touch-none rounded p-1 text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600 active:cursor-grabbing group-hover:text-zinc-400"
        >
          <GripVertical className="h-4 w-4" />
        </button>
        {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove empty space"
          className="rounded p-1 text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600 group-hover:text-zinc-400"
        >
          <X className="h-4 w-4" />
        </button>
        )}
      </div>
    </div>
  );
}
