"use client";

// Each goal's line: where it is, what it's out of, a bar with the target
// marked and the projection shaded, and its status in words with an icon (never
// color alone). "compact" for the Clients cards, "tile" for the dashboard card.
// `note` shows why a goal can't be measured some other way (the monthly
// report's print and portal use the client's words).
import { AlertTriangle, CircleAlert, CircleCheck, Clock, type LucideIcon } from "lucide-react";
import { goalLabel, goalShort, goalText, type GoalLabels, statusLabel, type GoalLine, type Tone } from "@/lib/goals";

const TONES: Record<Tone, { text: string; solid: string; light: string; Icon: LucideIcon }> = {
  good: { text: "text-green-700", solid: "bg-green-600", light: "bg-green-200", Icon: CircleCheck },
  warn: { text: "text-amber-700", solid: "bg-amber-500", light: "bg-amber-200", Icon: AlertTriangle },
  bad: { text: "text-red-600", solid: "bg-red-500", light: "bg-red-200", Icon: CircleAlert },
  neutral: { text: "text-zinc-500", solid: "bg-zinc-400", light: "bg-zinc-200", Icon: Clock },
};

export function GoalStatus({ line, small = false }: { line: GoalLine; small?: boolean }) {
  const t = TONES[line.tone];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 font-medium ${t.text} ${small ? "text-[11px]" : "text-xs"}`}>
      <t.Icon className={small ? "h-3 w-3" : "h-3.5 w-3.5"} aria-hidden />
      {statusLabel(line)}
    </span>
  );
}

// The month so far (solid), where it's heading (shaded) and the target (a
// tick). Cost per lead: the cost so far against its target. Decorative: the
// words say the same.
function GoalBar({ line }: { line: GoalLine }) {
  if (line.actual == null && line.projected == null) return null;
  if (["upcoming", "starting", "unavailable"].includes(line.status)) return null;
  const t = TONES[line.tone];
  const actual = line.actual ?? 0;
  const ahead = line.projected ?? actual;
  const max = Math.max(line.target, ahead, actual) * (line.metric === "adsCpl" ? 1.2 : 1.05) || 1;
  const at = (v: number) => `${Math.min(100, (v / max) * 100).toFixed(2)}%`;
  return (
    <div className="relative mt-1.5 h-1.5 rounded-full bg-zinc-100" aria-hidden>
      {ahead > actual && <div className={`absolute inset-y-0 left-0 rounded-full ${t.light}`} style={{ width: at(ahead) }} />}
      <div className={`absolute inset-y-0 left-0 rounded-full ${t.solid}`} style={{ width: at(actual) }} />
      <div className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded bg-zinc-700" style={{ left: at(line.target) }} />
    </div>
  );
}

export function GoalLines({
  lines,
  month,
  currency,
  variant,
  note,
  labels,
}: {
  lines: GoalLine[];
  // The client's names for the leads goals (GoalsView.labels).
  labels?: GoalLabels;
  month: string;
  currency: string | null;
  variant: "compact" | "tile";
  note?: (line: GoalLine, detail: string) => React.ReactNode;
}) {
  // A sentence on where it's heading, or why it can't be measured.
  const detailOf = (l: GoalLine, detail: string) => (l.status === "unavailable" && note ? note(l, detail) : detail);
  if (variant === "compact") {
    return (
      <ul className="space-y-2.5">
        {lines.map((l) => {
          const w = goalText(l, month, currency, labels);
          return (
            <li key={l.metric} title={w.detail}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs text-zinc-500">{goalShort(l.metric, labels)}</span>
                <GoalStatus line={l} small />
              </div>
              <p className="truncate text-xs text-zinc-500">
                <span className="text-sm font-semibold tabular-nums text-zinc-900">{w.value}</span> {w.sub}
                {w.short && <> · {w.short}</>}
              </p>
              {/* Why it can't be measured, in full; otherwise the bar. */}
              {l.status === "unavailable" ? <p className="mt-0.5 text-[11px] leading-snug text-zinc-500">{detailOf(l, w.detail)}</p> : <GoalBar line={l} />}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    // As many tiles a row as fit at 13rem or more each, sharing the width.
    <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
      {lines.map((l) => {
        const w = goalText(l, month, currency, labels);
        return (
          <li key={l.metric} className="rounded-lg border border-zinc-100 bg-zinc-50/50 p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-medium text-zinc-600">{goalLabel(l.metric, labels)}</span>
              <GoalStatus line={l} />
            </div>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-2xl font-semibold tabular-nums text-zinc-900">{w.value}</span>
              <span className="text-xs text-zinc-500">{w.sub}</span>
            </p>
            <GoalBar line={l} />
            <p className="mt-2 text-xs text-zinc-500">{detailOf(l, w.detail)}</p>
          </li>
        );
      })}
    </ul>
  );
}
